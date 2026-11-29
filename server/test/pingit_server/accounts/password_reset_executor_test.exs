defmodule PingitServer.Accounts.PasswordResetExecutorTest do
  # M1-F S3 acceptance audits 1 and 5, through the real Oban executor.
  #
  # A dedicated Oban instance runs in production's `testing: :disabled` mode with one
  # `password_reset` queue, a leader for staging, and no plugins. Jobs are enqueued, executed
  # by the real queue, retried by the real stager and recorded by Oban in `oban_jobs`. Tests
  # wait on persisted job state, never on fixed sleeps. Committed data, outside the sandbox;
  # tagged :concurrency. Run with:
  #
  #   TEST_DB_POOL_SIZE=44 POSTGRES_TEST_DB=pingit_concurrency_test \
  #     mix test --only concurrency --warnings-as-errors
  use ExUnit.Case, async: false

  @moduletag :concurrency

  import ExUnit.CaptureLog
  import Ecto.Query, only: [from: 2]

  alias Ecto.Adapters.SQL.Sandbox
  alias PingitServer.Accounts
  alias PingitServer.Accounts.{PasswordResetWorker, User, UserToken}
  alias PingitServer.Mailer
  alias PingitServer.Repo
  alias PingitServer.TestDatabase

  @audit_oban PasswordResetAuditOban
  @password "correct horse battery"
  @credential "SENTINEL-CREDENTIAL-VALUE"
  @wait_ms 30_000
  @poll_ms 20

  setup do
    assert_test_database!()
    Sandbox.mode(Repo, :auto)

    previous_mailer = Application.get_env(:pingit_server, Mailer)
    previous_mode = Application.get_env(:pingit_server, :controlled_mail_mode)
    previous_pid = Application.get_env(:pingit_server, :controlled_mail_pid)

    # The adapter config carries a credential, so the sentinel can reach a persisted field if
    # the worker ever exposes adapter configuration.
    Application.put_env(:pingit_server, Mailer,
      adapter: PingitServer.Test.MailAdapters.Controlled,
      api_key: @credential
    )

    Application.put_env(:pingit_server, :controlled_mail_mode, :provider_error)
    Application.put_env(:pingit_server, :controlled_mail_pid, self())

    on_exit(fn ->
      assert_test_database!()
      Application.put_env(:pingit_server, Mailer, previous_mailer)
      Application.put_env(:pingit_server, :controlled_mail_mode, previous_mode)
      Application.put_env(:pingit_server, :controlled_mail_pid, previous_pid)
      Repo.query!("TRUNCATE oban_jobs, user_tokens, devices, users CASCADE")
      Sandbox.mode(Repo, :manual)
    end)

    :ok
  end

  defp assert_test_database!, do: TestDatabase.assert_allowed!(Repo.config()[:database])

  defp start_audit_oban! do
    start_supervised!(
      {Oban,
       name: @audit_oban,
       repo: Repo,
       queues: [password_reset: 1],
       plugins: [],
       testing: :disabled,
       peer: {Oban.Peers.Isolated, leader?: true}}
    )
  end

  defp register!(email) do
    {:ok, :accepted} =
      Accounts.register_user(%{
        email: email,
        password: @password,
        display_name: "Executor Tester",
        timezone: "Etc/UTC",
        locale: "en"
      })

    Repo.get_by!(User, email: email)
  end

  defp job_row(job_id), do: Repo.get!(Oban.Job, job_id)

  defp reset_tokens(user) do
    Repo.all(from t in UserToken, where: t.user_id == ^user.id and t.context == "reset_password")
  end

  defp token_from_body(body) do
    [_, token] = Regex.run(~r/^([A-Za-z0-9_-]{43})$/m, body)
    token
  end

  # Waits until `done?.(job)` holds. While the job is retryable, moves its scheduled time to
  # now so the stager runs the next attempt, which keeps the test independent of Oban's
  # backoff without changing which attempt runs.
  defp drive_until(job_id, done?) do
    deadline = System.monotonic_time(:millisecond) + @wait_ms
    do_drive(job_id, done?, deadline)
  end

  defp do_drive(job_id, done?, deadline) do
    job = job_row(job_id)

    cond do
      done?.(job) ->
        job

      System.monotonic_time(:millisecond) > deadline ->
        flunk("job #{job_id} did not reach the expected state (state: #{job.state})")

      true ->
        if job.state == "retryable" do
          Repo.update_all(from(j in Oban.Job, where: j.id == ^job_id),
            set: [scheduled_at: DateTime.utc_now() |> DateTime.truncate(:microsecond)]
          )
        end

        Process.sleep(@poll_ms)
        do_drive(job_id, done?, deadline)
    end
  end

  defp enqueue!(user) do
    {:ok, :enqueued} = PasswordResetWorker.enqueue(user.id, name: @audit_oban)

    [job] =
      Repo.all(
        from j in Oban.Job,
          where: j.worker == ^inspect(PasswordResetWorker) and j.state != "completed"
      )

    job.id
  end

  # Every persisted field of a job, rendered as text for leak checks.
  defp persisted_text(job) do
    Enum.join(
      [inspect(job.args), inspect(job.meta), inspect(job.errors), inspect(job.tags)],
      "\n"
    )
  end

  describe "audit 1: persisted Oban fields after a real failed execution" do
    test "no sentinel appears in persisted args, meta or errors, or in captured logs" do
      user = register!("persist@example.test")
      start_audit_oban!()

      log =
        capture_log(fn ->
          job_id = enqueue!(user)

          job = drive_until(job_id, &(&1.errors != []))

          # The adapter reported the attempted email (with the raw token in its body).
          assert_received {:attempted, email}
          token = token_from_body(email.text_body)
          address = user.email

          text = persisted_text(job)

          refute text =~ token
          refute text =~ address
          refute text =~ "expires one hour after it was issued"
          refute text =~ @credential
          refute text =~ "SENTINEL"

          # The persisted record does show that the attempt failed, by its safe atom.
          assert text =~ "delivery_failed"
        end)

      refute log =~ "SENTINEL"
      refute log =~ @credential
      refute log =~ user.email
    end
  end

  describe "check 2: unexpected failures through the real executor" do
    # Runs one attempt that fails unexpectedly with `mode`, waits for it to be persisted, and
    # checks that no sentinel reached the persisted row or the logs. The intended policy is a
    # retryable failure with the safe atom recorded.
    defp unexpected_failure_check(mode, email_prefix) do
      user = register!(email_prefix <> "@example.test")
      Application.put_env(:pingit_server, :controlled_mail_mode, mode)
      start_audit_oban!()

      log =
        capture_log(fn ->
          job_id = enqueue!(user)
          job = drive_until(job_id, &(&1.errors != []))

          assert_received {:attempted, email}
          token = token_from_body(email.text_body)

          text = persisted_text(job)

          refute text =~ token
          refute text =~ user.email
          refute text =~ "expires one hour after it was issued"
          refute text =~ @credential
          refute text =~ "SENTINEL"

          # Intended policy: a retryable failure with the safe atom, and no further information.
          assert job.state == "retryable"
          assert text =~ "delivery_failed"
        end)

      refute log =~ "SENTINEL"
      refute log =~ @credential
      refute log =~ user.email
    end

    test "an unexpected exception: no sentinel is persisted or logged; retryable" do
      unexpected_failure_check(:unexpected_raise, "check2-raise")
    end

    test "an unexpected exit carrying sentinel data: no sentinel is persisted or logged; retryable" do
      unexpected_failure_check(:unexpected_exit, "check2-exit")
    end

    test "an unexpected throw carrying sentinel data: no sentinel is persisted or logged; retryable" do
      unexpected_failure_check(:unexpected_throw, "check2-throw")
    end
  end

  describe "audit 5: final-attempt cleanup through the real executor" do
    test "five failed attempts end discarded, every attempt's token is revoked, nothing leaks" do
      user = register!("final@example.test")
      start_audit_oban!()

      log =
        capture_log(fn ->
          job_id = enqueue!(user)

          job = drive_until(job_id, &(&1.state == "discarded"))

          # The real executor recorded exactly max_attempts attempts, and discarded the job.
          assert job.state == "discarded"
          assert job.attempt == 5
          assert job.max_attempts == 5
          assert length(job.errors) == 5

          # One token was created per attempt; every one is revoked, so none is active.
          tokens = reset_tokens(user)
          assert length(tokens) == 5
          assert Enum.all?(tokens, &(&1.revoked_at != nil))

          refute Enum.any?(tokens, &is_nil(&1.revoked_at))

          # Nothing sensitive was persisted in any attempt's error.
          text = persisted_text(job)
          refute text =~ "SENTINEL"
          refute text =~ @credential
          refute text =~ user.email
          assert text =~ "delivery_failed"
        end)

      refute log =~ "SENTINEL"
      refute log =~ user.email
      refute log =~ @credential
    end
  end
end
