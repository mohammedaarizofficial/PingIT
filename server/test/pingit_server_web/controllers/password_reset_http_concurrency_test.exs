defmodule PingitServerWeb.PasswordResetHttpConcurrencyTest do
  # M1-F S4 final acceptance: concurrent HTTP forgot-password requests for one known account.
  #
  # The requests go through the real endpoint, router, rate-limit plug and controller. The
  # test never calls the worker's enqueue function itself.
  #
  # Insert-time uniqueness needs a dedicated Oban instance in production's `testing: :disabled`
  # mode, because the default test instance takes no advisory lock (deps/oban/lib/oban/engines/
  # basic.ex, acquire_lock/2). The controller reaches that instance through the configuration
  # key :password_reset_oban_name, whose default is `Oban`. That key is set here and restored
  # afterwards. Production behaviour is unchanged.
  #
  # Synchronisation: each request task reports ready and waits for an explicit go message.
  # The test releases all of them after every task is ready. There are no sleeps.
  #
  # Runs against committed data, outside the sandbox. Run with:
  #
  #   TEST_DB_POOL_SIZE=44 POSTGRES_TEST_DB=pingit_concurrency_test \
  #     mix test --only concurrency --warnings-as-errors
  use ExUnit.Case, async: false

  @moduletag :concurrency

  import Phoenix.ConnTest
  import Ecto.Query, only: [from: 2]

  alias Ecto.Adapters.SQL.Sandbox
  alias PingitServer.Accounts
  alias PingitServer.Accounts.{PasswordResetWorker, User}
  alias PingitServer.Repo
  alias PingitServer.TestDatabase

  @endpoint PingitServerWeb.Endpoint
  @path "/api/v1/auth/password/forgot"
  @requests 8
  @wait_ms 15_000
  @http_instance PasswordResetHttpOban
  @client_ip {10, 77, 77, 77}
  @password "correct horse battery"

  setup do
    TestDatabase.assert_allowed!(Repo.config()[:database])
    Sandbox.mode(Repo, :auto)

    previous = Application.get_env(:pingit_server, :password_reset_oban_name)
    Application.put_env(:pingit_server, :password_reset_oban_name, @http_instance)

    start_supervised!(
      {Oban,
       name: @http_instance, repo: Repo, queues: [], plugins: [], testing: :disabled, peer: false}
    )

    on_exit(fn ->
      TestDatabase.assert_allowed!(Repo.config()[:database])

      case previous do
        nil -> Application.delete_env(:pingit_server, :password_reset_oban_name)
        value -> Application.put_env(:pingit_server, :password_reset_oban_name, value)
      end

      Repo.query!("TRUNCATE oban_jobs, user_tokens, devices, users CASCADE")
      Sandbox.mode(Repo, :manual)
    end)

    :ok
  end

  test "concurrent HTTP forgot requests for one known account leave exactly one incomplete job" do
    email = "http-concurrent-#{System.unique_integer([:positive])}@example.test"

    {:ok, :accepted} =
      Accounts.register_user(%{
        email: email,
        password: @password,
        display_name: "Concurrent HTTP",
        timezone: "Etc/UTC",
        locale: "en"
      })

    user = Repo.get_by!(User, email: email)

    # Start the requests. Each task reports ready, then waits for the go message.
    parent = self()

    tasks =
      for _ <- 1..@requests do
        Task.async(fn ->
          send(parent, {:ready, self()})

          receive do
            :go -> :ok
          end

          build_conn()
          |> Map.put(:remote_ip, @client_ip)
          |> post(@path, %{"email" => email})
        end)
      end

    # Barrier: every request is ready before any is released.
    pids =
      for _ <- 1..@requests do
        assert_receive {:ready, pid}, @wait_ms
        pid
      end

    assert length(Enum.uniq(pids)) == @requests

    Enum.each(tasks, fn task -> send(task.pid, :go) end)
    responses = Enum.map(tasks, &Task.await(&1, @wait_ms))

    # Every request got the same 202 response.
    assert length(responses) == @requests

    for response <- responses do
      assert response.status == 202
      assert response.resp_body == ~s({"status":"accepted"})
    end

    # Exactly one incomplete reset job exists for this user.
    incomplete =
      Repo.all(
        from(j in Oban.Job,
          where:
            j.worker == ^inspect(PasswordResetWorker) and
              j.state != "completed" and j.state != "discarded" and j.state != "cancelled"
        )
      )

    assert length(incomplete) == 1
    [job] = incomplete

    # The job carries the user identifier only: no email, token or other sensitive data.
    assert job.args == %{"user_id" => user.id}
    refute inspect(job.args) =~ email
    refute inspect(job.meta) =~ email
    refute inspect(job.args) =~ "token"
  end
end
