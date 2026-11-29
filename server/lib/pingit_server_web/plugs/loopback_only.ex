defmodule PingitServerWeb.Plugs.LoopbackOnly do
  @moduledoc """
  Development-route guard (M1-C6 LD1). Allows a request only when the socket peer address
  (`conn.remote_ip`) is a loopback address: 127.0.0.0/8, `::1`, or the IPv4-mapped form
  of 127.0.0.0/8 (`::ffff:127.x.x.x`).

  Every other request halts with 404 and the generic `not_found` error envelope, so the
  route's existence is not disclosed to other machines. The decision uses
  `conn.remote_ip` only. `X-Forwarded-For`, `Forwarded` and every other header are
  ignored on purpose: they are client controlled.

  Applied to `/dev/dashboard`, `/dev/mailbox`, `/api/docs` and `/api/openapi`, which exist
  only when `:dev_routes` was enabled at compile time (config/dev.exs). The API routes are
  not behind this plug and stay reachable from the LAN when `PHX_BIND_IP=0.0.0.0` is set.
  """
  import Plug.Conn

  alias PingitServerWeb.ErrorJSON

  def init(opts), do: opts

  @spec call(Plug.Conn.t(), term()) :: Plug.Conn.t()
  def call(%Plug.Conn{remote_ip: remote_ip} = conn, _opts) do
    if loopback?(remote_ip) do
      conn
    else
      conn
      |> put_status(404)
      |> Phoenix.Controller.json(ErrorJSON.render("404.json", %{}))
      |> halt()
    end
  end

  @doc false
  @spec loopback?(term()) :: boolean()
  def loopback?({127, _, _, _}), do: true
  def loopback?({0, 0, 0, 0, 0, 0, 0, 1}), do: true

  def loopback?({0, 0, 0, 0, 0, 0xFFFF, high, _low}) when high in 0x7F00..0x7FFF, do: true

  def loopback?(_), do: false
end
