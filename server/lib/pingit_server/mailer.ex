defmodule PingitServer.Mailer do
  @moduledoc """
  Application mailer (Swoosh).

  `delivery_mode/0` reports whether delivery is operational, from runtime configuration.
  Presence of an adapter module is not treated as proof of delivery. A provider adapter
  is `:provider` only when its own configuration validates and a sender is set. Configuration
  values are never included in log output or error messages.
  """
  use Swoosh.Mailer, otp_app: :pingit_server

  alias PingitServer.Mailer.Unavailable

  @type mode :: :local | :test | :provider | :unavailable

  @doc "The delivery mode of the configured adapter. Reads runtime configuration."
  @spec delivery_mode() :: mode()
  def delivery_mode do
    config = mailer_config()

    case Keyword.get(config, :adapter) do
      Swoosh.Adapters.Local -> :local
      Swoosh.Adapters.Test -> :test
      Unavailable -> :unavailable
      nil -> :unavailable
      adapter -> if provider_valid?(adapter, config), do: :provider, else: :unavailable
    end
  end

  @doc "True when reset-email delivery can be attempted (S4 uses this to return 503 otherwise)."
  @spec configured?() :: boolean()
  def configured?, do: delivery_mode() != :unavailable

  @doc "The configured sender for reset emails, or nil when not set."
  @spec sender() :: {String.t(), String.t()} | String.t() | nil
  def sender, do: Application.get_env(:pingit_server, :mail_from)

  @doc """
  Boot-time check, called from `PingitServer.Application.start/2`. Raises only when a provider
  adapter is selected but its configuration or sender is invalid, so a misconfigured
  deployment fails at startup. An absent provider (Unavailable or no adapter) is allowed.
  """
  @spec assert_boot_config!() :: :ok
  def assert_boot_config! do
    config = mailer_config()
    adapter = Keyword.get(config, :adapter)

    if provider?(adapter) and not provider_valid?(adapter, config) do
      raise "mailer adapter #{inspect(adapter)} is selected but its configuration or the " <>
              ":mail_from sender is missing or invalid"
    end

    :ok
  end

  @doc """
  True when the selected adapter's own configuration check passes. Reports only pass or fail,
  never the configuration values. A missing adapter is not valid. Used by the worker to tell a
  genuine adapter-configuration error from an unrelated exception.
  """
  @spec adapter_config_valid?() :: boolean()
  def adapter_config_valid? do
    config = mailer_config()

    case Keyword.get(config, :adapter) do
      nil ->
        false

      adapter ->
        try do
          adapter.validate_config(config)
          true
        rescue
          ArgumentError -> false
          UndefinedFunctionError -> false
        end
    end
  end

  defp mailer_config, do: Application.get_env(:pingit_server, __MODULE__, [])

  defp provider?(adapter),
    do: adapter not in [nil, Swoosh.Adapters.Local, Swoosh.Adapters.Test, Unavailable]

  defp provider_valid?(adapter, config) do
    adapter.validate_config(config)
    valid_sender?(sender())
  rescue
    ArgumentError -> false
    UndefinedFunctionError -> false
  end

  defp valid_sender?({_name, address}) when is_binary(address) and address != "", do: true
  defp valid_sender?(address) when is_binary(address) and address != "", do: true
  defp valid_sender?(_other), do: false
end
