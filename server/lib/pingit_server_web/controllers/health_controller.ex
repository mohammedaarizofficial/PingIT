defmodule PingitServerWeb.HealthController do
  @moduledoc """
  Liveness endpoint. Does not touch the database or expose any internals.
  """
  use PingitServerWeb, :controller

  def show(conn, _params) do
    render(conn, :show)
  end
end
