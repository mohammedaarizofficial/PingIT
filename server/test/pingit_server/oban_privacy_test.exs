defmodule PingitServer.ObanPrivacyTest do
  # Characterisation tests for two logging paths identified in the S1 acceptance audit.
  # They pin the current installed behaviour (oban 2.24.2, ecto_sql in mix.lock). If a
  # dependency change alters the result, the S1 and M1-F documentation must be revisited
  # before the change is accepted. Neither test proves that production is safe; production
  # protection is covered in docs/module-1-record.md.
  use PingitServer.DataCase, async: false

  import ExUnit.CaptureLog

  require Logger

  alias Oban.Job
  alias PingitServer.Repo

  defp job_with_args(user_id) do
    %Job{
      state: "available",
      queue: "default",
      worker: "PingitServer.ObanPrivacyTest.Probe",
      args: %{"user_id" => user_id},
      scheduled_at: DateTime.utc_now() |> DateTime.truncate(:microsecond)
    }
  end

  describe "retry exhaustion (Oban.Repo.transaction with on_exhausted: :log)" do
    test "the exhaustion log contains the inspected database error, including constraint detail text" do
      detail = "Key (email)=(leak@example.test) already exists."

      error = %Postgrex.Error{
        postgres: %{
          code: :unique_violation,
          message: "duplicate key value violates unique constraint",
          detail: detail
        }
      }

      log =
        capture_log(fn ->
          assert {:error, ^error} =
                   Oban.Repo.transaction(Oban.config(Oban), fn -> raise error end,
                     retry: false,
                     on_exhausted: :log
                   )
        end)

      # Oban.Repo.exhausted/3 logs inspect(error) (deps/oban/lib/oban/repo.ex). Postgrex
      # constraint-violation detail carries the offending value, so it reaches the log.
      assert log =~ "leak@example.test"
    end
  end

  describe "debug-level Ecto query logging" do
    # The test config sets the global Logger level to :warning, which the Erlang primary
    # logger filter applies before any process-level override. The level is therefore
    # lowered globally for this module only (it is async: false) and restored on exit.
    setup do
      previous = Logger.level()
      Logger.configure(level: :debug)
      on_exit(fn -> Logger.configure(level: previous) end)
      :ok
    end

    test "positive control: a debug message is captured once the global level allows it" do
      log = capture_log(fn -> Logger.debug("control-message") end)
      assert log =~ "control-message"
    end

    test "with the repo default (log: false), no query is logged even at debug level" do
      user_id = Ecto.UUID.generate()

      log = capture_log(fn -> Repo.insert!(job_with_args(user_id)) end)

      refute log =~ user_id
    end

    test "one query with log: :debug writes its bound parameters, including job args" do
      user_id = Ecto.UUID.generate()

      log =
        capture_log(fn ->
          Repo.insert!(job_with_args(user_id), log: :debug)
        end)

      # Characterisation: bound job arguments appear in the debug query log. Production
      # keeps this silent only through its Logger level (config/prod.exs: level :info) and
      # because the Repo sets no log option of its own (defaults to :debug in ecto_sql).
      assert log =~ user_id
    end
  end
end
