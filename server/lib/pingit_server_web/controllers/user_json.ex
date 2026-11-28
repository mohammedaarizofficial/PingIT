defmodule PingitServerWeb.UserJSON do
  @moduledoc false

  @doc "The public user representation: exactly these six fields."
  def data(user) do
    %{
      id: user.id,
      email: user.email,
      display_name: user.display_name,
      timezone: user.timezone,
      locale: user.locale,
      reminder_device_id: user.reminder_device_id
    }
  end
end
