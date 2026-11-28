defmodule PingitServer.Accounts do
  @moduledoc """
  Accounts context: registration, authentication and session tokens
  (module-1-authentication.md sections 5.1, 5.2, 5.3, 6, 7, 11 and 12).

  Results are generic. HTTP status codes and response envelopes are added by later
  tasks (C2 and C3). No function here logs or returns a raw token or password, and
  no result reveals whether an email address is registered.

  Ownership and revocation are checked against the database inside these functions.
  A `%Device{}` supplied by a caller is used only as a lookup key.
  """
  import Ecto.Query, only: [from: 2]
  import Ecto.Changeset, only: [get_change: 2, put_change: 3]

  alias PingitServer.Accounts.{Email, Password, Token, User, UserToken}
  alias PingitServer.Devices.Device
  alias PingitServer.Repo

  @session_ttl_seconds 60 * 24 * 60 * 60
  @renewal_interval_seconds 24 * 60 * 60

  @doc """
  Registers a user (section 5.1).

  Returns `{:ok, :accepted}` for a new email and for an email that already exists.
  The two results are identical, so the caller cannot tell them apart. The password
  is hashed before the insert on every valid registration, so both paths do the same
  work. A unique-email conflict, including one from a concurrent request, is mapped to
  `{:ok, :accepted}` rather than an error.

  Returns `{:error, changeset}` for invalid input. Invalid input is not
  existence-dependent, so this reveals nothing about existing accounts. Non-map input
  is treated as empty params.
  """
  @spec register_user(term()) :: {:ok, :accepted} | {:error, Ecto.Changeset.t()}
  def register_user(attrs) when is_map(attrs) do
    changeset = User.registration_changeset(%User{}, attrs)

    if changeset.valid? do
      insert_hashed_user(changeset)
    else
      {:error, changeset}
    end
  end

  def register_user(_attrs), do: register_user(%{})

  @doc """
  Checks an email and password (section 5.2).

  Returns `{:ok, user}` only when the email exists and the password verifies. Every
  other case returns the same `{:error, :invalid_credentials}`: unknown or malformed
  email, wrong password, oversized or NUL-containing password, and non-binary input.
  Every case performs the Argon2 work, so timing does not reveal the outcome.
  """
  @spec authenticate(term(), term()) :: {:ok, User.t()} | {:error, :invalid_credentials}
  def authenticate(email, password) when is_binary(email) and is_binary(password) do
    normalized = Email.normalize(email)
    user = if Email.valid?(normalized), do: Repo.get_by(User, email: normalized)
    verified = Password.verify(password, user && user.hashed_password)

    case {user, verified} do
      {%User{} = user, true} -> {:ok, user}
      _ -> {:error, :invalid_credentials}
    end
  end

  def authenticate(_email, _password) do
    _ = Password.verify("", nil)
    {:error, :invalid_credentials}
  end

  @doc """
  Issues a session token for `user` on `device` (sections 7 and 5.2).

  Inside one transaction the device row is locked with `SELECT ... FOR UPDATE`, and
  it must be owned by `user` and not revoked. Two concurrent logins on the same device
  serialise on that lock, so the older session is always revoked before the new one is
  inserted. Each device therefore holds exactly one live session.

  The raw token is returned once and is never stored or logged. Only its hash is stored.
  `last_used_at` is set at issue, so the first verification does not renew the token.

  Returns `{:error, :device_unavailable}` when the device does not exist, belongs to
  another user, or is revoked.
  """
  @spec issue_session(User.t(), Device.t()) ::
          {:ok, %{token: String.t(), expires_at: DateTime.t()}} | {:error, :device_unavailable}
  def issue_session(%User{id: user_id}, %Device{id: device_id}) when is_binary(device_id) do
    raw = Token.generate()
    now = utc_now()
    expires_at = DateTime.add(now, @session_ttl_seconds, :second)

    result =
      Repo.transaction(fn ->
        case lock_active_device(device_id, user_id) do
          nil ->
            Repo.rollback(:device_unavailable)

          %Device{id: locked_id} ->
            revoke_device_sessions(locked_id, user_id, now)
            insert_session(user_id, locked_id, raw, now, expires_at)
        end
      end)

    case result do
      {:ok, _} -> {:ok, %{token: Token.encode(raw), expires_at: expires_at}}
      {:error, :device_unavailable} -> {:error, :device_unavailable}
    end
  end

  def issue_session(_user, _device), do: {:error, :device_unavailable}

  @doc """
  Verifies a client-supplied session token (sections 5.4 and 7).

  Returns `{:ok, %{user: user, token: token}}` for an active session: not revoked, not
  expired, belonging to an existing user, and bound to a device that is not revoked.
  Anything else returns `{:error, :unauthorized}`, including malformed, wrong-length,
  unknown, expired, revoked, and revoked-device sessions.

  Renewal is throttled to at most once per 24 hours per token. It is a conditional
  update that also requires the token to be unrevoked, so a concurrent revoke wins.
  """
  @spec verify_session(term()) ::
          {:ok, %{user: User.t(), token: UserToken.t()}} | {:error, :unauthorized}
  def verify_session(encoded) when is_binary(encoded) do
    case Token.decode(encoded) do
      {:ok, raw} -> find_active_session(raw)
      :error -> {:error, :unauthorized}
    end
  end

  def verify_session(_), do: {:error, :unauthorized}

  @doc """
  Revokes the session token (section 5.3). Only the caller's current token is revoked.
  Other devices stay signed in.

  Returns `{:error, :unauthorized}` for an unknown, malformed, expired, or already
  revoked token. A repeated call therefore fails.
  """
  @spec revoke_session(term()) :: {:ok, :revoked} | {:error, :unauthorized}
  def revoke_session(encoded) when is_binary(encoded) do
    case Token.decode(encoded) do
      {:ok, raw} -> revoke_active_session(raw)
      :error -> {:error, :unauthorized}
    end
  end

  def revoke_session(_), do: {:error, :unauthorized}

  defp insert_hashed_user(changeset) do
    hashed = Password.hash(get_change(changeset, :password))

    changeset
    |> put_change(:hashed_password, hashed)
    |> Repo.insert()
    |> accepted_or_error()
  end

  defp accepted_or_error({:ok, _user}), do: {:ok, :accepted}

  defp accepted_or_error({:error, failed}) do
    if email_taken?(failed), do: {:ok, :accepted}, else: {:error, failed}
  end

  defp lock_active_device(device_id, user_id) do
    from(d in Device,
      where: d.id == ^device_id and d.user_id == ^user_id and is_nil(d.revoked_at),
      lock: "FOR UPDATE"
    )
    |> Repo.one()
  end

  defp revoke_device_sessions(device_id, user_id, now) do
    from(t in UserToken,
      where:
        t.user_id == ^user_id and t.device_id == ^device_id and t.context == "session" and
          is_nil(t.revoked_at)
    )
    |> Repo.update_all(set: [revoked_at: now])
  end

  defp insert_session(user_id, device_id, raw, now, expires_at) do
    %UserToken{}
    |> UserToken.server_changeset(%{
      user_id: user_id,
      device_id: device_id,
      context: "session",
      token_hash: Token.hash(raw),
      expires_at: expires_at,
      last_used_at: now
    })
    |> Repo.insert!()
  end

  defp find_active_session(raw) do
    now = utc_now()
    hash = Token.hash(raw)

    query =
      from t in UserToken,
        join: u in User,
        on: u.id == t.user_id,
        join: d in Device,
        on: d.id == t.device_id,
        where:
          t.token_hash == ^hash and t.context == "session" and is_nil(t.revoked_at) and
            t.expires_at > ^now and is_nil(d.revoked_at),
        select: {t, u}

    case Repo.one(query) do
      {token, user} -> {:ok, %{user: user, token: maybe_renew(token, now)}}
      nil -> {:error, :unauthorized}
    end
  end

  defp revoke_active_session(raw) do
    now = utc_now()
    hash = Token.hash(raw)

    query =
      from t in UserToken,
        where:
          t.token_hash == ^hash and t.context == "session" and is_nil(t.revoked_at) and
            t.expires_at > ^now

    case Repo.update_all(query, set: [revoked_at: now]) do
      {1, _} -> {:ok, :revoked}
      {0, _} -> {:error, :unauthorized}
    end
  end

  defp maybe_renew(%UserToken{id: id} = token, now) do
    threshold = DateTime.add(now, -@renewal_interval_seconds, :second)
    new_expires_at = DateTime.add(now, @session_ttl_seconds, :second)

    renewal =
      from t in UserToken,
        where:
          t.id == ^id and is_nil(t.revoked_at) and
            (is_nil(t.last_used_at) or t.last_used_at <= ^threshold)

    case Repo.update_all(renewal, set: [last_used_at: now, expires_at: new_expires_at]) do
      {1, _} -> %{token | last_used_at: now, expires_at: new_expires_at}
      {0, _} -> token
    end
  end

  defp email_taken?(%Ecto.Changeset{errors: errors}) do
    Enum.any?(errors, fn
      {:email, {_message, opts}} -> Keyword.get(opts, :constraint) == :unique
      _ -> false
    end)
  end

  defp utc_now, do: DateTime.utc_now() |> DateTime.truncate(:microsecond)
end
