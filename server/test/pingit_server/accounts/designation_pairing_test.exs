defmodule PingitServer.Accounts.DesignationPairingTest do
  # Reminder designation (M7b). The only stored designation is users.reminder_ownership_id. The
  # reminder device is derived from device_ownerships.device_id and is never stored separately.
  # The same-user guarantee is users_reminder_ownership_fkey (id, reminder_ownership_id) ->
  # device_ownerships(user_id, id). The former users.reminder_device_id column and its pairing
  # constraints were removed by migration 20261206100006.
  use PingitServer.DataCase, async: true

  import Ecto.Query, only: [from: 2]
  import PingitServerWeb.AuthHelpers

  alias PingitServer.Accounts
  alias PingitServer.Accounts.User
  alias PingitServer.Devices
  alias PingitServer.Devices.DeviceOwnership

  # A new device owned by `user`, logged in through the real session path.
  defp owned_device(user) do
    session = session_for(user)

    [ownership] =
      Repo.all(
        from o in DeviceOwnership,
          where: o.device_id == ^session.device.id and is_nil(o.released_at)
      )

    %{device: session.device, ownership: ownership, token: session.token}
  end

  defp designation(user), do: Repo.get!(User, user.id)

  test "a designation stores only the ownership, and the device is derived from it" do
    user = create_user()
    %{device: device, ownership: ownership} = owned_device(user)

    assert {:ok, updated} = Devices.designate_reminder_device(user, %{"device_id" => device.id})
    assert updated.reminder_ownership_id == ownership.id
    assert reminder_device_id(updated) == device.id
  end

  test "the user changeset does not accept a device id: only the ownership is castable" do
    user = create_user()
    %{device: device, ownership: ownership} = owned_device(user)

    changeset =
      User.server_changeset(user, %{
        reminder_device_id: device.id,
        reminder_ownership_id: ownership.id
      })

    refute Map.has_key?(changeset.changes, :reminder_device_id)
    assert changeset.changes.reminder_ownership_id == ownership.id
  end

  test "the database rejects an ownership that belongs to another user" do
    user = create_user()
    other = create_user()
    %{ownership: other_ownership} = owned_device(other)

    error =
      assert_raise Postgrex.Error, fn ->
        Repo.transaction(fn ->
          Repo.update_all(from(u in User, where: u.id == ^user.id),
            set: [reminder_ownership_id: other_ownership.id]
          )
        end)
      end

    assert error.postgres.code == :foreign_key_violation
    assert error.postgres.constraint == "users_reminder_ownership_fkey"
    assert designation(user).reminder_ownership_id == nil
  end

  test "the user changeset reports another user's ownership as a changeset error, not a raise" do
    user = create_user()
    other = create_user()
    %{ownership: other_ownership} = owned_device(other)

    assert {:error, changeset} =
             user
             |> User.server_changeset(%{reminder_ownership_id: other_ownership.id})
             |> Repo.update()

    assert Keyword.has_key?(changeset.errors, :reminder_ownership_id)
    assert designation(user).reminder_ownership_id == nil
  end

  test "clearing the ownership designation is accepted" do
    user = create_user()
    %{device: device} = owned_device(user)
    {:ok, _} = Devices.designate_reminder_device(user, %{"device_id" => device.id})

    cleared =
      user
      |> User.server_changeset(%{reminder_ownership_id: nil})
      |> Repo.update!()

    assert cleared.reminder_ownership_id == nil
    assert reminder_device_id(cleared) == nil
  end

  test "logout (ownership release) clears the designation" do
    user = create_user()
    %{device: device, token: token} = owned_device(user)
    {:ok, _} = Devices.designate_reminder_device(user, %{"device_id" => device.id})

    assert {:ok, :revoked} = Accounts.revoke_session(token)

    assert designation(user).reminder_ownership_id == nil
    assert reminder_device_id(user) == nil
  end

  test "explicit revocation clears the designation" do
    user = create_user()
    %{device: device} = owned_device(user)
    {:ok, _} = Devices.designate_reminder_device(user, %{"device_id" => device.id})

    assert {:ok, :revoked} = Devices.revoke_device(user, device.id)

    assert designation(user).reminder_ownership_id == nil
    assert reminder_device_id(user) == nil
  end
end
