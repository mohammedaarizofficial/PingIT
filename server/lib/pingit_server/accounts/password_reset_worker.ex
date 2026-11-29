defmodule PingitServer.Accounts.PasswordResetWorker do
  @moduledoc """
  Delivers password-reset emails (M1-F S3).

  The reset token is generated inside the worker through `Accounts.create_password_reset_token/2`.
  Only its SHA-256 hash is stored. Job arguments are `%{"user_id" => uuid | nil}` and nothing
  else. The recipient address is read from the database. Raw tokens, hashes, addresses, URLs
  and message bodies never appear in job arguments, metadata, logs or persisted Oban errors.

  Per-user serialization has two layers:

    * Oban uniqueness (`states: :incomplete`, no period limit) allows at most one incomplete
      reset job per user.
    * A PostgreSQL session advisory lock, held on one checked-out connection from token
      creation through provider delivery, serializes execution. A second execution that
      cannot take the lock snoozes and creates no token.

  Every failed attempt revokes the token it created. Failures are returned as atoms only.
  Provider error terms and exception messages are never returned, logged or persisted.

  Accepted residual risks (owner-approved, docs/module-1-record.md, M1-F S3): at-least-once
  delivery; a lost PostgreSQL session during an in-flight send can let a newer token be
  issued while the older email is still being sent; a crash on the final attempt before
  revocation leaves one unused token valid until its one-hour expiry.
  """

  use Oban.Worker,
    queue: :password_reset,
    max_attempts: 5,
    unique: [period: :infinity, fields: [:worker, :args], keys: [:user_id], states: :incomplete]

  alias Oban.Job
  alias PingitServer.Accounts
  alias PingitServer.Accounts.PasswordResetEmail
  alias PingitServer.Mailer
  alias PingitServer.Repo

  @snooze_seconds 20

  @impl Oban.Worker
  def timeout(_job), do: :timer.minutes(2)

  @doc """
  Enqueues a reset job for a user (`uuid`), or the no-op job for an unknown account (`nil`).

  Returns `{:ok, :enqueued}`, or `{:ok, :coalesced}` when an incomplete job for the same user
  already exists. A coalesced request is expected behaviour, not a failure, so callers must not
  treat it as an error. The HTTP response (S4) must be identical for both outcomes.
  """
  # `:name` selects the Oban instance (default `Oban`). Insert-time uniqueness uses an advisory
  # lock only when the instance runs with `testing: :disabled` (production); see the record.
  @spec enqueue(String.t() | nil, keyword()) ::
          {:ok, :enqueued | :coalesced} | {:error, :invalid_user_id | :enqueue_failed}
  def enqueue(user_id, opts \\ [])

  def enqueue(nil, opts), do: insert(nil, Keyword.get(opts, :name, oban_name()))

  def enqueue(user_id, opts) when is_binary(user_id) do
    case Ecto.UUID.cast(user_id) do
      {:ok, id} -> insert(id, Keyword.get(opts, :name, oban_name()))
      :error -> {:error, :invalid_user_id}
    end
  end

  def enqueue(_other, _opts), do: {:error, :invalid_user_id}

  # The Oban instance used by default. Production and development use `Oban`. Tests may point
  # this at a dedicated `:disabled` instance to exercise insert-time uniqueness over HTTP.
  defp oban_name, do: Application.get_env(:pingit_server, :password_reset_oban_name, Oban)

  defp insert(user_id, name) do
    case Oban.insert(name, new(%{"user_id" => user_id}), []) do
      {:ok, %Job{conflict?: true}} -> {:ok, :coalesced}
      {:ok, %Job{}} -> {:ok, :enqueued}
      {:error, _changeset} -> {:error, :enqueue_failed}
    end
  end

  @impl Oban.Worker
  def perform(%Job{args: %{"user_id" => nil} = args}) when map_size(args) == 1, do: :ok

  def perform(%Job{args: %{"user_id" => user_id} = args}) when map_size(args) == 1 do
    case Ecto.UUID.cast(user_id) do
      {:ok, id} -> deliver_under_lock(id)
      :error -> {:cancel, :invalid_arguments}
    end
  end

  def perform(%Job{}), do: {:cancel, :invalid_arguments}

  # The connection checked out here is the only one used for the lock, the token and the
  # send, so the session-level lock stays on the connection that holds it. It is released in
  # `after` before the connection returns to the pool. A connection failure surfaces as a
  # fixed atom, not as an exception message.
  defp deliver_under_lock(user_id) do
    Repo.checkout(fn ->
      if try_lock(user_id) do
        try do
          deliver(user_id)
        after
          unlock(user_id)
        end
      else
        {:snooze, @snooze_seconds}
      end
    end)
  rescue
    _exception -> {:error, :database_unavailable}
  catch
    # Exits and throws from the database layer, and from the locked section, are also reduced to
    # a fixed atom so that no exit reason reaches Oban's persisted errors.
    _kind, _reason -> {:error, :database_unavailable}
  end

  defp try_lock(user_id) do
    %{rows: [[acquired]]} =
      Repo.query!("SELECT pg_try_advisory_lock(hashtextextended($1, 0))", [lock_key(user_id)])

    acquired == true
  end

  defp unlock(user_id) do
    _ = Repo.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [lock_key(user_id)])
    :ok
  end

  defp lock_key(user_id), do: "password_reset:" <> user_id

  defp deliver(user_id) do
    case Accounts.fetch_user_email(user_id) do
      {:ok, email} -> issue_and_send(user_id, email)
      {:error, :user_not_found} -> {:cancel, :user_not_found}
    end
  end

  defp issue_and_send(user_id, email) do
    case Accounts.create_password_reset_token(user_id, email) do
      {:ok, %{token: token, expires_at: expires_at}} ->
        send_token(token, email, expires_at)

      {:error, :user_not_found} ->
        {:cancel, :user_not_found}
    end
  end

  defp send_token(token, recipient, expires_at) do
    message = PasswordResetEmail.build(recipient, token, expires_at)

    case deliver_message(message) do
      :ok -> :ok
      {:cancel, reason} -> revoke_and_return(token, {:cancel, reason})
      {:error, reason} -> revoke_and_return(token, {:error, reason})
    end
  end

  # Bounds the provider call at 30 seconds (approved). Swoosh enforces no timeout of its own;
  # the Req socket timeout (15 s by default) in the production API client is a separate, inner
  # limit. The send runs in a linked task that is shut down on expiry. The worker does not
  # trap exits, and the two-minute Oban worker timeout still applies to the whole job.
  @default_delivery_timeout_ms 30_000

  defp deliver_message(message) do
    task = Task.async(fn -> classify_send(message) end)

    case Task.yield(task, delivery_timeout()) || Task.shutdown(task, :brutal_kill) do
      {:ok, outcome} -> outcome
      nil -> {:error, :delivery_timeout}
      {:exit, _reason} -> {:error, :delivery_failed}
    end
  end

  # An unset or nil value falls back to the approved 30-second bound.
  defp delivery_timeout do
    Application.get_env(:pingit_server, :password_reset_delivery_timeout_ms) ||
      @default_delivery_timeout_ms
  end

  # Maps provider outcomes to atoms. Provider error terms are discarded, never inspected.
  # Only a failed adapter-configuration check is a permanent adapter error. Any other
  # ArgumentError is an unexpected programming error and is retryable, not permanent.
  defp classify_send(message) do
    if Mailer.adapter_config_valid?() do
      case Mailer.deliver(message) do
        {:ok, _result} -> :ok
        {:error, :provider_not_configured} -> {:cancel, :provider_not_configured}
        {:error, :from_not_set} -> {:cancel, :sender_not_configured}
        {:error, _reason} -> {:error, :delivery_failed}
      end
    else
      {:cancel, :adapter_misconfigured}
    end
  rescue
    _exception -> {:error, :delivery_failed}
  catch
    # An exit or throw from a provider library would otherwise escape the rescue, kill the linked
    # task and reach Oban, which records the full reason. Only the fixed atom leaves here.
    _kind, _reason -> {:error, :delivery_failed}
  end

  # Revokes exactly this attempt's token. If revocation itself fails, the job is retried so
  # that the token is not left behind silently.
  defp revoke_and_return(token, result) do
    case Accounts.revoke_reset_token(token) do
      {:ok, _count} -> result
      {:error, _reason} -> {:error, :revoke_failed}
    end
  rescue
    _exception -> {:error, :revoke_failed}
  catch
    _kind, _reason -> {:error, :revoke_failed}
  end
end
