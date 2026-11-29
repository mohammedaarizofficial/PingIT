defmodule PingitServer.Accounts.PasswordResetWorkerTest do
  # M1-F S3: reset-email worker. Sandboxed; lock contention and concurrency are in
  # password_reset_concurrency_test.exs. perform_job runs in this process, so a pg advisory
  # lock here is re-entrant and contention cannot be observed in this file.
  use PingitServer.DataCase, async: false
  use Oban.Testing, repo: PingitServer.Repo

  import ExUnit.CaptureLog

  alias PingitServer.Accounts
  alias PingitServer.Accounts.{PasswordResetWorker, Token, User, UserToken}
  alias PingitServer.Mailer
  alias PingitServer.Test.MailAdapters.FakeProvider

  @password "correct horse battery"
  @sentinel "SENTINEL-"

  setup do
    previous_mailer = Application.get_env(:pingit_server, Mailer)
    previous_sender = Application.get_env(:pingit_server, :mail_from)
    previous_mode = Application.get_env(:pingit_server, :controlled_mail_mode)
    previous_pid = Application.get_env(:pingit_server, :controlled_mail_pid)

    Application.put_env(:pingit_server, Mailer,
      adapter: PingitServer.Test.MailAdapters.Controlled
    )

    Application.put_env(:pingit_server, :controlled_mail_mode, :record)
    Application.put_env(:pingit_server, :controlled_mail_pid, self())

    on_exit(fn ->
      Application.put_env(:pingit_server, Mailer, previous_mailer)
      Application.put_env(:pingit_server, :mail_from, previous_sender)
      Application.put_env(:pingit_server, :controlled_mail_mode, previous_mode)
      Application.put_env(:pingit_server, :controlled_mail_pid, previous_pid)
    end)

    :ok
  end

  defp register!(email) do
    {:ok, :accepted} =
      Accounts.register_user(%{
        email: email,
        password: @password,
        display_name: "Worker Tester",
        timezone: "Etc/UTC",
        locale: "en"
      })

    Repo.get_by!(User, email: email)
  end

  defp run(user_id), do: perform_job(PasswordResetWorker, %{"user_id" => user_id})

  defp active_reset_count(user) do
    Repo.aggregate(
      from(t in UserToken,
        where: t.user_id == ^user.id and t.context == "reset_password" and is_nil(t.revoked_at)
      ),
      :count
    )
  end

  # Restores an application key exactly: a key that was unset is deleted, not set to nil.
  defp restore_env(key, nil), do: Application.delete_env(:pingit_server, key)
  defp restore_env(key, value), do: Application.put_env(:pingit_server, key, value)

  defp token_from_body(body) do
    [_, token] = Regex.run(~r/^([A-Za-z0-9_-]{43})$/m, body)
    token
  end

  describe "job arguments" do
    test "a nil user id is a no-op: no lookup, no token, no email" do
      assert :ok = perform_job(PasswordResetWorker, %{"user_id" => nil})
      refute_received {:sent, _}
    end

    test "invalid arguments are cancelled without any work" do
      assert {:cancel, :invalid_arguments} =
               perform_job(PasswordResetWorker, %{"user_id" => "not-a-uuid"})

      assert {:cancel, :invalid_arguments} =
               perform_job(PasswordResetWorker, %{
                 "user_id" => Ecto.UUID.generate(),
                 "email" => "x@example.test"
               })

      refute_received {:sent, _}
    end

    test "an unknown user is cancelled and no email is sent" do
      assert {:cancel, :user_not_found} = run(Ecto.UUID.generate())
      refute_received {:sent, _}
    end
  end

  describe "successful delivery" do
    test "creates one token, stores only its hash, and sends one plain-text email to the stored address" do
      user = register!("deliver@example.test")

      assert :ok = run(user.id)

      assert_received {:sent, email}
      assert Enum.map(email.to, fn {_name, address} -> address end) == [user.email]
      assert email.subject == "Your PingIT password reset code"
      assert is_binary(email.text_body)
      assert email.html_body == nil

      token = token_from_body(email.text_body)
      assert {:ok, raw} = Token.decode(token)

      [row] =
        Repo.all(
          from t in UserToken, where: t.user_id == ^user.id and t.context == "reset_password"
        )

      assert row.token_hash == Token.hash(raw)
      refute row.token_hash == raw
      refute Repo.exists?(from t in UserToken, where: t.token_hash == ^raw)
      assert row.sent_to == user.email
    end

    test "the email contains the token and expiry, and no URL" do
      user = register!("content@example.test")
      assert :ok = run(user.id)

      assert_received {:sent, email}
      assert email.text_body =~ "expires one hour after it was issued"
      assert email.text_body =~ "once"
      refute email.text_body =~ "http"
      refute email.text_body =~ "://"
    end

    test "the configured sender is used" do
      user = register!("sender@example.test")
      assert :ok = run(user.id)

      assert_received {:sent, email}
      assert email.from == {"PingIT Test", "noreply@example.test"}
    end

    test "the reset token it sends works through the reset API exactly once" do
      user = register!("usable@example.test")
      assert :ok = run(user.id)

      assert_received {:sent, email}
      token = token_from_body(email.text_body)

      assert {:ok, _user} = Accounts.reset_password(token, "a brand new passphrase")
      assert {:error, :invalid_token} = Accounts.reset_password(token, "another passphrase here")
    end
  end

  describe "failure classification" do
    test "provider unavailable: token revoked, job cancelled, nothing sent" do
      Application.put_env(:pingit_server, Mailer, adapter: PingitServer.Mailer.Unavailable)
      user = register!("unavail@example.test")

      assert {:cancel, :provider_not_configured} = run(user.id)
      assert active_reset_count(user) == 0
      refute_received {:sent, _}
    end

    test "sender missing: token revoked, job cancelled" do
      Application.put_env(:pingit_server, :mail_from, nil)
      user = register!("nosender@example.test")

      assert {:cancel, :sender_not_configured} = run(user.id)
      assert active_reset_count(user) == 0
      refute_received {:sent, _}
    end

    test "invalid provider configuration: token revoked, job cancelled" do
      Application.put_env(:pingit_server, Mailer, adapter: FakeProvider)
      user = register!("badconfig@example.test")

      assert {:cancel, :adapter_misconfigured} = run(user.id)
      assert active_reset_count(user) == 0
    end

    test "an unrelated ArgumentError is a retryable failure, not a permanent adapter error" do
      Application.put_env(:pingit_server, :controlled_mail_mode, :raise_argument)
      user = register!("argerr@example.test")

      assert {:error, :delivery_failed} = run(user.id)
      assert active_reset_count(user) == 0
    end

    test "the provider call is bounded: a send that exceeds the bound is a retryable timeout, token revoked" do
      previous_timeout = Application.get_env(:pingit_server, :password_reset_delivery_timeout_ms)
      previous_block = Application.get_env(:pingit_server, :controlled_mail_block_address)

      on_exit(fn ->
        restore_env(:password_reset_delivery_timeout_ms, previous_timeout)
        restore_env(:controlled_mail_block_address, previous_block)
      end)

      user = register!("timeout@example.test")
      Application.put_env(:pingit_server, :password_reset_delivery_timeout_ms, 200)
      Application.put_env(:pingit_server, :controlled_mail_mode, :block)
      Application.put_env(:pingit_server, :controlled_mail_block_address, user.email)

      log = capture_log(fn -> assert {:error, :delivery_timeout} = run(user.id) end)

      # The blocked send was shut down; the token it created is revoked.
      assert_received {:blocked, _send_pid}
      assert active_reset_count(user) == 0
      refute log =~ @sentinel
      refute log =~ user.email
    end

    test "the worker timeout (2 minutes) is separate from the 30-second provider bound" do
      assert PasswordResetWorker.timeout(%Oban.Job{}) == :timer.minutes(2)
    end

    test "temporary provider error: token revoked, retryable, sentinel values never returned or logged" do
      Application.put_env(:pingit_server, :controlled_mail_mode, :provider_error)
      user = register!("providererr@example.test")

      log = capture_log(fn -> assert {:error, :delivery_failed} = run(user.id) end)

      assert active_reset_count(user) == 0
      refute log =~ @sentinel
      refute log =~ user.email
    end

    test "provider exception: token revoked, retryable, exception text never returned or logged" do
      Application.put_env(:pingit_server, :controlled_mail_mode, :raise)
      user = register!("raised@example.test")

      log = capture_log(fn -> assert {:error, :delivery_failed} = run(user.id) end)

      assert active_reset_count(user) == 0
      refute log =~ @sentinel
    end

    test "a failed attempt never leaves an unused token behind; retries create a fresh one" do
      Application.put_env(:pingit_server, :controlled_mail_mode, :provider_error)
      user = register!("retry@example.test")

      assert {:error, :delivery_failed} = run(user.id)
      assert active_reset_count(user) == 0

      Application.put_env(:pingit_server, :controlled_mail_mode, :record)
      assert :ok = run(user.id)
      assert active_reset_count(user) == 1
      assert_received {:sent, _}
    end
  end

  describe "enqueue and uniqueness" do
    test "a valid user enqueues one job with only user_id in its arguments" do
      user = register!("enqueue@example.test")

      assert {:ok, :enqueued} = PasswordResetWorker.enqueue(user.id)

      [job] = all_enqueued(worker: PasswordResetWorker)
      assert job.args == %{"user_id" => user.id}
      assert job.queue == "password_reset"
      assert job.max_attempts == 5
    end

    test "a second request while the job is incomplete is coalesced, not an error" do
      user = register!("coalesce@example.test")

      assert {:ok, :enqueued} = PasswordResetWorker.enqueue(user.id)
      assert {:ok, :coalesced} = PasswordResetWorker.enqueue(user.id)
      assert length(all_enqueued(worker: PasswordResetWorker)) == 1
    end

    test "a completed job allows a new request immediately" do
      user = register!("completed@example.test")
      {:ok, :enqueued} = PasswordResetWorker.enqueue(user.id)

      Repo.update_all(
        from(j in Oban.Job, where: j.worker == ^inspect(PasswordResetWorker)),
        set: [state: "completed"]
      )

      assert {:ok, :enqueued} = PasswordResetWorker.enqueue(user.id)
    end

    test "nil enqueues the no-op job; malformed identifiers are rejected" do
      assert {:ok, :enqueued} = PasswordResetWorker.enqueue(nil)
      assert {:ok, :coalesced} = PasswordResetWorker.enqueue(nil)
      assert {:error, :invalid_user_id} = PasswordResetWorker.enqueue("not-a-uuid")
      assert {:error, :invalid_user_id} = PasswordResetWorker.enqueue(42)
    end
  end

  describe "Accounts helpers used by the worker" do
    test "fetch_user_email returns the stored address or user_not_found" do
      user = register!("fetch@example.test")

      assert {:ok, "fetch@example.test"} = Accounts.fetch_user_email(user.id)
      assert {:error, :user_not_found} = Accounts.fetch_user_email(Ecto.UUID.generate())
      assert {:error, :user_not_found} = Accounts.fetch_user_email(nil)
    end

    test "revoke_reset_token revokes exactly the named token and is idempotent" do
      user = register!("revoke@example.test")
      {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)

      assert active_reset_count(user) == 1
      assert {:ok, 1} = Accounts.revoke_reset_token(token)
      assert active_reset_count(user) == 0
      assert {:ok, 0} = Accounts.revoke_reset_token(token)
      assert {:error, :invalid_token} = Accounts.revoke_reset_token("malformed")
    end
  end

  describe "privacy" do
    test "job arguments and metadata hold only the user id" do
      user = register!("argsprivacy@example.test")
      {:ok, :enqueued} = PasswordResetWorker.enqueue(user.id)

      [job] = all_enqueued(worker: PasswordResetWorker)
      assert Map.keys(job.args) == ["user_id"]
      refute inspect(job.args) =~ "@example.test"
      refute inspect(job.meta) =~ "@example.test"
    end

    test "no telemetry handler is attached to Swoosh delivery events" do
      for event <- [[:swoosh, :deliver, :stop], [:swoosh, :deliver, :exception]] do
        assert :telemetry.list_handlers(event) == []
      end
    end
  end
end
