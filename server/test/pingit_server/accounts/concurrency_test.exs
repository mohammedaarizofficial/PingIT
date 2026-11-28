defmodule PingitServer.Accounts.ConcurrencyTest do
  # Race-safety tests (module-1-authentication.md sections 5.1 and 7, 15; ARCHITECTURE 12.1).
  #
  # Concurrency is proven, not assumed. Each contending task:
  #   1. checks out its own database connection (auto sandbox mode; one connection per process),
  #   2. reports its PostgreSQL backend pid while it holds an open transaction,
  #   3. waits at a barrier until every task holds a connection, then all are released together.
  # The test asserts that all backend pids are distinct, so the tasks really run on separate
  # connections at the same moment. Only then is the operation under test executed.
  #
  # These tests run committed data, outside the transactional sandbox, and are excluded from
  # the default `mix test` run. Run them with:
  #
  #     mix test --only concurrency --warnings-as-errors
  #
  # Each test truncates the three tables afterwards. The truncate is refused unless the
  # configured database name contains "test", so a non-test database is never touched.
  use ExUnit.Case, async: false

  @moduletag :concurrency

  alias Ecto.Adapters.SQL.Sandbox
  alias PingitServer.Accounts
  alias PingitServer.Accounts.{User, UserToken}
  alias PingitServer.Devices
  alias PingitServer.Devices.Device
  alias PingitServer.Repo

  import Ecto.Query, only: [from: 2]

  @tasks 20
  @password "correct horse battery"

  setup do
    database = Repo.config()[:database]

    unless String.contains?(to_string(database), "test") do
      raise "refusing to run concurrency tests against non-test database #{inspect(database)}"
    end

    Sandbox.mode(Repo, :auto)

    on_exit(fn ->
      Repo.query!("TRUNCATE user_tokens, devices, users CASCADE")
      Sandbox.mode(Repo, :manual)
    end)

    :ok
  end

  # Runs `fun.(index)` in `n` tasks, each on its own connection, released simultaneously.
  # Returns the list of results in index order.
  defp run_at_once(n, fun) do
    parent = self()

    tasks = for i <- 1..n, do: Task.async(fn -> hold_then_run(parent, i, fun) end)

    holders =
      for _ <- 1..n do
        assert_receive {:holding, _index, backend, task_pid}, 30_000
        {backend, task_pid}
      end

    backends = Enum.map(holders, &elem(&1, 0))

    assert length(Enum.uniq(backends)) == n,
           "expected #{n} distinct database connections, got #{length(Enum.uniq(backends))}"

    Enum.each(holders, fn {_backend, task_pid} -> send(task_pid, :release) end)

    Task.await_many(tasks, 60_000)
  end

  defp hold_then_run(parent, index, fun) do
    Repo.transaction(fn -> hold_connection(parent, index) end)
    fun.(index)
  end

  defp hold_connection(parent, index) do
    %{rows: [[backend]]} = Repo.query!("SELECT pg_backend_pid()")
    send(parent, {:holding, index, backend, self()})

    receive do
      :release -> :ok
    after
      60_000 -> raise "release barrier timed out"
    end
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

    results = run_at_once(@tasks, fn _i -> Accounts.issue_session(user, device) end)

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
      run_at_once(@tasks, fn i ->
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

    assert Repo.aggregate(from(u in User, where: u.email == ^(base <> "@example.com")), :count) ==
             1
  end

  test "simultaneous claims of one new device id by two users leave exactly one owner" do
    owners =
      for _ <- 1..2,
          do: register!("race.claim#{System.unique_integer([:positive])}@example.com")

    device_id = Ecto.UUID.generate()

    results =
      run_at_once(2, fn i ->
        owner = Enum.at(owners, i - 1)
        Devices.claim_for_user(owner, device_params(device_id))
      end)

    assert Enum.count(results, &match?({:ok, _}, &1)) == 1
    assert Enum.count(results, &(&1 == {:error, :device_unavailable})) == 1

    winner_id =
      Enum.find_value(results, fn
        {:ok, %Device{user_id: uid}} -> uid
        _ -> nil
      end)

    assert %Device{user_id: ^winner_id} = Repo.get!(Device, device_id)
  end
end
