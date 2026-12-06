defmodule PingitServerWeb.MeController do
  use PingitServerWeb, :controller

  alias PingitServer.Accounts
  alias PingitServer.Devices

  action_fallback PingitServerWeb.FallbackController

  def show(conn, _params) do
    render(conn, :show, user: Accounts.with_reminder_device(conn.assigns.current_user))
  end

  @doc """
  PATCH /api/v1/me (M1-F S5). Updates the caller's profile fields. Empty params return the
  current user unchanged. Validation failures go through the fallback controller.
  """
  def update(conn, params) do
    case Accounts.update_profile(conn.assigns.current_user, params) do
      {:ok, user} -> render(conn, :show, user: Accounts.with_reminder_device(user))
      {:error, %Ecto.Changeset{} = changeset} -> {:error, changeset}
    end
  end

  @doc """
  PUT /api/v1/me/reminder-device (M1-F S7). Designates one of the caller's active devices as
  the reminder device. Foreign, missing and revoked devices return the same `404`.
  """
  def reminder_device(conn, params) do
    case Devices.designate_reminder_device(conn.assigns.current_user, params) do
      {:ok, user} -> render(conn, :show, user: Accounts.with_reminder_device(user))
      {:error, reason} -> {:error, reason}
    end
  end
end
