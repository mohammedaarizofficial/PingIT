defmodule PingitServer.ObanFoundationTest do
  # M1-F S1: Oban foundation only. No reset worker, token or email logic is exercised here.
  use PingitServer.DataCase, async: false
  use Oban.Testing, repo: PingitServer.Repo

  import ExUnit.CaptureLog

  alias Oban.Job
  alias PingitServer.Repo

  defmodule NoopWorker do
    @moduledoc false
    # Test-only worker. It does nothing and exists only to exercise the job pipeline.
    use Oban.Worker, queue: :default, max_attempts: 1

    @impl Oban.Worker
    def perform(_job), do: :ok
  end

  describe "startup and supervision" do
    test "Oban is started under the application supervisor" do
      oban_pid = Oban.whereis(Oban)
      assert is_pid(oban_pid)

      children = Supervisor.which_children(PingitServer.Supervisor)
      assert Enum.any?(children, fn {_id, pid, _type, _mods} -> pid == oban_pid end)
    end

    test "runs in manual testing mode with no queues or plugins" do
      conf = Oban.config(Oban)

      assert conf.testing == :manual
      assert conf.queues == []
      assert conf.plugins == []
      assert conf.repo == PingitServer.Repo
    end

    test "no default telemetry logger is attached" do
      handler_id = Oban.Telemetry.default_handler_id()
      refute Enum.any?(:telemetry.list_handlers([]), &(&1.id == handler_id))
    end
  end

  describe "migration" do
    test "the Oban migration is applied to the test database" do
      assert 20_261_129_100_001 in Ecto.Migrator.migrated_versions(Repo)
    end

    test "the oban_jobs table exists" do
      assert %{rows: [[true]]} = Repo.query!("SELECT to_regclass('public.oban_jobs') IS NOT NULL")
    end
  end

  describe "job persistence" do
    test "a job is inserted and persisted with exactly the payload given" do
      user_id = Ecto.UUID.generate()

      assert {:ok, %Job{id: id, state: "available", queue: "default"}} =
               Oban.insert(NoopWorker.new(%{user_id: user_id}))

      assert %Job{args: %{"user_id" => ^user_id}, worker: worker} = Repo.get!(Job, id)
      assert worker == inspect(NoopWorker)
    end

    test "a nil user id is stored as an explicit nil and no other keys are added" do
      assert {:ok, %Job{id: id}} = Oban.insert(NoopWorker.new(%{user_id: nil}))
      assert %Job{args: args} = Repo.get!(Job, id)
      assert args == %{"user_id" => nil}
    end

    test "inserted jobs are not executed automatically" do
      assert {:ok, %Job{id: id}} = Oban.insert(NoopWorker.new(%{user_id: nil}))
      assert %Job{state: "available"} = Repo.get!(Job, id)
      assert_enqueued(worker: NoopWorker)
    end
  end

  describe "manual execution" do
    test "a test performs a job explicitly and gets its result" do
      assert :ok = perform_job(NoopWorker, %{"user_id" => Ecto.UUID.generate()})
    end
  end

  describe "logging" do
    test "inserting and performing a job emits no warning or error log" do
      log =
        capture_log(fn ->
          assert {:ok, _job} = Oban.insert(NoopWorker.new(%{user_id: Ecto.UUID.generate()}))
          assert :ok = perform_job(NoopWorker, %{"user_id" => nil})
        end)

      assert log == ""
    end
  end
end
