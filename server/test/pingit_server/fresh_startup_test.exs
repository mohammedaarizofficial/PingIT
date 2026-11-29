defmodule PingitServer.FreshStartupTest do
  # M1-F S3 final check 1: the real production startup path with no provider configured.
  #
  # The running application is stopped so that PingitServer.Application.start/2 creates a
  # fresh supervision tree. Afterwards that tree is stopped and the application restarted for
  # any later test. Excluded from the default run; execute alone with:
  #
  #   mix test --only fresh_startup --warnings-as-errors
  use ExUnit.Case, async: false

  @moduletag :fresh_startup

  import ExUnit.CaptureLog

  @secret "SENTINEL-CREDENTIAL-FRESH"
  @sender "sender-secret-fresh@example.test"

  setup do
    previous_mailer = Application.get_env(:pingit_server, PingitServer.Mailer)
    previous_sender = Application.get_env(:pingit_server, :mail_from)
    previous_repo = Application.get_env(:pingit_server, PingitServer.Repo)

    # The stopped application's pool may still be closing, so a full-size fresh pool can exceed
    # PostgreSQL's max_connections (100). This test only needs a small pool; the change is
    # merged into the repo configuration and restored afterwards.
    Application.put_env(
      :pingit_server,
      PingitServer.Repo,
      Keyword.put(previous_repo, :pool_size, 2)
    )

    :ok = Application.stop(:pingit_server)

    on_exit(fn ->
      # Stop any supervisor this test started, then restore the normal application.
      case Process.whereis(PingitServer.Supervisor) do
        nil -> :ok
        pid -> Supervisor.stop(pid)
      end

      Application.put_env(:pingit_server, PingitServer.Repo, previous_repo)
      Application.put_env(:pingit_server, PingitServer.Mailer, previous_mailer)
      Application.put_env(:pingit_server, :mail_from, previous_sender)
      {:ok, _} = Application.ensure_all_started(:pingit_server)
      Ecto.Adapters.SQL.Sandbox.mode(PingitServer.Repo, :manual)
    end)

    :ok
  end

  test "a fresh start with no provider boots, the mailer reports unavailable, and no values are logged" do
    # The production mailer selection, with a credential and a sender present in the environment
    # so that the log check is meaningful.
    Application.put_env(:pingit_server, PingitServer.Mailer,
      adapter: PingitServer.Mailer.Unavailable,
      api_key: @secret
    )

    Application.put_env(:pingit_server, :mail_from, @sender)

    assert Process.whereis(PingitServer.Supervisor) == nil

    log =
      capture_log(fn ->
        assert {:ok, supervisor} = PingitServer.Application.start(:normal, [])
        send(self(), {:started, supervisor})
      end)

    assert_received {:started, supervisor}

    # A fresh supervision tree is running, and its children are alive.
    assert Process.whereis(PingitServer.Supervisor) == supervisor
    assert is_pid(Oban.whereis(Oban))
    assert is_pid(Process.whereis(PingitServer.Repo))

    # The mailer reports unavailable, and delivery is not configured.
    assert PingitServer.Mailer.delivery_mode() == :unavailable
    refute PingitServer.Mailer.configured?()

    # No credential or sender value appears in the startup log.
    refute log =~ @secret
    refute log =~ @sender

    Supervisor.stop(supervisor)
  end
end
