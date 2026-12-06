defmodule PingitServerWeb.ReminderController do
  @moduledoc """
  MVP reminder endpoints. Every action runs behind bearer and `X-Device-Id` checks, and the
  context scopes every query to the authenticated user. Foreign, missing and deleted ids
  return one generic 404.
  """
  use PingitServerWeb, :controller

  alias PingitServer.Reminders

  action_fallback PingitServerWeb.FallbackController

  def index(conn, params) do
    case Reminders.list(conn.assigns.current_user, params["status"]) do
      {:ok, reminders} -> render(conn, :index, reminders: reminders)
      {:error, reason} -> {:error, reason}
    end
  end

  def create(conn, _params) do
    case Reminders.create(conn.assigns.current_user, conn.body_params) do
      {:ok, reminder} -> conn |> put_status(201) |> render(:show, reminder: reminder)
      {:error, reason} -> {:error, reason}
    end
  end

  def show(conn, %{"id" => id}) do
    case Reminders.get(conn.assigns.current_user, id) do
      nil -> {:error, :not_found}
      reminder -> render(conn, :show, reminder: reminder)
    end
  end

  def update(conn, %{"id" => id}) do
    case Reminders.update(conn.assigns.current_user, id, conn.body_params) do
      {:ok, reminder} -> render(conn, :show, reminder: reminder)
      {:error, reason} -> {:error, reason}
    end
  end

  def complete(conn, %{"id" => id}) do
    case Reminders.complete(conn.assigns.current_user, id) do
      {:ok, reminder} -> render(conn, :show, reminder: reminder)
      {:error, reason} -> {:error, reason}
    end
  end

  def snooze(conn, %{"id" => id}) do
    case Reminders.snooze(conn.assigns.current_user, id, conn.body_params) do
      {:ok, reminder} -> render(conn, :show, reminder: reminder)
      {:error, reason} -> {:error, reason}
    end
  end

  # The required lock_version is a query parameter (soft-delete contract, Module 2 section 4).
  def delete(conn, %{"id" => id}) do
    case Reminders.delete(conn.assigns.current_user, id, conn.query_params) do
      {:ok, _reminder} -> send_resp(conn, 204, "")
      {:error, reason} -> {:error, reason}
    end
  end
end
