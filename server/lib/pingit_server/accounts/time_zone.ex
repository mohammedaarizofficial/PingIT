defmodule PingitServer.Accounts.TimeZone do
  @moduledoc """
  IANA time zone validation (module-1-authentication.md section 5.1: invalid timezone is a 422).

  Uses the time zone database configured for Elixir (`Calendar.get_time_zone_database/0`).
  With no IANA database configured, only `Etc/UTC` is accepted and other zones are rejected.
  Configuring a full database (for example the proposed `tzdata` dependency, pending
  owner approval) makes this check cover all IANA zones without code changes.
  """

  @doc "True when `zone` is a zone name the configured time zone database recognises."
  @spec valid?(term()) :: boolean()
  def valid?(zone) when is_binary(zone) and byte_size(zone) > 0 do
    not String.contains?(zone, <<0>>) and match?({:ok, _}, DateTime.now(zone))
  end

  def valid?(_), do: false
end
