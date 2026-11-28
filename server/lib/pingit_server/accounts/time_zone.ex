defmodule PingitServer.Accounts.TimeZone do
  @moduledoc """
  IANA time zone validation (module-1-authentication.md section 5.1: invalid timezone is a 422).

  Uses the time zone database configured for Elixir (`Calendar.get_time_zone_database/0`).
  The `tzdata` database is configured in `config/config.exs`, so all IANA zones are accepted.
  Without a configured database only `Etc/UTC` would be accepted.
  """

  @doc "True when `zone` is a zone name the configured time zone database recognises."
  @spec valid?(term()) :: boolean()
  def valid?(zone) when is_binary(zone) and byte_size(zone) > 0 do
    not String.contains?(zone, <<0>>) and match?({:ok, _}, DateTime.now(zone))
  end

  def valid?(_), do: false
end
