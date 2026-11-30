defmodule PingitServerWeb.MeController do
  use PingitServerWeb, :controller

  alias PingitServer.Accounts

  action_fallback PingitServerWeb.FallbackController

  def show(conn, _params) do
    render(conn, :show, user: conn.assigns.current_user)
  end

  @doc """
  PATCH /api/v1/me (M1-F S5). Updates the caller's profile fields. Empty params return the
  current user unchanged. Validation failures go through the fallback controller.
  """
  def update(conn, params) do
    case Accounts.update_profile(conn.assigns.current_user, params) do
      {:ok, user} -> render(conn, :show, user: user)
      {:error, %Ecto.Changeset{} = changeset} -> {:error, changeset}
    end
  end
end
