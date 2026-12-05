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
  import Ecto.Query, only: [from: 2]

  alias PingitServer.Accounts.{User, UserToken}
  alias PingitServer.Devices.Device
  alias PingitServer.Repo

  # Metadata a device owner may replace (M1-F S7). Every other key is refused.
  @editable_metadata ~w(app_version os_version model)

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

  @doc """
  Active devices owned by `user` (M1-F S7), newest first, with the device id as a
  deterministic tie-breaker. Revoked devices and other users' devices are never included.
  """
  @spec list_active(User.t()) :: [Device.t()]
  def list_active(%User{id: user_id}) do
    Repo.all(
      from d in Device,
        where: d.user_id == ^user_id and is_nil(d.revoked_at),
        order_by: [desc: d.inserted_at, desc: d.id]
    )
  end

  @doc """
  One active device owned by `user` (M1-F S7). A foreign, missing, revoked or malformed id
  returns `nil`, so the caller cannot tell these cases apart.
  """
  @spec get_active(User.t(), term()) :: Device.t() | nil
  def get_active(%User{id: user_id}, id) do
    case Ecto.UUID.cast(id) do
      {:ok, device_id} ->
        Repo.one(
          from d in Device,
            where: d.id == ^device_id and d.user_id == ^user_id and is_nil(d.revoked_at)
        )

      :error ->
        nil
    end
  end

  @doc """
  Full replacement of an active device's `app_version`, `os_version` and `model` (M1-F S7).
  All three are required. Any other key is refused with a `fields` error, and nothing changes.
  Platform, ownership, `last_seen_at` and revocation are never changed here.

  Returns `{:error, :not_found}` for a foreign, missing, revoked or malformed id.
  """
  @spec update_metadata(User.t(), term(), map()) ::
          {:ok, Device.t()} | {:error, :not_found} | {:error, Ecto.Changeset.t()}
  def update_metadata(%User{id: user_id}, id, params) when is_map(params) do
    case Ecto.UUID.cast(id) do
      {:ok, device_id} ->
        Repo.transaction(fn -> update_locked(user_id, device_id, params) end)

      :error ->
        {:error, :not_found}
    end
  end

  # Runs inside the transaction opened by update_metadata/3: lock the device row, then update it.
  defp update_locked(user_id, device_id, params) do
    case lock_device(device_id, user_id) do
      nil ->
        Repo.rollback(:not_found)

      device ->
        device
        |> metadata_changeset(params)
        |> Repo.update()
        |> unwrap_or_rollback()
    end
  end

  defp metadata_changeset(device, params) do
    changeset =
      device
      |> Device.refresh_changeset(params)
      |> require_present_metadata(params)

    unknown = params |> Map.keys() |> Enum.map(&to_string/1) |> Kernel.--(@editable_metadata)

    if unknown == [] do
      changeset
    else
      Ecto.Changeset.add_error(changeset, :fields, "contains fields that are not allowed")
    end
  end

  # Full replacement: each editable field must be present in the request. The changeset starts
  # from the stored values, so validate_required alone would accept an omitted key. An explicit
  # null or empty value is already rejected by validate_required, because cast turns it into nil.
  defp require_present_metadata(changeset, params) do
    Enum.reduce(@editable_metadata, changeset, fn key, acc ->
      if Map.has_key?(params, key) do
        acc
      else
        Ecto.Changeset.add_error(acc, String.to_existing_atom(key), "can't be blank")
      end
    end)
  end

  @doc """
  Revokes an active device owned by `user` (M1-F S7), in one transaction.

  Lock order is user row, then device row, then the user's token rows. This matches
  `Accounts.issue_session/2` and the password-reset paths, so the three cannot deadlock.
  The device is soft-revoked (`revoked_at`). Its active session tokens are revoked, and the
  user's reminder designation is cleared if it points at this device.

  Returns `{:error, :not_found}` for a foreign, missing, already revoked or malformed id.
  """
  @spec revoke_device(User.t(), term()) :: {:ok, :revoked} | {:error, :not_found}
  def revoke_device(%User{id: user_id}, id) do
    case Ecto.UUID.cast(id) do
      {:ok, device_id} ->
        Repo.transaction(fn -> revoke_locked(user_id, device_id) end)

      :error ->
        {:error, :not_found}
    end
  end

  defp revoke_locked(user_id, device_id) do
    lock_user(user_id)

    case lock_device(device_id, user_id) do
      nil ->
        Repo.rollback(:not_found)

      _device ->
        now = utc_now()

        Repo.update_all(from(d in Device, where: d.id == ^device_id), set: [revoked_at: now])

        Repo.update_all(
          from(t in UserToken,
            where:
              t.device_id == ^device_id and t.user_id == ^user_id and t.context == "session" and
                is_nil(t.revoked_at)
          ),
          set: [revoked_at: now]
        )

        Repo.update_all(
          from(u in User,
            where: u.id == ^user_id and u.reminder_device_id == ^device_id
          ),
          set: [reminder_device_id: nil, updated_at: now]
        )

        :revoked
    end
  end

  @doc """
  Designates an active device owned by `user` as the reminder device (M1-F S7).

  `params` must contain exactly one key, `device_id`, holding a UUID. A missing, null or
  malformed value, or any other key, returns `{:error, changeset}` (422). A foreign, missing
  or revoked device returns `{:error, :not_found}`. Both checks run after the user row and
  the device row are locked, in the same order as `revoke_device/2`.
  """
  @spec designate_reminder_device(User.t(), map()) ::
          {:ok, User.t()} | {:error, :not_found} | {:error, Ecto.Changeset.t()}
  def designate_reminder_device(%User{id: user_id}, params) do
    case parse_device_id(params) do
      {:ok, device_id} ->
        Repo.transaction(fn -> designate_locked(user_id, device_id) end)

      {:error, changeset} ->
        {:error, changeset}
    end
  end

  # Lock order: user row, then device row, then the update. Either lock finding no row rolls back.
  defp designate_locked(user_id, device_id) do
    user = lock_user(user_id) || Repo.rollback(:not_found)
    _device = lock_device(device_id, user_id) || Repo.rollback(:not_found)

    user
    |> User.server_changeset(%{reminder_device_id: device_id})
    |> Repo.update()
    |> unwrap_or_rollback()
  end

  defp unwrap_or_rollback({:ok, value}), do: value
  defp unwrap_or_rollback({:error, changeset}), do: Repo.rollback(changeset)

  defp parse_device_id(params) when is_map(params) do
    unknown = params |> Map.keys() |> Enum.map(&to_string/1) |> Kernel.--(["device_id"])

    changeset =
      {%{}, %{device_id: :string}}
      |> Ecto.Changeset.cast(params, [:device_id])
      |> Ecto.Changeset.validate_required([:device_id])
      |> Ecto.Changeset.validate_change(:device_id, fn :device_id, value ->
        if match?({:ok, _}, Ecto.UUID.cast(value)), do: [], else: [device_id: "is invalid"]
      end)

    changeset =
      if unknown == [],
        do: changeset,
        else: Ecto.Changeset.add_error(changeset, :fields, "contains fields that are not allowed")

    if changeset.valid? do
      {:ok, device_id} = Ecto.UUID.cast(get_field(changeset, :device_id))
      {:ok, device_id}
    else
      {:error, %{changeset | action: :validate}}
    end
  end

  defp parse_device_id(_params) do
    {:error,
     Ecto.Changeset.add_error(
       Ecto.Changeset.change({%{}, %{device_id: :string}}),
       :device_id,
       "is invalid"
     )}
  end

  defp lock_user(user_id) do
    Repo.one(from u in User, where: u.id == ^user_id, lock: "FOR UPDATE")
  end

  defp lock_device(device_id, user_id) do
    Repo.one(
      from d in Device,
        where: d.id == ^device_id and d.user_id == ^user_id and is_nil(d.revoked_at),
        lock: "FOR UPDATE"
    )
  end

  defp utc_now, do: DateTime.utc_now() |> DateTime.truncate(:microsecond)
end
