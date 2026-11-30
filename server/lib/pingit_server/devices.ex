defmodule PingitServer.Devices do
  @moduledoc """
  Devices context (module-1-authentication.md sections 5.2, 7.1, 10 and 15).

  A device id can be claimed by an unclaimed device, or by the user who already owns
  an active device with that id. Two cases are refused with the same generic
  `:device_unavailable` result: a device owned by another user, and any revoked
  device (including one the caller owns). Revoked devices are never reactivated here.

  Re-login by the owner of an active device refreshes its `app_version`, `os_version`,
  `model` and `last_seen_at` from the submitted details. Platform and ownership never
  change. Ownership is set from the authenticated user, never from params.
  """
  import Ecto.Changeset, only: [get_field: 2, put_change: 3]

  alias PingitServer.Accounts.User
  alias PingitServer.Devices.Device
  alias PingitServer.Repo

  @doc """
  Claims the device described by `attrs` for `user`.

  Returns `{:ok, device}` when the device is new (now owned by `user`), or when it is an
  active device already owned by `user` (metadata refreshed). Returns
  `{:error, :device_unavailable}` for a device owned by another user or any revoked
  device. Returns `{:error, changeset}` for invalid attributes.

  The insert uses `ON CONFLICT DO NOTHING` without a conflict target, so a unique conflict on
  any index (the primary key, the `(user_id, id)` ownership index, or the push-token index)
  is ignored rather than raised. The row is then read back to decide: if no row exists, the
  insert was ignored and the claim is refused with `{:error, :device_unavailable}`.
  """
  @spec claim_for_user(User.t(), map()) ::
          {:ok, Device.t()} | {:error, :device_unavailable} | {:error, Ecto.Changeset.t()}
  def claim_for_user(%User{id: user_id}, attrs) when is_map(attrs) do
    now = utc_now()

    changeset =
      %Device{}
      |> Device.claim_changeset(attrs)
      |> put_change(:user_id, user_id)
      |> put_change(:last_seen_at, now)

    if changeset.valid? do
      device_id = get_field(changeset, :id)

      case Repo.insert(changeset, on_conflict: :nothing) do
        {:ok, _} -> finish_claim(device_id, user_id, changeset, now)
        {:error, failed} -> {:error, failed}
      end
    else
      {:error, changeset}
    end
  end

  def claim_for_user(_user, _attrs), do: {:error, :device_unavailable}

  defp finish_claim(device_id, user_id, changeset, now) do
    case Repo.get(Device, device_id) do
      %Device{user_id: ^user_id, revoked_at: nil} = device ->
        refresh_for_platform(device, get_field(changeset, :platform), changeset, now)

      _ ->
        {:error, :device_unavailable}
    end
  end

  # A device's platform is fixed once claimed. A login that names a different platform
  # for an existing device is refused with the generic result and changes nothing.
  defp refresh_for_platform(%Device{platform: platform} = device, platform, changeset, now) do
    refresh(device, changeset, now)
  end

  defp refresh_for_platform(_device, _submitted_platform, _changeset, _now) do
    {:error, :device_unavailable}
  end

  defp refresh(device, changeset, now) do
    attrs = %{
      app_version: get_field(changeset, :app_version),
      os_version: get_field(changeset, :os_version),
      model: get_field(changeset, :model)
    }

    device
    |> Device.refresh_changeset(attrs)
    |> put_change(:last_seen_at, now)
    |> Repo.update()
  end

  defp utc_now, do: DateTime.utc_now() |> DateTime.truncate(:microsecond)
end
