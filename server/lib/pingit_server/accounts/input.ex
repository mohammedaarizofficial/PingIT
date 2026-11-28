defmodule PingitServer.Accounts.Input do
  @moduledoc """
  Shared input checks for untrusted text.

  PostgreSQL text cannot contain NUL bytes, so untrusted text containing NUL would
  raise inside the database driver. Control characters are rejected in every
  client-supplied text field, which gives a controlled validation error instead.
  """

  @control ~r/[\x00-\x1F\x7F]/

  @doc "True when the string contains no ASCII control characters, including NUL."
  @spec control_free?(term()) :: boolean()
  def control_free?(value) when is_binary(value), do: not Regex.match?(@control, value)
  def control_free?(_), do: false
end
