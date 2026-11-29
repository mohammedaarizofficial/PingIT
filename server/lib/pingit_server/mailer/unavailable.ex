defmodule PingitServer.Mailer.Unavailable do
  @moduledoc """
  Fail-closed mail adapter for environments with no approved email provider
  (M1-F decision D3).

  It never delivers, never stores messages and never falls back to a local adapter.
  Every delivery returns `{:error, :provider_not_configured}`. The error carries no
  recipient, subject or body. Production uses this adapter (config/prod.exs).
  """
  use Swoosh.Adapter

  @impl true
  def deliver(_email, _config), do: {:error, :provider_not_configured}

  @impl true
  def deliver_many(_emails, _config), do: {:error, :provider_not_configured}
end
