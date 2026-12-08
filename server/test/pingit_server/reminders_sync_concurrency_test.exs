defmodule PingitServer.RemindersSyncConcurrencyTest do
  # Commit-order guarantee of the change feed (API_SPEC.md section 6, ARCHITECTURE 8.4).
  #
  # Scenario. A holder transaction takes the change-feed advisory lock and allocates change_seq
  # value N, but does not commit. A writer calling PingitServer.Reminders.create/2 must block on
  # the same lock, so it cannot allocate N+1 and commit it first. A reader must see nothing from
  # the writer while the holder is in flight. After the holder commits, the writer proceeds and
  # receives a larger change_seq, and the sync page returns both rows in sequence order.
  #
  # Blocking is proven by the database (pg_stat_activity reports the writer waiting on an advisory
  # lock), not by timing. Runs outside the Ecto sandbox against committed data, so it is excluded
  # from the default run and selected with `mix test --only concurrency`. The setup and teardown
  # refuse to run unless the database passes the allowlist in PingitServer.TestDatabase.
  use ExUnit.Case, async: false

  @moduletag :concurrency

  import PingitServerWeb.AuthHelpers

  alias Ecto.Adapters.SQL.Sandbox
  alias PingitServer.Repo
  alias PingitServer.Reminders
  alias PingitServer.Reminders.{ChangeFeed, Reminder}
  alias PingitServer.TestDatabase

  @poll_timeout_ms 15_000

  setup do
    assert_test_database!()
    assert Repo.config()[:pool_size] >= 3, "the scenario needs at least 3 pooled connections"
    Sandbox.mode(Repo, :auto)

    on_exit(fn ->
      assert_test_database!()
      Repo.query!("TRUNCATE users CASCADE")
      Sandbox.mode(Repo, :manual)
    end)

    :ok
  end

  defp assert_test_database!, do: TestDatabase.assert_allowed!(Repo.config()[:database])

  defp future do
    DateTime.utc_now() |> DateTime.add(3600, :second) |> DateTime.truncate(:microsecond)
  end

  test "a later writer cannot commit a higher change_seq ahead of an in-flight lower one" do
    user = create_user()
    parent = self()

    holder =
      Task.async(fn ->
        Repo.transaction(fn ->
          ChangeFeed.lock!()
          seq = ChangeFeed.next_seq!()
          send(parent, {:holder_allocated, seq})

          receive do
            :commit -> :ok
          end

          Repo.insert!(%Reminder{
            user_id: user.id,
            task: "holder",
            trigger_type: "time",
            scheduled_at: future(),
            change_seq: seq
          })

          seq
        end)
      end)

    assert_receive {:holder_allocated, holder_seq}, @poll_timeout_ms

    writer =
      Task.async(fn ->
        Reminders.create(user, %{
          "task" => "writer",
          "trigger_type" => "time",
          "scheduled_at" => DateTime.to_iso8601(future())
        })
      end)

    wait_until_blocked!(System.monotonic_time(:millisecond) + @poll_timeout_ms)

    # While the holder is in flight, the writer's row is not visible to a reader.
    assert {:ok, %{rows: []}} = Reminders.sync(user, %{"cursor" => "0"})

    send(holder.pid, :commit)
    assert {:ok, ^holder_seq} = Task.await(holder, @poll_timeout_ms)

    assert {:ok, writer_reminder} = Task.await(writer, @poll_timeout_ms)
    assert writer_reminder.change_seq > holder_seq

    assert {:ok, %{rows: rows}} = Reminders.sync(user, %{"cursor" => "0"})
    assert Enum.map(rows, & &1.change_seq) == [holder_seq, writer_reminder.change_seq]
  end

  defp wait_until_blocked!(deadline) do
    %{rows: [[waiting]]} =
      Repo.query!("""
      SELECT count(*) FROM pg_stat_activity
      WHERE wait_event_type = 'Lock' AND wait_event = 'advisory' AND datname = current_database()
      """)

    cond do
      waiting >= 1 ->
        :ok

      System.monotonic_time(:millisecond) > deadline ->
        flunk("the writer never blocked on the change-feed advisory lock")

      true ->
        receive do
        after
          20 -> wait_until_blocked!(deadline)
        end
    end
  end
end
