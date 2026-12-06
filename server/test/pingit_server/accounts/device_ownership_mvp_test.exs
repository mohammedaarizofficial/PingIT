defmodule PingitServer.Accounts.DeviceOwnershipMvpTest do
  # Device ownership MVP: login claims a device through an active ownership row, logout releases
  # it, and revocation ends it permanently. See PingitServer.Devices and Accounts.login_session/2.
  #
  # Cross-account reuse of a released device is allowed after M6 (migration 20261206100002), which
  # removed the legacy composite keys that bound a device to its first account.
  use PingitServer.DataCase, async: true

  import Ecto.Query, only: [from: 2]
  import PingitServerWeb.AuthHelpers

  alias PingitServer.Accounts
  alias PingitServer.Accounts.{User, UserToken}
  alias PingitServer.Devices
  alias PingitServer.Devices.{Device, DeviceOwnership}

  # The stored row for an encoded session token (looked up by its hash, as the server does).
  defp row_for(encoded) do
    {:ok, raw} = PingitServer.Accounts.Token.decode(encoded)
    Repo.get_by!(UserToken, token_hash: PingitServer.Accounts.Token.hash(raw))
  end

  # Expires a session token without touching its ownership.
  defp expire!(encoded) do
    id = row_for(encoded).id
    past = DateTime.utc_now() |> DateTime.add(-3600, :second) |> DateTime.truncate(:microsecond)
    Repo.update_all(from(t in UserToken, where: t.id == ^id), set: [expires_at: past])
  end

  # Revokes a session token without releasing its ownership. This is what password reset does.
  defp revoke_row!(encoded) do
    id = row_for(encoded).id
    now = DateTime.utc_now() |> DateTime.truncate(:microsecond)
    Repo.update_all(from(t in UserToken, where: t.id == ^id), set: [revoked_at: now])
  end

  defp ownerships_for(device_id) do
    Repo.all(from o in DeviceOwnership, where: o.device_id == ^device_id, order_by: o.claimed_at)
  end

  defp active_ownerships_for(device_id) do
    Repo.all(
      from o in DeviceOwnership, where: o.device_id == ^device_id and is_nil(o.released_at)
    )
  end

  defp login!(user, device_overrides \\ %{}) do
    {:ok, session} = Accounts.login_session(user, device_params(device_overrides))
    session
  end

  defp device_id_of(user) do
    [device] = Devices.list_active(user)
    device.id
  end

  describe "login_session/2" do
    test "creates one active ownership and an ownership-bound session" do
      user = create_user()
      session = login!(user, %{"id" => device_id = Ecto.UUID.generate()})

      assert {:ok, %{user: %User{id: user_id}}} = Accounts.verify_session(session.token)
      assert user_id == user.id

      assert [%DeviceOwnership{user_id: owner, released_at: nil} = ownership] =
               ownerships_for(device_id)

      assert owner == user.id

      assert [%UserToken{ownership_id: ownership_id}] =
               Repo.all(from t in UserToken, where: t.device_id == ^device_id)

      assert ownership_id == ownership.id
      assert [%{id: ^device_id}] = Devices.list_active(user)
    end

    test "re-login on the same account reuses the active ownership and revokes the old session" do
      user = create_user()
      device_id = Ecto.UUID.generate()
      first = login!(user, %{"id" => device_id})
      second = login!(user, %{"id" => device_id})

      assert [_only_one] = active_ownerships_for(device_id)
      assert {:error, :unauthorized} = Accounts.verify_session(first.token)
      assert {:ok, _} = Accounts.verify_session(second.token)
    end

    test "an invalid device payload creates no ownership and no session" do
      user = create_user()
      device_id = Ecto.UUID.generate()

      assert {:error, %Ecto.Changeset{}} =
               Accounts.login_session(
                 user,
                 device_params(%{"id" => device_id, "platform" => "x"})
               )

      assert ownerships_for(device_id) == []
      assert Repo.aggregate(from(t in UserToken, where: t.user_id == ^user.id), :count) == 0
    end

    test "a stale password snapshot rolls back: no ownership, no session" do
      user = create_user()
      device_id = Ecto.UUID.generate()

      stale = %{user | hashed_password: "$argon2id$stale-snapshot"}

      assert {:error, :invalid_credentials} =
               Accounts.login_session(stale, device_params(%{"id" => device_id}))

      assert ownerships_for(device_id) == []
      assert Repo.aggregate(from(t in UserToken, where: t.user_id == ^user.id), :count) == 0
    end
  end

  describe "logout releases the ownership" do
    test "the session is invalid, the ownership is released as logout, and the device is no longer listed" do
      user = create_user()
      session = login!(user, %{"id" => device_id = Ecto.UUID.generate()})

      assert {:ok, :revoked} = Accounts.revoke_session(session.token)

      assert [%DeviceOwnership{released_at: %DateTime{}, release_reason: "logout"}] =
               ownerships_for(device_id)

      assert {:error, :unauthorized} = Accounts.verify_session(session.token)
      assert Devices.list_active(user) == []
    end

    test "a retried logout returns already_ended and changes nothing (idempotent)" do
      user = create_user()
      device_id = Ecto.UUID.generate()
      session = login!(user, %{"id" => device_id})

      assert {:ok, :revoked} = Accounts.revoke_session(session.token)
      ownerships_before = ownerships_for(device_id)

      assert {:ok, :already_ended} = Accounts.revoke_session(session.token)
      assert ownerships_for(device_id) == ownerships_before
      assert {:error, :unauthorized} = Accounts.verify_session(session.token)
    end

    test "the same account can log in again after logout, under a new ownership" do
      user = create_user()
      device_id = Ecto.UUID.generate()
      first = login!(user, %{"id" => device_id})
      assert {:ok, :revoked} = Accounts.revoke_session(first.token)

      again = login!(user, %{"id" => device_id})

      assert {:ok, _} = Accounts.verify_session(again.token)
      assert length(ownerships_for(device_id)) == 2
      assert [_active] = active_ownerships_for(device_id)
    end

    test "one active session per device: a newer login replaces the older one, and logout ends the rest" do
      user = create_user()
      device_id = Ecto.UUID.generate()
      first = login!(user, %{"id" => device_id})

      # A second session on the same device replaces the first (existing single-session-per-device rule).
      {:ok, device} = Devices.claim_for_user(user, device_params(%{"id" => device_id}))
      {:ok, second} = Accounts.issue_session(user, device)

      assert {:error, :unauthorized} = Accounts.verify_session(first.token)
      assert {:ok, :revoked} = Accounts.revoke_session(second.token)
      assert {:error, :unauthorized} = Accounts.verify_session(second.token)
      assert [%DeviceOwnership{release_reason: "logout"}] = ownerships_for(device_id)
    end
  end

  describe "recoverable logout (approved rule)" do
    # The presented token is resolved by its hash, including expired and revoked rows. An ownership
    # is released only when no live session still references it. Expired or revoked tokens never
    # count as live.

    test "an expired, unrevoked token with an orphaned active ownership releases it and returns :revoked" do
      user = create_user()
      device_id = Ecto.UUID.generate()
      session = login!(user, %{"id" => device_id})
      expire!(session.token)

      assert {:ok, :revoked} = Accounts.revoke_session(session.token)
      assert [%DeviceOwnership{release_reason: "logout"}] = ownerships_for(device_id)
      assert active_ownerships_for(device_id) == []
    end

    test "a token revoked by password reset, with an orphaned active ownership, releases it" do
      user = create_user()
      device_id = Ecto.UUID.generate()
      session = login!(user, %{"id" => device_id})
      # Password reset revokes the session tokens but leaves the ownership active.
      revoke_row!(session.token)
      assert [_active] = active_ownerships_for(device_id)

      assert {:ok, :revoked} = Accounts.revoke_session(session.token)
      assert active_ownerships_for(device_id) == []
    end

    test "a revoked token whose ownership is already released returns already_ended and changes nothing" do
      user = create_user()
      device_id = Ecto.UUID.generate()
      session = login!(user, %{"id" => device_id})
      assert {:ok, :revoked} = Devices.revoke_device(user, device_id)
      ownerships_before = ownerships_for(device_id)

      assert {:ok, :already_ended} = Accounts.revoke_session(session.token)
      assert ownerships_for(device_id) == ownerships_before
    end

    test "a superseded token with a newer live session on the same ownership returns unauthorized" do
      user = create_user()
      device_id = Ecto.UUID.generate()
      first = login!(user, %{"id" => device_id})
      {:ok, device} = Devices.claim_for_user(user, device_params(%{"id" => device_id}))
      {:ok, second} = Accounts.issue_session(user, device)

      assert {:error, :unauthorized} = Accounts.revoke_session(first.token)

      # The newer session is untouched, and its ownership is still active.
      assert {:ok, _} = Accounts.verify_session(second.token)
      assert [_active] = active_ownerships_for(device_id)
    end

    test "an expired superseded token still cannot release or revoke the newer session" do
      user = create_user()
      device_id = Ecto.UUID.generate()
      first = login!(user, %{"id" => device_id})
      {:ok, device} = Devices.claim_for_user(user, device_params(%{"id" => device_id}))
      {:ok, second} = Accounts.issue_session(user, device)
      expire!(first.token)

      assert {:error, :unauthorized} = Accounts.revoke_session(first.token)
      assert {:ok, _} = Accounts.verify_session(second.token)
      assert [_active] = active_ownerships_for(device_id)
    end

    test "an unknown or malformed token returns unauthorized and changes no state" do
      user = create_user()
      device_id = Ecto.UUID.generate()
      session = login!(user, %{"id" => device_id})
      unknown = PingitServer.Accounts.Token.encode(PingitServer.Accounts.Token.generate())
      before = {ownerships_for(device_id), Repo.aggregate(UserToken, :count)}

      assert {:error, :unauthorized} = Accounts.revoke_session(unknown)
      assert {:error, :unauthorized} = Accounts.revoke_session("not-a-token")
      assert {:ok, _} = Accounts.verify_session(session.token)
      assert {ownerships_for(device_id), Repo.aggregate(UserToken, :count)} == before
    end

    test "a permanently revoked device cannot be reclaimed through a recovered logout" do
      user = create_user()
      device_id = Ecto.UUID.generate()
      session = login!(user, %{"id" => device_id})
      assert {:ok, :revoked} = Devices.revoke_device(user, device_id)

      assert {:ok, :already_ended} = Accounts.revoke_session(session.token)

      assert Devices.claim_for_user(user, device_params(%{"id" => device_id})) ==
               {:error, :device_unavailable}

      assert %Device{revoked_at: %DateTime{}} = Repo.get!(Device, device_id)
    end
  end

  describe "revocation" do
    test "a revoked device cannot be claimed again by any account" do
      user = create_user()
      device_id = Ecto.UUID.generate()
      _session = login!(user, %{"id" => device_id})

      assert {:ok, :revoked} = Devices.revoke_device(user, device_id)

      assert {:error, :device_unavailable} =
               Accounts.login_session(user, device_params(%{"id" => device_id}))

      assert {:error, :device_unavailable} =
               Devices.claim_for_user(user, device_params(%{"id" => device_id}))
    end

    test "revocation ends the ownership with reason revoked and clears a designation on it" do
      user = create_user()
      device_id = Ecto.UUID.generate()
      _session = login!(user, %{"id" => device_id})
      assert {:ok, updated} = Devices.designate_reminder_device(user, %{"device_id" => device_id})
      assert reminder_device_id(updated) == device_id

      assert {:ok, :revoked} = Devices.revoke_device(user, device_id)

      assert [%DeviceOwnership{release_reason: "revoked"}] = ownerships_for(device_id)
      assert reminder_device_id(user.id) == nil
      assert Repo.get!(User, user.id).reminder_ownership_id == nil
    end
  end

  describe "designation" do
    test "records the device and its active ownership" do
      user = create_user()
      device_id = Ecto.UUID.generate()
      _session = login!(user, %{"id" => device_id})
      [ownership] = active_ownerships_for(device_id)

      assert {:ok, updated} = Devices.designate_reminder_device(user, %{"device_id" => device_id})
      assert reminder_device_id(updated) == device_id
      assert updated.reminder_ownership_id == ownership.id
    end

    test "logout clears the designation" do
      user = create_user()
      session = login!(user)
      device_id = device_id_of(user)
      {:ok, _} = Devices.designate_reminder_device(user, %{"device_id" => device_id})

      assert {:ok, :revoked} = Accounts.revoke_session(session.token)

      reloaded = Repo.get!(User, user.id)
      assert reminder_device_id(reloaded) == nil
      assert reloaded.reminder_ownership_id == nil
    end

    test "a device that is not actively owned by the caller cannot be designated" do
      user = create_user()
      device_id = Ecto.UUID.generate()
      _session = login!(user, %{"id" => device_id})
      assert {:ok, :revoked} = Devices.revoke_device(user, device_id)

      assert {:error, :not_found} =
               Devices.designate_reminder_device(user, %{"device_id" => device_id})
    end
  end

  describe "a released ownership cannot authorise a session" do
    test "a token whose ownership is released authenticates as unauthorized, even if its row is not revoked" do
      user = create_user()
      device_id = Ecto.UUID.generate()
      session = login!(user, %{"id" => device_id})

      # Release the ownership directly, bypassing logout, so the token row stays unrevoked.
      Repo.update_all(
        from(o in DeviceOwnership, where: o.device_id == ^device_id and is_nil(o.released_at)),
        set: [
          released_at: DateTime.utc_now() |> DateTime.truncate(:microsecond),
          release_reason: "logout"
        ]
      )

      assert [%UserToken{revoked_at: nil}] =
               Repo.all(from t in UserToken, where: t.device_id == ^device_id)

      assert {:error, :unauthorized} = Accounts.verify_session(session.token)
    end
  end

  describe "account deletion policy (documented; not implemented)" do
    # Current R2 behaviour, pending M7. Deleting a user removes its ownership rows
    # (device_ownerships.user_id ON DELETE CASCADE) and its session tokens. Device identities
    # created under R2 have devices.user_id NULL, so the legacy cascade no longer removes them.
    # They remain as orphans with no active ownership until the M7 orphan sweep, which is not
    # implemented. This test does not assert the approved policy's final outcome.
    test "deleting a user removes its ownership history and leaves identities for the M7 orphan sweep" do
      user = create_user()

      first_id = Ecto.UUID.generate()
      first = login!(user, %{"id" => first_id})
      assert {:ok, :revoked} = Accounts.revoke_session(first.token)

      second_id = Ecto.UUID.generate()
      _second = login!(user, %{"id" => second_id})
      assert {:ok, _} = Devices.designate_reminder_device(user, %{"device_id" => second_id})

      assert {:ok, _deleted} = Repo.delete(user)

      refute Repo.get(User, user.id)
      assert Repo.aggregate(from(o in DeviceOwnership, where: o.user_id == ^user.id), :count) == 0

      # R2 identities have user_id NULL, so they are not cascaded. They have no active ownership.
      assert Repo.aggregate(
               from(d in PingitServer.Devices.Device, where: d.id in ^[first_id, second_id]),
               :count
             ) == 2

      assert Repo.aggregate(
               from(o in DeviceOwnership,
                 where: o.device_id in ^[first_id, second_id] and is_nil(o.released_at)
               ),
               :count
             ) == 0
    end
  end

  describe "cross-account reuse" do
    # After the first account logs out, the ownership is released. Since M6, a second account can
    # claim the device, and the first account's sessions are no longer valid.
    test "a released device can be claimed by another account (M6: legacy keys removed)" do
      owner = create_user()
      other = create_user()
      device_id = Ecto.UUID.generate()
      session = login!(owner, %{"id" => device_id})
      assert {:ok, :revoked} = Accounts.revoke_session(session.token)

      other_session = login!(other, %{"id" => device_id})

      assert {:ok, %{user: %User{id: other_id}}} = Accounts.verify_session(other_session.token)
      assert other_id == other.id
      assert {:error, :unauthorized} = Accounts.verify_session(session.token)
      assert [%{id: ^device_id}] = Devices.list_active(other)
      assert Devices.list_active(owner) == []

      assert [
               %DeviceOwnership{user_id: owner_id, release_reason: "logout"},
               %DeviceOwnership{user_id: other_owner_id, released_at: nil}
             ] = ownerships_for(device_id)

      assert owner_id == owner.id
      assert other_owner_id == other.id
    end

    test "an active device owned by another account is refused" do
      owner = create_user()
      other = create_user()
      device_id = Ecto.UUID.generate()
      _session = login!(owner, %{"id" => device_id})

      assert {:error, :device_unavailable} =
               Accounts.login_session(other, device_params(%{"id" => device_id}))
    end
  end
end
