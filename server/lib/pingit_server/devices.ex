defmodule PingitServer.Devices do
  @moduledoc """
  Devices context (module-1-authentication.md sections 5.2, 7.1, 10 and 15; device ownership MVP).

  A device (`PingitServer.Devices.Device`) is a permanent identity. Ownership is recorded in
  `PingitServer.Devices.DeviceOwnership`: each claim creates a new ownership row, and at most one
  row per device is active (`released_at IS NULL`).

  - A claim succeeds for an unclaimed device, a device released by logout, or a device the
    caller already actively owns (the metadata is refreshed). Another account's active device,
    and any revoked device, are refused with the generic `:device_unavailable`.
  - Logout releases the ownership (`release_locked/4`, reason `"logout"`). Explicit revocation
    ends it with reason `"revoked"`, sets `revoked_at`, which blocks any future claim, and
    scrubs the device to a tombstone (`tombstone_device!/3`).
  - The device identity has no owner column. Ownership comes only from `device_ownerships`
    (M7b removed `devices.user_id`). A reminder designation is stored only as
    `users.reminder_ownership_id`; the device is derived from that ownership.
  - Platform is fixed once the device is first claimed.

  Lock order everywhere: user row, then device row, then ownership row, then token rows.
  Ownership is never set from request params.
  """
  import Ecto.Changeset, only: [get_field: 2, put_change: 3]
  import Ecto.Query, only: [from: 2]

  alias PingitServer.Accounts.{User, UserToken}
  alias PingitServer.Devices.{Device, DeviceOwnership}
  alias PingitServer.Repo

  # Metadata a device owner may replace (M1-F S7). Every other key is refused.
  @editable_metadata ~w(app_version os_version model)

  @doc """
  Claims the device described by `attrs` for `user` in its own transaction.

  Returns `{:ok, device}` for a new or released device, or for an active device the user
  already owns. Returns `{:error, :device_unavailable}` for another account's active device or
  any revoked device. Returns `{:error, changeset}` for invalid attributes.
  """
  @spec claim_for_user(User.t(), map()) ::
          {:ok, Device.t()} | {:error, :device_unavailable} | {:error, Ecto.Changeset.t()}
  def claim_for_user(%User{id: user_id}, attrs) when is_map(attrs) do
    now = utc_now()
    changeset = build_claim_changeset(user_id, attrs, now)

    if changeset.valid?,
      do: run_claim(user_id, changeset, now),
      else: {:error, changeset}
  end

  def claim_for_user(_user, _attrs), do: {:error, :device_unavailable}

  defp run_claim(user_id, changeset, now) do
    result =
      Repo.transaction(fn ->
        lock_user(user_id)
        claim_locked(user_id, changeset, now)
      end)

    case result do
      {:ok, {device, _ownership}} -> {:ok, device}
      {:error, reason} -> {:error, reason}
    end
  end

  @doc false
  # The validated changeset for a claim. Used by `claim_for_user/2` and by the atomic login in
  # `PingitServer.Accounts.login_session/2`.
  #
  # The identity insert has no owner column (`devices.user_id` was removed by M7b). Ownership is
  # recorded only by the device_ownerships row created in `attach_ownership/4`. The `user_id`
  # argument is kept for that step and for the callers' signature; it does not reach the devices row.
  def build_claim_changeset(_user_id, attrs, now) do
    %Device{}
    |> Device.claim_changeset(attrs)
    |> put_change(:last_seen_at, now)
  end

  @doc false
  # Must run inside a transaction whose user row the caller has already locked. Creates the
  # identity if needed, locks it, refuses revoked or foreign devices, then reuses or creates the
  # active ownership. Returns `{device, ownership}`, or rolls back with `:device_unavailable`.
  def claim_locked(user_id, changeset, now) do
    device_id = get_field(changeset, :id)

    case Repo.insert(changeset, on_conflict: :nothing) do
      {:ok, _} -> :ok
      {:error, _failed} -> Repo.rollback(:device_unavailable)
    end

    case lock_device_row(device_id) do
      nil ->
        Repo.rollback(:device_unavailable)

      %Device{revoked_at: revoked} when not is_nil(revoked) ->
        Repo.rollback(:device_unavailable)

      %Device{platform: platform} = device ->
        if platform == get_field(changeset, :platform),
          do: attach_ownership(user_id, device, changeset, now),
          else: Repo.rollback(:device_unavailable)
    end
  end

  defp attach_ownership(user_id, device, changeset, now) do
    case active_ownership_locked(device.id) do
      %DeviceOwnership{user_id: ^user_id} = owned ->
        {refresh_metadata!(device, changeset, now), owned}

      %DeviceOwnership{} ->
        Repo.rollback(:device_unavailable)

      nil ->
        ownership =
          case Repo.insert(DeviceOwnership.claim_changeset(device.id, user_id, now)) do
            {:ok, inserted} -> inserted
            {:error, _changeset} -> Repo.rollback(:device_unavailable)
          end

        {refresh_metadata!(device, changeset, now), ownership}
    end
  end

  defp refresh_metadata!(device, changeset, now) do
    attrs = %{
      app_version: get_field(changeset, :app_version),
      os_version: get_field(changeset, :os_version),
      model: get_field(changeset, :model)
    }

    device
    |> Device.refresh_changeset(attrs)
    |> put_change(:last_seen_at, now)
    |> Repo.update()
    |> unwrap_or_rollback()
  end

  @doc """
  Active devices owned by `user`, newest first, with the device id as a deterministic tie-breaker.
  Revoked devices, released devices and other users' devices are never included.
  """
  @spec list_active(User.t()) :: [Device.t()]
  def list_active(%User{id: user_id}) do
    Repo.all(
      from d in Device,
        join: o in DeviceOwnership,
        on: o.device_id == d.id,
        where: o.user_id == ^user_id and is_nil(o.released_at) and is_nil(d.revoked_at),
        order_by: [desc: d.inserted_at, desc: d.id]
    )
  end

  @doc """
  One active device owned by `user`. A foreign, missing, released, revoked or malformed id
  returns `nil`, so the caller cannot tell these cases apart.
  """
  @spec get_active(User.t(), term()) :: Device.t() | nil
  def get_active(%User{id: user_id}, id) do
    case Ecto.UUID.cast(id) do
      {:ok, device_id} ->
        Repo.one(
          from d in Device,
            join: o in DeviceOwnership,
            on: o.device_id == d.id,
            where:
              d.id == ^device_id and o.user_id == ^user_id and is_nil(o.released_at) and
                is_nil(d.revoked_at)
        )

      :error ->
        nil
    end
  end

  @doc """
  Full replacement of an active device's `app_version`, `os_version` and `model`. All three are
  required. Any other key is refused with a `fields` error, and nothing changes. Platform,
  ownership, `last_seen_at` and revocation are never changed here.

  Returns `{:error, :not_found}` for a foreign, released, revoked or malformed id.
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

  defp update_locked(user_id, device_id, params) do
    case lock_device_for_user(user_id, device_id) do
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
  Explicitly revokes a device owned by `user`, in one transaction. Its active ownership ends with
  reason `"revoked"`, its session tokens are revoked, and the reminder designation is cleared.
  The device becomes a tombstone: `revoked_at` is set (permanently blocking any future claim)
  and the account-specific metadata is cleared in the same transaction. Platform, id and
  inserted_at are kept.

  Returns `{:error, :not_found}` for a foreign, released, already revoked or malformed id.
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

  # Lock order: user row, device row (both taken by the caller), then the ownership row and the
  # session tokens inside `release_locked/4`. The tombstone update touches only the device row,
  # which this transaction already holds, so it takes no new lock.
  defp revoke_locked(user_id, device_id) do
    lock_user(user_id)

    case lock_device_for_user(user_id, device_id) do
      nil ->
        Repo.rollback(:not_found)

      _device ->
        now = utc_now()

        release_locked(user_id, device_id, "revoked", now)
        tombstone_device!(device_id, now)
        :revoked
    end
  end

  # Permanent revocation creates the tombstone in one UPDATE: `revoked_at` is set and every
  # account-specific field is cleared together. Platform, id and inserted_at are kept. The
  # UPDATE runs after `release_locked/4`, because that step writes `updated_at` and the
  # tombstone requires it to be NULL. The statement is part of the revocation transaction, so a
  # failure anywhere rolls back both the scrub and the revocation.
  #
  # Ordinary logout never calls this. It only releases the ownership.
  defp tombstone_device!(device_id, now) do
    {1, _} =
      Repo.update_all(from(d in Device, where: d.id == ^device_id),
        set: [
          revoked_at: now,
          app_version: nil,
          os_version: nil,
          model: nil,
          push_token: nil,
          capabilities: %{},
          last_seen_at: nil,
          last_planner_run_at: nil,
          planned_region_count: 0,
          updated_at: nil
        ]
      )
  end

  @doc """
  Designates an active device owned by `user` as the reminder device. The designation records
  both the device and the active ownership.

  `params` must contain exactly one key, `device_id`, holding a UUID. A missing, null or
  malformed value, or any other key, returns `{:error, changeset}` (422). A foreign, released or
  revoked device returns `{:error, :not_found}`.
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

  # Lock order: user row, then device row, then the ownership row. Each missing row rolls back.
  defp designate_locked(user_id, device_id) do
    user = lock_user(user_id) || Repo.rollback(:not_found)
    _device = lock_device_for_user(user_id, device_id) || Repo.rollback(:not_found)
    ownership = active_ownership_locked(device_id) || Repo.rollback(:not_found)

    # The designation is the ownership row only. Its device is `ownership.device_id`, which equals
    # `device_id` because the ownership was looked up for that device.
    user
    |> User.server_changeset(%{reminder_ownership_id: ownership.id})
    |> Repo.update()
    |> unwrap_or_rollback()
  end

  @doc false
  # Logout and revocation: ends the active ownership of `user_id` for `device_id`, revokes every
  # session of that ownership (and any legacy session of the same user and device), clears a
  # designation that points at it, and resets the device's per-owner state.
  #
  # The caller must already hold the user and device locks. Returns `:released`, or `:none` when
  # `user_id` holds no active ownership of the device.
  def release_locked(user_id, device_id, reason, now)
      when reason in ["logout", "revoked"] do
    case active_ownership_locked(device_id) do
      %DeviceOwnership{user_id: ^user_id} = ownership ->
        Repo.update_all(
          from(o in DeviceOwnership, where: o.id == ^ownership.id),
          set: [released_at: now, release_reason: reason, updated_at: now]
        )

        revoke_ownership_sessions(ownership.id, user_id, device_id, now)
        clear_designation(user_id, ownership.id, now)
        reset_device_owner_state(device_id, now)
        :released

      _other ->
        :none
    end
  end

  defp revoke_ownership_sessions(ownership_id, user_id, device_id, now) do
    Repo.update_all(
      from(t in UserToken,
        where:
          t.context == "session" and is_nil(t.revoked_at) and
            (t.ownership_id == ^ownership_id or
               (t.user_id == ^user_id and t.device_id == ^device_id))
      ),
      set: [revoked_at: now]
    )
  end

  # Clears only a designation that points at this user's ending ownership. A designation of another
  # user, or of a different ownership, is never touched.
  defp clear_designation(user_id, ownership_id, now) do
    Repo.update_all(
      from(u in User,
        where: u.id == ^user_id and u.reminder_ownership_id == ^ownership_id
      ),
      set: [reminder_ownership_id: nil, updated_at: now]
    )
  end

  # Per-owner state is not carried across ownership boundaries. The identity keeps only its
  # permanent fields (id, platform, inserted_at, revoked_at) and the installation metadata.
  defp reset_device_owner_state(device_id, now) do
    Repo.update_all(
      from(d in Device, where: d.id == ^device_id),
      set: [
        last_seen_at: nil,
        last_planner_run_at: nil,
        planned_region_count: 0,
        push_token: nil,
        capabilities: %{},
        updated_at: now
      ]
    )
  end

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

  @doc false
  # The device row, locked, only when `user_id` holds its active ownership and it is not revoked.
  # Locks the device row alone (`FOR UPDATE OF d0`, Ecto's alias for the first binding), so the
  # ownership row is not locked here.
  def lock_device_for_user(user_id, device_id) do
    Repo.one(
      from d in Device,
        join: o in DeviceOwnership,
        on: o.device_id == d.id,
        where:
          d.id == ^device_id and o.user_id == ^user_id and is_nil(o.released_at) and
            is_nil(d.revoked_at),
        lock: "FOR UPDATE OF d0"
    )
  end

  @doc false
  # The active ownership of a device, locked. `nil` when the device has none.
  def active_ownership_locked(device_id) do
    Repo.one(
      from o in DeviceOwnership,
        where: o.device_id == ^device_id and is_nil(o.released_at),
        lock: "FOR UPDATE"
    )
  end

  defp lock_device_row(device_id) do
    Repo.one(from d in Device, where: d.id == ^device_id, lock: "FOR UPDATE")
  end

  defp lock_user(user_id) do
    Repo.one(from u in User, where: u.id == ^user_id, lock: "FOR UPDATE")
  end

  defp unwrap_or_rollback({:ok, value}), do: value
  defp unwrap_or_rollback({:error, reason}), do: Repo.rollback(reason)

  defp utc_now, do: DateTime.utc_now() |> DateTime.truncate(:microsecond)
end
