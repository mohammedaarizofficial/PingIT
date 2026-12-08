defmodule PingitServerWeb.SyncController do
  @moduledoc """
  `GET /api/v1/sync` (API_SPEC.md section 6, Module 2 focused MVP). Runs behind the bearer and
  `X-Device-Id` checks. The context scopes the query to the authenticated user.
  """
  use PingitServerWeb, :controller

  alias PingitServer.Reminders

  action_fallback PingitServerWeb.FallbackController

  def index(conn, params) do
    case Reminders.sync(conn.assigns.current_user, params) do
      {:ok, page} -> render(conn, :index, page: page)
      {:error, reason} -> {:error, reason}
    end
  end
end
