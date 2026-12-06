defmodule PingitServerWeb.UserJSON do
  @moduledoc false

  @doc """
  The public user representation: exactly these six fields. `reminder_device_id` is derived from
  the reminder ownership (M7b: `users.reminder_ownership_id` -> `device_ownerships.device_id`), so
  the caller must preload `:reminder_device` (see `PingitServer.Accounts.with_reminder_device/1`).
  A missing preload raises, rather than returning null.
  """
  def data(user) do
    %{
      id: user.id,
      email: user.email,
      display_name: user.display_name,
      timezone: user.timezone,
      locale: user.locale,
      reminder_device_id: reminder_device_id(user)
    }
  end

  defp reminder_device_id(%{reminder_device: nil}), do: nil
  defp reminder_device_id(%{reminder_device: %{id: id}}), do: id

  defp reminder_device_id(%{reminder_device: %Ecto.Association.NotLoaded{}}) do
    raise ArgumentError, "reminder_device must be preloaded before a user is rendered"
  end
end
