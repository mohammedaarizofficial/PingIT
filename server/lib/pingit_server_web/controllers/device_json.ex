defmodule PingitServerWeb.DeviceJSON do
  @moduledoc """
  Public device representation (API_SPEC.md section 3). Never includes `user_id`,
  `push_token`, `capabilities`, `revoked_at` or other internal fields.
  """

  def index(%{devices: devices}), do: %{devices: Enum.map(devices, &data/1)}

  def show(%{device: device}), do: %{device: data(device)}

  def data(device) do
    %{
      id: device.id,
      platform: device.platform,
      app_version: device.app_version,
      os_version: device.os_version,
      model: device.model,
      last_seen_at: device.last_seen_at
    }
  end
end
