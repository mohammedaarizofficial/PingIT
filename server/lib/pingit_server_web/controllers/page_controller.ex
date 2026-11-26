defmodule PingitServerWeb.PageController do
  use PingitServerWeb, :controller

  def home(conn, _params) do
    render(conn, :home)
  end
end
