defmodule PingitServerWeb.PlacesController do
  @moduledoc """
  `POST /api/v1/places/candidates` (API_SPEC.md section 7, M15A). Runs behind the bearer and
  `X-Device-Id` checks. It returns fixture candidate places for the requested areas and
  categories. It stores nothing and never receives or returns the user's own coordinates.
  """
  use PingitServerWeb, :controller

  alias PingitServer.Places

  action_fallback PingitServerWeb.FallbackController

  def candidates(conn, _params) do
    case Places.candidates(conn.body_params) do
      {:ok, result} -> render(conn, :candidates, result: result)
      {:error, reason} -> {:error, reason}
    end
  end
end
