defmodule PingitServerWeb.MeController do
  use PingitServerWeb, :controller

  def show(conn, _params) do
    render(conn, :show, user: conn.assigns.current_user)
  end
end
