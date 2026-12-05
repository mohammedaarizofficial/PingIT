defmodule PingitServerWeb.DeviceController do
  @moduledoc """
  Device management for the caller's own devices (M1-F S7, API_SPEC.md section 3).

  Every action runs behind the bearer-token and `X-Device-Id` checks. Ownership is always
  taken from the authenticated user, never from the request. Foreign, missing, revoked and
  malformed ids all return the same generic `404`.
  """
  use PingitServerWeb, :controller

  alias PingitServer.Devices

  action_fallback PingitServerWeb.FallbackController

  def index(conn, _params) do
    render(conn, :index, devices: Devices.list_active(conn.assigns.current_user))
  end

  def show(conn, %{"id" => id}) do
    case Devices.get_active(conn.assigns.current_user, id) do
      nil -> {:error, :not_found}
      device -> render(conn, :show, device: device)
    end
  end

  # Full replacement of the editable metadata. `body_params` excludes the path `id`, so an
  # `id` key in the body is an unknown field and is refused.
  def update(conn, %{"id" => id}) do
    case Devices.update_metadata(conn.assigns.current_user, id, conn.body_params) do
      {:ok, device} -> render(conn, :show, device: device)
      {:error, reason} -> {:error, reason}
    end
  end

  def delete(conn, %{"id" => id}) do
    case Devices.revoke_device(conn.assigns.current_user, id) do
      {:ok, :revoked} -> send_resp(conn, 204, "")
      {:error, reason} -> {:error, reason}
    end
  end
end
