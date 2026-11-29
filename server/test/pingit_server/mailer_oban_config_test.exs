defmodule PingitServer.MailerObanConfigTest do
  # Reads config/config.exs per environment as a file (the same pattern as
  # argon2_config_test.exs). config/runtime.exs is not read, so no secrets or runtime
  # environment variables are needed.
  use ExUnit.Case, async: true

  @config_path Path.expand("../../config/config.exs", __DIR__)
  @pruner_max_age 7 * 24 * 60 * 60

  defp app_config(env) do
    @config_path
    |> Config.Reader.read!(env: env, target: :host)
    |> Keyword.fetch!(:pingit_server)
  end

  defp mailer_adapter(env) do
    env |> app_config() |> Keyword.fetch!(PingitServer.Mailer) |> Keyword.fetch!(:adapter)
  end

  # The Oban options normalised the way Oban normalises them at startup (plugin modules
  # renamed, defaults filled in). Oban.Config.new/1 starts no process.
  defp normalized_oban(env) do
    env |> app_config() |> Keyword.fetch!(Oban) |> Oban.Config.new()
  end

  describe "mailer adapters per environment" do
    test "development uses the local mailbox adapter" do
      assert mailer_adapter(:dev) == Swoosh.Adapters.Local
    end

    test "test uses the test adapter" do
      assert mailer_adapter(:test) == Swoosh.Adapters.Test
    end

    test "production uses the fail-closed adapter, never the local adapter" do
      assert mailer_adapter(:prod) == PingitServer.Mailer.Unavailable
      refute mailer_adapter(:prod) == Swoosh.Adapters.Local
    end

    test "production disables Swoosh local storage" do
      prod_swoosh = Config.Reader.read!(@config_path, env: :prod, target: :host)
      assert Keyword.fetch!(prod_swoosh, :swoosh) |> Keyword.fetch!(:local) == false
    end

    test "config/config.exs sets no mailer adapter, so no environment inherits Local" do
      source = File.read!(@config_path)
      refute source =~ ~r/config :pingit_server, PingitServer\.Mailer/
      refute source =~ "adapter: Swoosh.Adapters.Local"
    end
  end

  describe "Oban configuration (normalised as Oban normalises it at startup)" do
    test "every environment uses the application repo; dev and prod run the password_reset queue" do
      for env <- [:dev, :test, :prod] do
        assert normalized_oban(env).repo == PingitServer.Repo
      end

      for env <- [:dev, :prod] do
        assert Keyword.has_key?(normalized_oban(env).queues, :password_reset)
      end
    end

    test "development and production run Oban.Pruner (7 days) and Oban.Lifeline (10 minutes)" do
      for env <- [:dev, :prod] do
        # Normalisation may reorder plugins, so compare them order-independently.
        assert Enum.sort(normalized_oban(env).plugins) ==
                 Enum.sort([
                   {Oban.Pruner, [max_age: @pruner_max_age]},
                   {Oban.Lifeline, [rescue_after: {10, :minutes}]}
                 ])
      end
    end

    test "the configuration file names the non-deprecated Oban.Pruner module only" do
      source = File.read!(@config_path)
      assert source =~ "{Oban.Pruner, max_age: 7 * 24 * 60 * 60}"
      refute source =~ "Oban.Plugins.Pruner"
    end

    test "test uses manual mode, which normalises to no plugins and no queues" do
      conf = normalized_oban(:test)
      assert conf.testing == :manual
      assert conf.plugins == []
      assert conf.queues == []
    end

    test "development and production are not in manual testing mode" do
      for env <- [:dev, :prod] do
        assert normalized_oban(env).testing == :disabled
      end
    end
  end
end
