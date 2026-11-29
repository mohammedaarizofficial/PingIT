defmodule PingitServer.Accounts.PasswordResetConcurrencyTest do
  # M1-F S3 concurrency (tag :concurrency; committed data, outside the sandbox).
  #
  # Synchronisation uses explicit messages and database state, never fixed sleeps. A lock
  # holder runs on its own checked-out connection and reports `:held` once it owns the lock.
  # Contention is therefore certain, not timing-dependent. Run with:
  #
  #   TEST_DB_POOL_SIZE=44 POSTGRES_TEST_DB=pingit_concurrency_test \
  #     mix test --only concurrency --warnings-as-errors
  use ExUnit.Case, async: false

  @moduletag :concurrency

  use Oban.Testing, repo: PingitServer.Repo

  import Ecto.Query, only: [from: 2]

  alias Ecto.Adapters.SQL.Sandbox
  alias PingitServer.Accounts
  alias PingitServer.Accounts.{PasswordResetWorker, User, UserToken}
  alias PingitServer.Mailer
  alias PingitServer.Repo
  alias PingitServer.TestDatabase

  @password "correct horse battery"
  @lock_wait_ms 15_000

  setup do
    assert_test_database!()
    Sandbox.mode(Repo, :auto)

    previous_mailer = Application.get_env(:pingit_server, Mailer)
    previous_mode = Application.get_env(:pingit_server, :controlled_mail_mode)
    previous_pid = Application.get_env(:pingit_server, :controlled_mail_pid)
    previous_block = Application.get_env(:pingit_server, :controlled_mail_block_address)

    Application.put_env(:pingit_server, Mailer,
      adapter: PingitServer.Test.MailAdapters.Controlled
    )

    Application.put_env(:pingit_server, :controlled_mail_mode, :record)
    Application.put_env(:pingit_server, :controlled_mail_pid, self())

    on_exit(fn ->
      assert_test_database!()
      Application.put_env(:pingit_server, Mailer, previous_mailer)
      Application.put_env(:pingit_server, :controlled_mail_mode, previous_mode)
      Application.put_env(:pingit_server, :controlled_mail_pid, previous_pid)
      Application.put_env(:pingit_server, :controlled_mail_block_address, previous_block)
      Repo.query!("TRUNCATE oban_jobs, user_tokens, devices, users CASCADE")
      Sandbox.mode(Repo, :manual)
    end)

    :ok
  end

  defp assert_test_database!, do: TestDatabase.assert_allowed!(Repo.config()[:database])

  defp register!(email) do
    {:ok, :accepted} =
      Accounts.register_user(%{
        email: email,
        password: @password,
        display_name: "Concurrent Worker",
        timezone: "Etc/UTC",
        locale: "en"
      })

    Repo.get_by!(User, email: email)
  end

  defp run(user), do: perform_job(PasswordResetWorker, %{"user_id" => user.id})

  defp active_reset_count(user) do
    Repo.aggregate(
      from(t in UserToken,
        where: t.user_id == ^user.id and t.context == "reset_password" and is_nil(t.revoked_at)
      ),
      :count
    )
  end

  defp lock_key(user_id), do: "password_reset:" <> user_id

  # Holds the per-user lock on its own connection until told to release it. The lock is
  # acquired with the same statement the worker uses.
  defp hold_lock(user_id) do
    parent = self()

    task =
      Task.async(fn ->
        Repo.checkout(fn ->
          %{rows: [[true]]} =
            Repo.query!("SELECT pg_try_advisory_lock(hashtextextended($1, 0))", [
              lock_key(user_id)
            ])

          send(parent, :held)

          receive do
            :release ->
              Repo.query!("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [
                lock_key(user_id)
              ])
          end
        end)
      end)

    assert_receive :held, @lock_wait_ms
    task
  end

  defp release_lock(task) do
    send(task.pid, :release)
    Task.await(task, @lock_wait_ms)
  end

  # True when this process can take the per-user lock now (and releases it again).
  defp lock_free?(user_id) do
    Repo.checkout(fn ->
      %{rows: [[acquired]]} =
        Repo.query!("SELECT pg_try_advisory_lock(hashtextextended($1, 0))", [lock_key(user_id)])

      if acquired do
        Repo.query!("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [lock_key(user_id)])
      end

      acquired
    end)
  end

  defp wait_until_lock_free(user_id, deadline) do
    cond do
      lock_free?(user_id) -> :ok
      System.monotonic_time(:millisecond) > deadline -> flunk("lock was not released")
      true -> Process.sleep(10) && wait_until_lock_free(user_id, deadline)
    end
  end

  test "lock contention snoozes without creating a token; the job succeeds after release" do
    user = register!("contend@example.test")
    holder = hold_lock(user.id)

    assert {:snooze, 20} = run(user)
    assert active_reset_count(user) == 0
    refute_received {:sent, _}

    release_lock(holder)

    assert :ok = run(user)
    assert active_reset_count(user) == 1
    assert_received {:sent, _}
  end

  test "different users are not serialized: one user's lock does not block another user's delivery" do
    user_a = register!("usera@example.test")
    user_b = register!("userb@example.test")
    holder = hold_lock(user_a.id)

    assert :ok = run(user_b)
    assert active_reset_count(user_b) == 1
    assert active_reset_count(user_a) == 0

    release_lock(holder)
  end

  test "a slow provider holds one user's lock: the same user snoozes, another user proceeds" do
    user_a = register!("slow-a@example.test")
    user_b = register!("slow-b@example.test")

    Application.put_env(:pingit_server, :controlled_mail_mode, :block)
    Application.put_env(:pingit_server, :controlled_mail_block_address, user_a.email)

    slow = Task.async(fn -> run(user_a) end)
    assert_receive {:blocked, slow_pid}, @lock_wait_ms
    assert active_reset_count(user_a) == 1

    # The same user, while the first delivery is blocked: snoozes and creates no token.
    assert {:snooze, 20} = run(user_a)
    assert active_reset_count(user_a) == 1

    # A different user is not blocked by the slow provider for user A.
    assert :ok = run(user_b)
    assert_received {:sent, _}

    send(slow_pid, :release)
    assert :ok = Task.await(slow, @lock_wait_ms)
    assert active_reset_count(user_a) == 1
    assert_received {:sent, _}
  end

  test "killing the lock holder releases the lock through connection close" do
    user = register!("killed@example.test")
    holder = hold_lock(user.id)

    # Unlink so the test process survives the kill, then kill the holder while it owns the lock.
    Process.unlink(holder.pid)
    Process.exit(holder.pid, :kill)

    wait_until_lock_free(user.id, System.monotonic_time(:millisecond) + @lock_wait_ms)

    assert :ok = run(user)
    assert active_reset_count(user) == 1
  end

  test "an exception during delivery releases the lock and leaves no token behind" do
    user = register!("raised-lock@example.test")
    Application.put_env(:pingit_server, :controlled_mail_mode, :raise)

    assert {:error, :delivery_failed} = run(user)
    assert active_reset_count(user) == 0
    assert lock_free?(user.id)
  end

  test "simultaneous requests for one user leave exactly one incomplete job (insert-time lock)" do
    user = register!("simul@example.test")

    # The default test instance runs with testing: :manual, which disables Oban's insert-time
    # advisory lock (deps/oban/lib/oban/engines/basic.ex, acquire_lock/2). This race test
    # therefore uses a dedicated instance in production's :disabled mode, without queues or
    # plugins.
    start_supervised!(
      {Oban,
       name: PasswordResetRaceOban,
       repo: Repo,
       queues: [],
       plugins: [],
       testing: :disabled,
       peer: false}
    )

    results =
      1..4
      |> Enum.map(fn _ ->
        Task.async(fn -> PasswordResetWorker.enqueue(user.id, name: PasswordResetRaceOban) end)
      end)
      |> Enum.map(&Task.await(&1, @lock_wait_ms))

    statuses = Enum.map(results, fn {:ok, status} -> status end)
    assert Enum.count(statuses, &(&1 == :enqueued)) == 1
    assert Enum.count(statuses, &(&1 == :coalesced)) == 3

    count =
      Repo.aggregate(
        from(j in Oban.Job, where: j.worker == ^inspect(PasswordResetWorker)),
        :count
      )

    assert count == 1
  end
end
