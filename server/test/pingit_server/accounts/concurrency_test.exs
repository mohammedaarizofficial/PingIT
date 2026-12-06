defmodule PingitServer.Accounts.ConcurrencyTest do
  # Race-safety tests (module-1-authentication.md sections 5.1 and 7, 15; ARCHITECTURE 12.1).
  #
  # What is proven, and how. Each of the N contending tasks:
  #   1. checks out its own database connection (Repo.checkout, auto sandbox mode),
  #   2. reports its PostgreSQL backend pid; the test asserts the N pids are distinct,
  #   3. waits at a barrier and is released together with all the others,
  #   4. runs the real production operation (Accounts.register_user/1,
  #      Devices.claim_for_user/2, Accounts.authenticate/2, Accounts.issue_session/2).
  #
  # Simultaneity is proven by the database, not by timing. Before the tasks are released a
  # test-owned gate is closed, and the test polls pg_stat_activity (with a timeout, no fixed
  # sleep as synchronisation) until ALL N backends are blocked on that gate
  # (wait_event_type = 'Lock', running the expected statement). Only then is the gate opened.
  # At that moment N transactions are provably in flight at once, whatever the scheduler or
  # the duration of the operations. Two gates are used:
  #
  #   * Row lock (login path): a holder transaction takes SELECT ... FOR UPDATE on the
  #     device row, the lock Accounts.issue_session/2 itself takes. The N issue_session
  #     transactions queue behind it.
  #   * Insert gate (registration and device claim): the winner's insert is short, so there
  #     is no natural wait. The test creates a BEFORE INSERT trigger on users or devices
  #     that takes a shared transaction-level advisory lock; a holder transaction holds the
  #     same lock exclusively. All N inserts block inside the INSERT statement. The trigger
  #     function and triggers are created by the test only (never in a migration), only
  #     after the database allowlist check, and dropped in on_exit. While no holder owns the
  #     exclusive lock the trigger is a no-op, so a leaked trigger could not block anything.
  #
  # Limits: in the full-login test (authenticate, claim, issue_session) the gate covers the
  # device-claim insert; the later issue_session row-lock contention is proven by the
  # dedicated login test. Correctness is asserted on the resulting rows, never on timing.
  #
  # These tests run against committed data, outside the transactional sandbox, and are
  # excluded from the default `mix test` run (test_helper.exs). `--only concurrency` was
  # verified to select them (the CLI include filter overrides the helper's exclusion), so:
  #
  #     TEST_DB_POOL_SIZE=44 POSTGRES_TEST_DB=pingit_concurrency_test \
  #       mix test --only concurrency --warnings-as-errors
  #
  # The pool must hold every task's connection plus the gate holder and the poller, hence
  # TEST_DB_POOL_SIZE (see config/test.exs); a smaller pool fails immediately with a clear
  # message. The setup and on_exit refuse to run unless the database passes the exact
  # allowlist in PingitServer.TestDatabase, before any TRUNCATE or DDL.
  use ExUnit.Case, async: false

  @moduletag :concurrency

  alias Ecto.Adapters.SQL.Sandbox
  alias PingitServer.Accounts
  alias PingitServer.Accounts.{User, UserToken}
  alias PingitServer.Devices
  alias PingitServer.Devices.Device
  alias PingitServer.Repo
  alias PingitServer.TestDatabase

  import Ecto.Query, only: [from: 2]

  @tasks 20
  @password "correct horse battery"
  @gate_key 7_410_117
  @poll_timeout_ms 15_000

  setup do
    assert_test_database!()
    Sandbox.mode(Repo, :auto)

    on_exit(fn ->
      assert_test_database!()
      drop_gate!()
      Repo.query!("TRUNCATE user_tokens, devices, users CASCADE")
      Sandbox.mode(Repo, :manual)
    end)

    :ok
  end

  defp assert_test_database!, do: TestDatabase.assert_allowed!(Repo.config()[:database])

  defp install_gate!(table) when table in [:users, :devices] do
    assert_test_database!()

    Repo.query!("""
    CREATE OR REPLACE FUNCTION pingit_concurrency_gate() RETURNS trigger AS $$
    BEGIN
      PERFORM pg_advisory_xact_lock_shared(#{@gate_key});
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
    """)

    Repo.query!("DROP TRIGGER IF EXISTS pingit_concurrency_gate ON #{table}")

    Repo.query!("""
    CREATE TRIGGER pingit_concurrency_gate BEFORE INSERT ON #{table}
    FOR EACH ROW EXECUTE FUNCTION pingit_concurrency_gate()
    """)
  end

  defp drop_gate! do
    assert_test_database!()
    Repo.query!("DROP TRIGGER IF EXISTS pingit_concurrency_gate ON users")
    Repo.query!("DROP TRIGGER IF EXISTS pingit_concurrency_gate ON devices")
    Repo.query!("DROP FUNCTION IF EXISTS pingit_concurrency_gate()")
  end

  # Starts a transaction that takes `sql` (a lock) and keeps it until told to release.
  defp start_holder(sql, params) do
    parent = self()

    task =
      Task.async(fn ->
        Repo.transaction(
          fn ->
            Repo.query!(sql, params)
            send(parent, {:holding, self()})

            receive do
              :release -> :ok
            after
              120_000 -> raise "gate holder was never released"
            end
          end,
          timeout: 150_000
        )
      end)

    assert_receive {:holding, _pid}, 30_000
    task
  end

  # Returns {holder_task, blocked_wait_events, statement_pattern}.
  defp close_gate({:insert_gate, table}) do
    install_gate!(table)
    holder = start_holder("SELECT pg_advisory_xact_lock($1)", [@gate_key])
    {holder, ["advisory"], ~s(%INSERT INTO "#{table}"%)}
  end

  defp close_gate({:row_lock, device_id}) do
    {:ok, uuid} = Ecto.UUID.dump(device_id)
    holder = start_holder("SELECT 1 FROM devices WHERE id = $1 FOR UPDATE", [uuid])
    {holder, ["tuple", "transactionid"], "%FOR UPDATE%"}
  end

  # Logins take the user row lock first (lock order: user, device, ownership, tokens), so the
  # concurrent logins queue here rather than at the device insert.
  defp close_gate({:user_row_lock, user_id}) do
    {:ok, uuid} = Ecto.UUID.dump(user_id)
    holder = start_holder("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [uuid])
    {holder, ["tuple", "transactionid"], "%FOR UPDATE%"}
  end

  defp open_gate(holder) do
    send(holder.pid, :release)
    assert {:ok, :ok} = Task.await(holder, 30_000)
  end

  # Polls until every backend is blocked on a lock running the expected statement.
  defp await_all_blocked(backends, wait_events, pattern) do
    deadline = System.monotonic_time(:millisecond) + @poll_timeout_ms
    poll_blocked(backends, wait_events, pattern, deadline)
  end

  defp poll_blocked(backends, wait_events, pattern, deadline) do
    %{rows: rows} =
      Repo.query!(
        """
        SELECT wait_event FROM pg_stat_activity
        WHERE pid = ANY($1) AND wait_event_type = 'Lock' AND query LIKE $2
        """,
        [backends, pattern]
      )

    blocked = Enum.count(rows, fn [event] -> event in wait_events end)

    cond do
      blocked == length(backends) ->
        :ok

      System.monotonic_time(:millisecond) > deadline ->
        flunk("only #{blocked} of #{length(backends)} backends blocked on the gate in time")

      true ->
        :timer.sleep(10)
        poll_blocked(backends, wait_events, pattern, deadline)
    end
  end

  # Runs `fun.(index)` in `n` tasks, each on its own connection, released together while
  # `gate` is closed. Returns the results in index order after asserting distinct
  # connections and that all n backends were simultaneously blocked on the gate.
  defp run_at_once(n, gate, fun) do
    pool_size = Repo.config()[:pool_size]

    assert pool_size >= n + 3,
           "pool_size #{pool_size} is below #{n + 3}; run with TEST_DB_POOL_SIZE=#{n * 2 + 4}"

    {holder, wait_events, pattern} = close_gate(gate)

    parent = self()
    tasks = for i <- 1..n, do: Task.async(fn -> checkout_wait_run(parent, i, fun) end)

    ready =
      for _ <- 1..n do
        assert_receive {:ready, _index, backend, task_pid}, 30_000
        {backend, task_pid}
      end

    backends = Enum.map(ready, &elem(&1, 0))

    assert length(Enum.uniq(backends)) == n,
           "expected #{n} distinct database connections, got #{length(Enum.uniq(backends))}"

    Enum.each(ready, fn {_backend, task_pid} -> send(task_pid, :go) end)

    await_all_blocked(backends, wait_events, pattern)
    open_gate(holder)

    outcomes = Task.await_many(tasks, 60_000)

    assert outcomes |> Enum.map(& &1.backend) |> Enum.sort() == Enum.sort(backends)

    Enum.map(outcomes, & &1.result)
  end

  defp checkout_wait_run(parent, index, fun) do
    Repo.checkout(fn ->
      %{rows: [[backend]]} = Repo.query!("SELECT pg_backend_pid()")
      send(parent, {:ready, index, backend, self()})

      receive do
        :go -> :ok
      after
        60_000 -> raise "start barrier timed out"
      end

      %{backend: backend, result: fun.(index)}
    end)
  end

  defp register!(email) do
    {:ok, :accepted} =
      Accounts.register_user(%{
        "email" => email,
        "password" => @password,
        "display_name" => "Race User",
        "timezone" => "Etc/UTC",
        "locale" => "en"
      })

    {:ok, user} = Accounts.authenticate(email, @password)
    user
  end

  defp device_params(id) do
    %{
      "id" => id,
      "platform" => "ios",
      "app_version" => "1.0.0",
      "os_version" => "17.0",
      "model" => "iPhone"
    }
  end

  test "20 simultaneous logins on one device leave exactly one live session" do
    user = register!("race.login#{System.unique_integer([:positive])}@example.com")
    {:ok, device} = Devices.claim_for_user(user, device_params(Ecto.UUID.generate()))

    results =
      run_at_once(@tasks, {:row_lock, device.id}, fn _i ->
        Accounts.issue_session(user, device)
      end)

    assert Enum.all?(results, &match?({:ok, _}, &1))

    active =
      from(t in UserToken,
        where: t.device_id == ^device.id and t.context == "session" and is_nil(t.revoked_at)
      )

    assert Repo.aggregate(active, :count) == 1

    assert Repo.aggregate(from(t in UserToken, where: t.device_id == ^device.id), :count) ==
             @tasks
  end

  test "20 simultaneous registrations with one normalised email create exactly one account" do
    base = "race.register#{System.unique_integer([:positive])}"

    results =
      run_at_once(@tasks, {:insert_gate, :users}, fn i ->
        # Vary the letter case and whitespace: normalisation plus the citext index must converge.
        email =
          if rem(i, 2) == 0,
            do: "  " <> base <> "@example.com ",
            else: String.upcase(base) <> "@EXAMPLE.com"

        Accounts.register_user(%{
          "email" => email,
          "password" => @password,
          "display_name" => "Race User",
          "timezone" => "Etc/UTC",
          "locale" => "en"
        })
      end)

    assert Enum.all?(results, &(&1 == {:ok, :accepted}))

    assert results |> Enum.uniq() |> length() == 1

    assert Repo.aggregate(from(u in User, where: u.email == ^(base <> "@example.com")), :count) ==
             1

    assert Repo.aggregate(User, :count) == 1
  end

  test "20 simultaneous full logins on one device leave one owner and one live session" do
    email = "race.full#{System.unique_integer([:positive])}@example.com"
    user = register!(email)
    device_id = Ecto.UUID.generate()

    results =
      run_at_once(@tasks, {:user_row_lock, user.id}, fn _i ->
        with {:ok, authenticated} <- Accounts.authenticate(email, @password) do
          Accounts.login_session(authenticated, device_params(device_id))
        end
      end)

    assert Enum.all?(results, &match?({:ok, %{token: _}}, &1))

    assert results |> Enum.map(fn {:ok, %{token: token}} -> token end) |> Enum.uniq() |> length() ==
             @tasks

    tokens = Repo.all(from(t in UserToken, where: t.device_id == ^device_id))
    assert length(tokens) == @tasks

    {live, others} = Enum.split_with(tokens, &(&1.context == "session" and is_nil(&1.revoked_at)))
    assert length(live) == 1
    assert Enum.all?(others, &(not is_nil(&1.revoked_at)))

    assert Repo.aggregate(from(d in Device, where: d.id == ^device_id), :count) == 1
    # The identity row has no owner column. Ownership is asserted through device_ownerships.
    assert %Device{} = Repo.get!(Device, device_id)
    assert [%{user_id: owner_id}] = active_ownerships(device_id)
    assert owner_id == user.id

    # Exactly one active ownership for the device, held by the logging-in account.
    assert [%{user_id: ^owner_id, released_at: nil}] =
             Repo.all(
               from(o in PingitServer.Devices.DeviceOwnership,
                 where: o.device_id == ^device_id and is_nil(o.released_at)
               )
             )
  end

  test "simultaneous claims of one new device id by two users leave exactly one owner" do
    owners =
      for _ <- 1..2,
          do: register!("race.claim#{System.unique_integer([:positive])}@example.com")

    device_id = Ecto.UUID.generate()

    results =
      run_at_once(2, {:insert_gate, :devices}, fn i ->
        owner = Enum.at(owners, i - 1)
        Devices.claim_for_user(owner, device_params(device_id))
      end)

    assert Enum.count(results, &match?({:ok, _}, &1)) == 1
    assert Enum.count(results, &(&1 == {:error, :device_unavailable})) == 1

    # The winner is the account holding the single active ownership.
    assert %Device{} = Repo.get!(Device, device_id)
    assert [%{user_id: winner_id}] = active_ownerships(device_id)
    assert winner_id in Enum.map(owners, & &1.id)
  end

  defp active_ownerships(device_id) do
    Repo.all(
      from(o in PingitServer.Devices.DeviceOwnership,
        where: o.device_id == ^device_id and is_nil(o.released_at)
      )
    )
  end

  # M1-F S7: designation and revocation both take the user row, then the device row. The
  # device row is held by the gate, so both calls queue behind it. Whichever runs first, a
  # revoked device must never remain designated, and neither call may deadlock.
  test "designating and revoking one device at once cannot leave a revoked device designated" do
    user = register!("race.designate#{System.unique_integer([:positive])}@example.com")
    {:ok, device} = Devices.claim_for_user(user, device_params(Ecto.UUID.generate()))

    results =
      run_at_once(2, {:row_lock, device.id}, fn
        1 -> Devices.designate_reminder_device(user, %{"device_id" => device.id})
        2 -> Devices.revoke_device(user, device.id)
      end)

    assert [designate, revoke] = results
    assert revoke == {:ok, :revoked}
    assert match?({:ok, %User{}}, designate) or designate == {:error, :not_found}

    assert %Device{revoked_at: %DateTime{}} = Repo.get!(Device, device.id)
    assert PingitServerWeb.AuthHelpers.reminder_device_id(user.id) == nil
  end

  # M1-F S7: login (issue_session/2) and designation both lock the user row first, then the
  # device row, so they queue in the same order behind the gate. Both must complete without a
  # deadlock, leave a valid session and record the designation.
  test "login and reminder-device designation at once complete without deadlock" do
    user = register!("race.login#{System.unique_integer([:positive])}@example.com")
    {:ok, device} = Devices.claim_for_user(user, device_params(Ecto.UUID.generate()))

    results =
      run_at_once(2, {:row_lock, device.id}, fn
        1 -> Accounts.issue_session(user, device)
        2 -> Devices.designate_reminder_device(user, %{"device_id" => device.id})
      end)

    assert [{:ok, %{token: token}}, {:ok, %User{} = designated_user}] = results
    assert PingitServerWeb.AuthHelpers.reminder_device_id(designated_user) == device.id
    assert PingitServerWeb.AuthHelpers.reminder_device_id(user.id) == device.id
    assert {:ok, _} = Accounts.verify_session(token)
  end

  # M1-F S7 finding (S7 review, Medium): login and device revocation both queue behind a device
  # row lock. issue_session/2 takes the user row, then the device row. revoke_device/2 takes the
  # same two locks in the same order. Whichever commits first, the final state must hold: the
  # device is revoked, no session token for it is still active, and a token issued before the
  # revocation (if any) no longer authenticates.
  test "login and device revocation at once leave the device revoked with no usable session" do
    user = register!("race.revoke#{System.unique_integer([:positive])}@example.com")
    {:ok, device} = Devices.claim_for_user(user, device_params(Ecto.UUID.generate()))

    results =
      run_at_once(2, {:row_lock, device.id}, fn
        1 -> Accounts.issue_session(user, device)
        2 -> Devices.revoke_device(user, device.id)
      end)

    assert [login, revoke] = results
    assert revoke == {:ok, :revoked}

    # Either login ran first (a session was issued and then revoked) or revocation ran first
    # (login was refused). Both are correct; the database state below is what must hold.
    case login do
      {:ok, %{token: token}} ->
        assert {:error, :unauthorized} = Accounts.verify_session(token)

      {:error, :device_unavailable} ->
        :ok
    end

    assert %Device{revoked_at: %DateTime{}} = Repo.get!(Device, device.id)
    assert PingitServerWeb.AuthHelpers.reminder_device_id(user.id) == nil

    active_sessions =
      Repo.aggregate(
        from(t in UserToken,
          where:
            t.device_id == ^device.id and t.user_id == ^user.id and t.context == "session" and
              is_nil(t.revoked_at)
        ),
        :count
      )

    assert active_sessions == 0
  end

  # Recoverable logout (approved rule). An expired session whose ownership is still active, and a new
  # login for the same account and device, race. Both take the user row first. Whichever runs first,
  # the newest session must stay valid and its device must keep an active ownership for this user.
  # A logout that runs after the login is refused, because a live session references that ownership.
  test "recoverable logout and a new login at once never release the newer session's ownership" do
    user = register!("race.logout#{System.unique_integer([:positive])}@example.com")
    device_id = Ecto.UUID.generate()
    {:ok, %{token: old_token}} = Accounts.login_session(user, device_params(device_id))

    expired =
      DateTime.utc_now() |> DateTime.add(-3600, :second) |> DateTime.truncate(:microsecond)

    Repo.update_all(from(t in UserToken, where: t.user_id == ^user.id and t.context == "session"),
      set: [expires_at: expired]
    )

    results =
      run_at_once(2, {:user_row_lock, user.id}, fn
        1 -> Accounts.revoke_session(old_token)
        2 -> Accounts.login_session(user, device_params(device_id))
      end)

    assert [logout, login] = results
    assert {:ok, %{token: new_token}} = login
    assert {:ok, _} = Accounts.verify_session(new_token)

    assert [%{user_id: owner_id}] = active_ownerships(device_id)
    assert owner_id == user.id

    # Either order is correct: the logout released the orphan first and the login claimed a new
    # ownership, or the login reused the ownership and the logout was refused.
    assert logout in [{:ok, :revoked}, {:error, :unauthorized}]
  end
end
