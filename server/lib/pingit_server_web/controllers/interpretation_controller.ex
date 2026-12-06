defmodule PingitServerWeb.InterpretationController do
  @moduledoc """
  `POST /api/v1/reminders/interpret`. Interprets a reminder request and returns the validated
  result. It never creates a reminder. Runs behind bearer and `X-Device-Id` checks, and interprets
  for the authenticated user only.
  """
  use PingitServerWeb, :controller

  alias PingitServer.Interpretation

  action_fallback PingitServerWeb.FallbackController

  def create(conn, _params) do
    case Interpretation.interpret(conn.assigns.current_user, conn.body_params) do
      {:ok, result} -> render(conn, :show, interpretation: result)
      {:error, reason} -> {:error, reason}
    end
  end
end
