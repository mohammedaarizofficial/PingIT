defmodule PingitServer.Accounts.DeviceOwnerConstraintsTest do
  # M1-F S6: composite device-ownership constraints.
  #
  # Covers the database-enforced ownership rules for reminder devices and session tokens:
  # cross-user references are rejected by the changesets and by the database (checked by
  # SQLSTATE 23503 and the exact constraint name), and deleting a user or a device applies the
  # documented ON DELETE actions. The test alias applies migrations 20261130100001 to
  # 20261130100003 to the test database before the suite runs.
  #
  # Since M7b (migration 20261206100006) there is no devices.user_id and no stored reminder device.
  # Cross-user rejection is enforced by the ownership keys: users_reminder_ownership_fkey and
  # user_tokens_ownership_fkey. The reminder device is derived from the ownership.
  use PingitServer.DataCase, async: true

  import Ecto.Query, only: [from: 2]
  import PingitServerWeb.AuthHelpers

  alias PingitServer.Accounts.{User, UserToken}
  alias PingitServer.Devices
  alias PingitServer.Devices.{Device, DeviceOwnership}

  # A designation is the active ownership of the device (M7b: the only stored designation).
  defp designate_reminder_device(user, device) do
    ownership = active_ownership_of(device)

    user
    |> User.server_changeset(%{reminder_ownership_id: ownership.id})
    |> Repo.update!()
  end

  defp active_ownership_of(device) do
    Repo.one!(
      from o in DeviceOwnership, where: o.device_id == ^device.id and is_nil(o.released_at)
    )
  end

  defp tokens_for_user(user_id) do
    Repo.aggregate(from(t in UserToken, where: t.user_id == ^user_id), :count)
  end

  defp active_tokens_for_device(device_id) do
    Repo.aggregate(
      from(t in UserToken, where: t.device_id == ^device_id and is_nil(t.revoked_at)),
      :count
    )
  end

  describe "deleting a user (no device cascade since M7b)" do
    # Account deletion is not enabled: there is no endpoint, and the cleanup service is not built.
    # This test characterises the database effect of deleting a user row directly. Its ownership
    # rows, tokens and designation are removed. The device identity is not cascaded, because
    # devices.user_id no longer exists. The identity is left with no active owner, and it stays
    # until the approved orphan cleanup service runs (DATABASE_SCHEMA.md, account-deletion policy).
    test "removes the user's ownership rows, tokens and designation; the device identity is retained" do
      session = create_session()
      user = designate_reminder_device(session.user, session.device)
      _other_device_session = session_for(user)

      assert {:ok, _deleted} = Repo.delete(user)

      refute Repo.get(User, user.id)
      assert Repo.get(Device, session.device.id)
      assert Repo.aggregate(from(o in DeviceOwnership, where: o.user_id == ^user.id), :count) == 0
      assert tokens_for_user(user.id) == 0
    end
  end

  describe "revoking a reminder device" do
    # A device with ownership history cannot be deleted (the ownership row restricts it), so the
    # reminder-device path is exercised through revocation, which keeps the rows.
    test "keeps the user, clears only the reminder designation and ends that device's sessions" do
      session = create_session(%{"display_name" => "Keep Me"})
      user = designate_reminder_device(session.user, session.device)
      other = session_for(user)

      assert {:ok, :revoked} = Devices.revoke_device(user, session.device.id)

      kept = Repo.get!(User, user.id)
      assert reminder_device_id(kept) == nil
      assert kept.display_name == "Keep Me"
      assert kept.email == user.email

      assert active_tokens_for_device(session.device.id) == 0
      assert active_tokens_for_device(other.device.id) == 1
    end
  end

  describe "cross-user references" do
    test "the user changeset rejects a reminder device owned by another user" do
      owner = create_session()
      foreign = create_session()

      changeset =
        owner.user
        |> User.server_changeset(%{reminder_ownership_id: active_ownership_of(foreign.device).id})

      # M6: the designation's ownership must belong to the user (users_reminder_ownership_fkey).
      assert {:error, failed} = Repo.update(changeset)
      assert Keyword.has_key?(failed.errors, :reminder_ownership_id)
      assert reminder_device_id(owner.user.id) == nil
    end

    test "the token changeset rejects a device owned by another user" do
      owner = create_session()
      foreign = create_session()
      token = Repo.get_by!(UserToken, user_id: owner.user.id)

      changeset = UserToken.server_changeset(token, %{device_id: foreign.device.id})

      # M6: a token's device must match its ownership (user_tokens_ownership_fkey).
      assert {:error, failed} = Repo.update(changeset)
      assert Keyword.has_key?(failed.errors, :ownership_id)
    end

    test "the database rejects a cross-user reminder device even without the changeset" do
      owner = create_session()
      foreign = create_session()

      error =
        assert_raise Postgrex.Error, fn ->
          Repo.transaction(fn ->
            Repo.update_all(from(u in User, where: u.id == ^owner.user.id),
              set: [reminder_ownership_id: active_ownership_of(foreign.device).id]
            )
          end)
        end

      # Postgrex parses SQLSTATE into postgres.pg_code ("23503") and postgres.code
      # (:foreign_key_violation, from errcodes.txt), plus postgres.constraint.
      assert error.postgres.pg_code == "23503"
      assert error.postgres.code == :foreign_key_violation
      assert error.postgres.constraint == "users_reminder_ownership_fkey"

      assert reminder_device_id(owner.user.id) == nil
    end

    test "the database rejects a cross-user token device even without the changeset" do
      owner = create_session()
      foreign = create_session()
      token = Repo.get_by!(UserToken, user_id: owner.user.id)

      error =
        assert_raise Postgrex.Error, fn ->
          Repo.transaction(fn ->
            Repo.update_all(from(t in UserToken, where: t.id == ^token.id),
              set: [device_id: foreign.device.id]
            )
          end)
        end

      # Postgrex parses SQLSTATE into postgres.pg_code ("23503") and postgres.code
      # (:foreign_key_violation, from errcodes.txt), plus postgres.constraint.
      assert error.postgres.pg_code == "23503"
      assert error.postgres.code == :foreign_key_violation
      assert error.postgres.constraint == "user_tokens_ownership_fkey"

      assert Repo.get!(UserToken, token.id).device_id == owner.device.id
    end
  end
end
