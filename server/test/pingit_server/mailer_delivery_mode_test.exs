defmodule PingitServer.MailerDeliveryModeTest do
  # M1-F S3: delivery mode, configured?/0 and boot validation. Changes application
  # configuration, so it is not async. Every change is restored on exit.
  use ExUnit.Case, async: false

  alias PingitServer.Mailer
  alias PingitServer.Test.MailAdapters.FakeProvider

  @secret "SENTINEL-API-KEY-VALUE"

  setup do
    previous_mailer = Application.get_env(:pingit_server, Mailer)
    previous_sender = Application.get_env(:pingit_server, :mail_from)

    on_exit(fn ->
      Application.put_env(:pingit_server, Mailer, previous_mailer)
      Application.put_env(:pingit_server, :mail_from, previous_sender)
    end)

    :ok
  end

  defp select(adapter, extra \\ []) do
    Application.put_env(:pingit_server, Mailer, [adapter: adapter] ++ extra)
  end

  test "the Local adapter (development) is available" do
    select(Swoosh.Adapters.Local)
    assert Mailer.delivery_mode() == :local
    assert Mailer.configured?()
  end

  test "the Test adapter is available to tests only" do
    select(Swoosh.Adapters.Test)
    assert Mailer.delivery_mode() == :test
    assert Mailer.configured?()
  end

  test "the Unavailable adapter (production without a provider) is not configured" do
    select(PingitServer.Mailer.Unavailable)
    assert Mailer.delivery_mode() == :unavailable
    refute Mailer.configured?()
  end

  test "no adapter at all is not configured" do
    Application.delete_env(:pingit_server, Mailer)
    assert Mailer.delivery_mode() == :unavailable
    refute Mailer.configured?()
  end

  test "a provider with valid configuration and a sender is configured" do
    Application.put_env(:pingit_server, :mail_from, {"PingIT", "reset@example.test"})
    select(FakeProvider, api_key: "configured-value")

    assert Mailer.delivery_mode() == :provider
    assert Mailer.configured?()
  end

  test "a provider missing its credentials is not configured" do
    Application.put_env(:pingit_server, :mail_from, {"PingIT", "reset@example.test"})
    select(FakeProvider)

    assert Mailer.delivery_mode() == :unavailable
    refute Mailer.configured?()
  end

  test "a provider with valid credentials but no sender is not configured" do
    Application.put_env(:pingit_server, :mail_from, nil)
    select(FakeProvider, api_key: "configured-value")

    assert Mailer.delivery_mode() == :unavailable
    refute Mailer.configured?()
  end

  test "a blank sender address is treated as missing" do
    Application.put_env(:pingit_server, :mail_from, {"PingIT", ""})
    select(FakeProvider, api_key: "configured-value")

    assert Mailer.delivery_mode() == :unavailable
  end

  test "boot validation passes when no provider is selected (the application may boot without one)" do
    select(PingitServer.Mailer.Unavailable)
    assert :ok = Mailer.assert_boot_config!()

    select(Swoosh.Adapters.Test)
    assert :ok = Mailer.assert_boot_config!()
  end

  test "boot validation fails when a provider is selected but misconfigured" do
    Application.put_env(:pingit_server, :mail_from, {"PingIT", "reset@example.test"})
    select(FakeProvider)

    error = assert_raise RuntimeError, fn -> Mailer.assert_boot_config!() end
    assert error.message =~ "is selected but its configuration"
  end

  test "boot validation error never contains configuration values" do
    Application.put_env(:pingit_server, :mail_from, nil)
    select(FakeProvider, api_key: @secret)

    assert_raise RuntimeError, fn ->
      Mailer.assert_boot_config!()
    end

    error = assert_raise RuntimeError, fn -> Mailer.assert_boot_config!() end
    refute error.message =~ @secret
  end

  test "scenario A: no production provider, the application start path passes validation and the mailer is unavailable" do
    select(PingitServer.Mailer.Unavailable)
    Application.put_env(:pingit_server, :mail_from, "sender-secret@example.test")

    assert Mailer.delivery_mode() == :unavailable
    refute Mailer.configured?()

    # The supervisor name is already registered in this test run, so start/2 returns
    # {:error, {:already_started, pid}} after passing validation. No second tree is started,
    # and nothing is raised.
    assert {:error, {:already_started, _pid}} = PingitServer.Application.start(:normal, [])
  end

  test "scenario B: a misconfigured provider fails startup before the supervision tree starts, with no values in the message" do
    supervisor_before = Process.whereis(PingitServer.Supervisor)
    # The provider lacks its required api_key, so its configuration is invalid. The sender is
    # set, so the message is checked for leaked sender values as well.
    Application.put_env(:pingit_server, :mail_from, "sender-secret@example.test")
    select(FakeProvider)

    error =
      assert_raise RuntimeError, fn ->
        PingitServer.Application.start(:normal, [])
      end

    refute error.message =~ @secret
    refute error.message =~ "sender-secret@example.test"
    assert error.message =~ "is selected but its configuration"

    # Validation ran before any supervisor was created: the running supervisor is unchanged.
    assert Process.whereis(PingitServer.Supervisor) == supervisor_before
  end
end
