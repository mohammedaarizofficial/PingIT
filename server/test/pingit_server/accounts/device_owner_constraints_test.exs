defmodule PingitServer.Accounts.DeviceOwnerConstraintsTest do
  # M1-F S6: composite device-ownership constraints.
  #
  # Covers the database-enforced ownership rules for reminder devices and session tokens:
  # cross-user references are rejected by the changesets and by the database (checked by
  # SQLSTATE 23503 and the exact constraint name), and deleting a user or a device applies the
  # documented ON DELETE actions. The test alias applies migrations 20261130100001 to
  # 20261130100003 to the test database before the suite runs.
  #
  # Deletion tests rely on the referential actions:
  #   users(id, reminder_device_id)    -> devices(user_id, id)  ON DELETE SET NULL (reminder_device_id)
  #   user_tokens(user_id, device_id)  -> devices(user_id, id)  ON DELETE CASCADE
  use PingitServer.DataCase, async: true

  import Ecto.Query, only: [from: 2]
  import PingitServerWeb.AuthHelpers

  alias PingitServer.Accounts.{User, UserToken}
  alias PingitServer.Devices.Device

  defp designate_reminder_device(user, device) do
    user
    |> User.server_changeset(%{reminder_device_id: device.id})
    |> Repo.update!()
  end

  defp tokens_for_user(user_id) do
    Repo.aggregate(from(t in UserToken, where: t.user_id == ^user_id), :count)
  end

  defp tokens_for_device(device_id) do
    Repo.aggregate(from(t in UserToken, where: t.device_id == ^device_id), :count)
  end

  describe "deleting a user" do
    test "removes its reminder device and device-bound tokens without orphans" do
      session = create_session()
      user = designate_reminder_device(session.user, session.device)
      _other_device_session = session_for(user)

      assert {:ok, _deleted} = Repo.delete(user)

      refute Repo.get(User, user.id)
      assert Repo.aggregate(from(d in Device, where: d.user_id == ^user.id), :count) == 0
      assert tokens_for_user(user.id) == 0
    end
  end

  describe "deleting a reminder device" do
    test "keeps the user, clears only the reminder designation and removes that device's tokens" do
      session = create_session(%{"display_name" => "Keep Me"})
      user = designate_reminder_device(session.user, session.device)
      other = session_for(user)

      assert {:ok, _device} = Repo.delete(session.device)

      kept = Repo.get!(User, user.id)
      assert kept.reminder_device_id == nil
      assert kept.display_name == "Keep Me"
      assert kept.email == user.email

      assert tokens_for_device(session.device.id) == 0
      assert tokens_for_device(other.device.id) == 1
    end
  end

  describe "cross-user references" do
    test "the user changeset rejects a reminder device owned by another user" do
      owner = create_session()
      foreign = create_session()

      changeset =
        owner.user
        |> User.server_changeset(%{reminder_device_id: foreign.device.id})

      assert {:error, failed} = Repo.update(changeset)
      assert Keyword.has_key?(failed.errors, :reminder_device_id)
      assert Repo.get!(User, owner.user.id).reminder_device_id == nil
    end

    test "the token changeset rejects a device owned by another user" do
      owner = create_session()
      foreign = create_session()
      token = Repo.get_by!(UserToken, user_id: owner.user.id)

      changeset = UserToken.server_changeset(token, %{device_id: foreign.device.id})

      assert {:error, failed} = Repo.update(changeset)
      assert Keyword.has_key?(failed.errors, :device_id)
    end

    test "the database rejects a cross-user reminder device even without the changeset" do
      owner = create_session()
      foreign = create_session()

      error =
        assert_raise Postgrex.Error, fn ->
          Repo.transaction(fn ->
            Repo.update_all(from(u in User, where: u.id == ^owner.user.id),
              set: [reminder_device_id: foreign.device.id]
            )
          end)
        end

      # Postgrex parses SQLSTATE into postgres.pg_code ("23503") and postgres.code
      # (:foreign_key_violation, from errcodes.txt), plus postgres.constraint.
      assert error.postgres.pg_code == "23503"
      assert error.postgres.code == :foreign_key_violation
      assert error.postgres.constraint == "users_reminder_device_owner_fkey"

      assert Repo.get!(User, owner.user.id).reminder_device_id == nil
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
      assert error.postgres.constraint == "user_tokens_device_owner_fkey"

      assert Repo.get!(UserToken, token.id).device_id == owner.device.id
    end
  end
end
