defmodule PingitServer.Accounts.ResetConcurrencyTest do
  # M1-F S2 concurrency (tag :concurrency; runs against committed data, outside the sandbox).
  #
  # Method. Every reset, token-creation and session-issuance operation takes the user row
  # lock (SELECT ... FOR UPDATE) before doing anything else. A holder transaction takes that
  # lock first. The contenders are started, and the test polls pg_stat_activity until ALL of
  # them are blocked on a FOR UPDATE statement (wait_event_type = 'Lock'). Only then is the
  # holder released. Simultaneity is therefore proven by the database, not by timing, and
  # no fixed sleep is used for synchronisation. Outcomes are asserted on the resulting rows.
  #
  # Run with:
  #   TEST_DB_POOL_SIZE=44 POSTGRES_TEST_DB=pingit_concurrency_test \
  #     mix test --only concurrency --warnings-as-errors
  use ExUnit.Case, async: false

  @moduletag :concurrency

  import Ecto.Query, only: [from: 2]

  alias Ecto.Adapters.SQL.Sandbox
  alias PingitServer.Accounts
  alias PingitServer.Accounts.{User, UserToken}
  alias PingitServer.Devices
  alias PingitServer.Repo
  alias PingitServer.TestDatabase

  @contenders 6
  @poll_timeout_ms 15_000
  @password "correct horse battery"
  @new_password "a brand new passphrase"

  setup do
    assert_test_database!()
    Sandbox.mode(Repo, :auto)

    on_exit(fn ->
      assert_test_database!()
      Repo.query!("TRUNCATE user_tokens, devices, users CASCADE")
      Sandbox.mode(Repo, :manual)
    end)

    assert Repo.config()[:pool_size] >= @contenders + 3,
           "pool too small for #{@contenders} contenders; set TEST_DB_POOL_SIZE"

    :ok
  end

  defp assert_test_database!, do: TestDatabase.assert_allowed!(Repo.config()[:database])

  defp register!(email) do
    {:ok, :accepted} =
      Accounts.register_user(%{
        email: email,
        password: @password,
        display_name: "Concurrent Tester",
        timezone: "Etc/UTC",
        locale: "en"
      })

    Repo.get_by!(User, email: email)
  end

  defp device_for!(user) do
    attrs = %{
      "id" => Ecto.UUID.generate(),
      "platform" => "ios",
      "app_version" => "1.0",
      "os_version" => "17.0",
      "model" => "iPhone"
    }

    {:ok, device} = Devices.claim_for_user(user, attrs)
    device
  end

  defp active_reset_count(user) do
    Repo.aggregate(
      from(t in UserToken,
        where: t.user_id == ^user.id and t.context == "reset_password" and is_nil(t.revoked_at)
      ),
      :count
    )
  end

  defp live_sessions(user) do
    Repo.aggregate(
      from(t in UserToken,
        where: t.user_id == ^user.id and t.context == "session" and is_nil(t.revoked_at)
      ),
      :count
    )
  end

  # Holds the user row lock, starts every contender, waits until all are blocked on that
  # lock, then releases the holder. Returns the contenders' results in order.
  defp run_while_user_locked(user, funs) do
    parent = self()

    holder =
      Task.async(fn ->
        Repo.transaction(fn ->
          Repo.one(from(u in User, where: u.id == ^user.id, select: u.id, lock: "FOR UPDATE"))
          send(parent, :holding)

          receive do
            :release -> :ok
          after
            @poll_timeout_ms * 2 -> Repo.rollback(:release_timeout)
          end
        end)
      end)

    assert_receive :holding, @poll_timeout_ms

    tasks = Enum.map(funs, &Task.async/1)
    wait_for_blocked(length(funs))

    send(holder.pid, :release)
    assert {:ok, :ok} = Task.await(holder, @poll_timeout_ms * 2)

    Enum.map(tasks, &Task.await(&1, @poll_timeout_ms * 2))
  end

  defp wait_for_blocked(expected) do
    deadline = System.monotonic_time(:millisecond) + @poll_timeout_ms
    do_wait_for_blocked(expected, deadline)
  end

  defp do_wait_for_blocked(expected, deadline) do
    %{rows: [[count]]} =
      Repo.query!(
        "SELECT count(*) FROM pg_stat_activity " <>
          "WHERE datname = current_database() AND wait_event_type = 'Lock' " <>
          "AND query LIKE '%FOR UPDATE%'"
      )

    cond do
      count >= expected ->
        :ok

      System.monotonic_time(:millisecond) > deadline ->
        flunk("only #{count} of #{expected} contenders blocked on the user row lock")

      true ->
        Process.sleep(10)
        do_wait_for_blocked(expected, deadline)
    end
  end

  test "concurrent token creation leaves exactly one active reset token" do
    user = register!("conc-create@example.test")

    funs =
      for _ <- 1..@contenders do
        fn -> Accounts.create_password_reset_token(user.id, user.email) end
      end

    results = run_while_user_locked(user, funs)

    assert Enum.all?(results, &match?({:ok, _}, &1))
    assert active_reset_count(user) == 1
  end

  test "concurrent submissions of one token: exactly one succeeds" do
    user = register!("conc-consume@example.test")
    {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)

    funs =
      for _ <- 1..@contenders do
        fn -> Accounts.reset_password(token, @new_password) end
      end

    results = run_while_user_locked(user, funs)

    assert Enum.count(results, &match?({:ok, _}, &1)) == 1
    assert Enum.count(results, &match?({:error, :invalid_token}, &1)) == @contenders - 1
  end

  test "token creation racing consumption leaves at most one active token and never reuses the old one" do
    user = register!("conc-mixed@example.test")
    {:ok, %{token: old}} = Accounts.create_password_reset_token(user.id, user.email)

    creates =
      for _ <- 1..3 do
        fn -> Accounts.create_password_reset_token(user.id, user.email) end
      end

    consumes =
      for _ <- 1..3 do
        fn -> Accounts.reset_password(old, @new_password) end
      end

    results = run_while_user_locked(user, creates ++ consumes)
    {create_results, consume_results} = Enum.split(results, 3)

    assert Enum.all?(create_results, &match?({:ok, _}, &1))
    assert Enum.count(consume_results, &match?({:ok, _}, &1)) <= 1
    assert active_reset_count(user) <= 1

    # Whether consumed or revoked by a creation, the old token must now be unusable.
    assert {:error, :invalid_token} = Accounts.reset_password(old, @new_password)
  end

  test "session issuance racing a reset never leaves a live session" do
    user = register!("conc-session@example.test")
    {:ok, snapshot} = Accounts.authenticate(user.email, @password)
    device = device_for!(snapshot)
    {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)

    funs = [
      fn -> Accounts.issue_session(snapshot, device) end,
      fn -> Accounts.reset_password(token, @new_password) end
    ]

    [issue_result, reset_result] = run_while_user_locked(user, funs)

    assert {:ok, _} = reset_result
    assert match?({:ok, _}, issue_result) or match?({:error, :invalid_credentials}, issue_result)
    assert live_sessions(user) == 0
  end
end
