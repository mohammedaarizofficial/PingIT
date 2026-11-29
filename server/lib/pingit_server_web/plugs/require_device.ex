defmodule PingitServerWeb.Plugs.RequireDevice do
  @moduledoc """
  Consistency check between `X-Device-Id` and the session's device
  (module-1-authentication.md section 7.1). Logical association only, not
  cryptographic device binding.

  Must run after `PingitServerWeb.Plugs.Authenticate`. The header must be present
  exactly once, be a UUID (case-insensitive) and equal the token's `device_id`.
  Anything else halts with the generic 401 envelope.
  """
  import Plug.Conn

  alias PingitServerWeb.Plugs.Authenticate

  def init(opts), do: opts

  @spec call(Plug.Conn.t(), term()) :: Plug.Conn.t()
  def call(%Plug.Conn{assigns: %{current_token: %{device_id: device_id}}} = conn, _opts)
      when is_binary(device_id) do
    with [header] <- get_req_header(conn, "x-device-id"),
         36 <- byte_size(header),
         {:ok, uuid} <- Ecto.UUID.cast(header),
         true <- uuid == String.downcase(device_id) do
      conn
    else
      _ -> Authenticate.unauthorized(conn)
    end
  end

  def call(conn, _opts), do: Authenticate.unauthorized(conn)
end
