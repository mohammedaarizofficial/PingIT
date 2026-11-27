defmodule PingitServer.Argon2ConfigTest do
  # Reads config/config.exs as a file, so no production secrets or runtime
  # environment variables are needed. Only the values that the config file
  # sets are checked; config/runtime.exs is not read here.
  use ExUnit.Case, async: true

  @config_path Path.expand("../../config/config.exs", __DIR__)
  @production_argon2 [argon2_type: 2, t_cost: 2, m_cost: 15, parallelism: 1]

  defp argon2_config(env) do
    @config_path
    |> Config.Reader.read!(env: env, target: :host)
    |> Keyword.fetch!(:argon2_elixir)
    |> Enum.sort()
  end

  test "production Argon2id parameters are set in config/config.exs" do
    assert argon2_config(:prod) == Enum.sort(@production_argon2)
  end

  test "development uses the same Argon2id parameters as production" do
    assert argon2_config(:dev) == Enum.sort(@production_argon2)
  end

  test "production parameters are stronger than the test parameters" do
    prod = Map.new(@production_argon2)
    test_values = Map.new(argon2_config(:test))

    assert prod.m_cost > test_values.m_cost
    assert prod.t_cost > test_values.t_cost
  end
end
