defmodule PingitServerWeb.Plugs.Authenticate do
  @moduledoc """
  Bearer-token authentication (module-1-authentication.md sections 5 and 7).

  Requires exactly one `Authorization: Bearer <token>` header (the scheme is
  case-insensitive per RFC 7235; exactly one space separates it from a non-empty
  token) and verifies the token with
  `PingitServer.Accounts.verify_session/1`. On success assigns `:current_user`,
  `:current_token` (the `UserToken`) and `:bearer_token` (the presented value, used
  only so logout can revoke it). Every failure halts with the same generic 401
  envelope.
  """
  import Plug.Conn

  alias PingitServer.Accounts
  alias PingitServerWeb.ErrorJSON

  def init(opts), do: opts

  @spec call(Plug.Conn.t(), term()) :: Plug.Conn.t()
  def call(conn, _opts) do
    with [header] <- get_req_header(conn, "authorization"),
         {:ok, token} <- parse_bearer(header),
         {:ok, %{user: user, token: session}} <- Accounts.verify_session(token) do
      conn
      |> assign(:current_user, user)
      |> assign(:current_token, session)
      |> assign(:bearer_token, token)
    else
      _ -> unauthorized(conn)
    end
  end

  defp parse_bearer(<<scheme::binary-size(6), " ", token::binary>>) when token != "" do
    if String.downcase(scheme) == "bearer", do: {:ok, token}, else: :error
  end

  defp parse_bearer(_), do: :error

  @doc false
  def unauthorized(conn) do
    conn
    |> put_status(401)
    |> Phoenix.Controller.json(ErrorJSON.render("401.json", %{}))
    |> halt()
  end
end
