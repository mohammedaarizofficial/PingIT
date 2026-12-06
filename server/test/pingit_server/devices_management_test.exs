defmodule PingitServer.DevicesManagementTest do
  # M1-F S7: device management in the Devices and Accounts contexts. Covers ownership, the
  # generic not-found result, full metadata replacement, revocation and its effect on sessions,
  # and reminder-device designation. Each function runs in one transaction.
  use PingitServer.DataCase, async: true

  import Ecto.Query, only: [from: 2]
  import PingitServerWeb.AuthHelpers

  alias PingitServer.Accounts
  alias PingitServer.Accounts.{User, UserToken}
  alias PingitServer.Devices
  alias PingitServer.Devices.Device

  defp reloaded_device(id), do: Repo.get!(Device, id)

  defp set_inserted_at(device_id, at) do
    Repo.update_all(from(d in Device, where: d.id == ^device_id), set: [inserted_at: at])
  end

  defp session_tokens(device_id) do
    Repo.all(from t in UserToken, where: t.device_id == ^device_id and t.context == "session")
  end

  describe "list_active/1" do
    test "orders newest inserted_at first, with the larger id first when times are equal" do
      a = create_session()
      b = session_for(a.user)
      c = session_for(a.user)
      revoked = session_for(a.user)
      other = create_session()
      {:ok, :revoked} = Devices.revoke_device(a.user, revoked.device.id)

      # Fixed timestamps, so the expected order is fixed too. b and c share a time.
      set_inserted_at(a.device.id, ~U[2026-01-01 10:00:00.000000Z])
      set_inserted_at(b.device.id, ~U[2026-01-02 10:00:00.000000Z])
      set_inserted_at(c.device.id, ~U[2026-01-02 10:00:00.000000Z])

      # Written out by hand: the later time first. For the tie, the larger id (text order of
      # lowercase UUIDs) comes first. The revoked and other-user devices are excluded.
      [tie_larger, tie_smaller] = Enum.sort([b.device.id, c.device.id], :desc)
      expected = [tie_larger, tie_smaller, a.device.id]

      assert Enum.map(Devices.list_active(a.user), & &1.id) == expected

      refute Enum.any?(
               Devices.list_active(a.user),
               &(&1.id in [revoked.device.id, other.device.id])
             )
    end
  end

  describe "get_active/2" do
    test "returns the caller's active device" do
      a = create_session()
      assert %Device{id: id} = Devices.get_active(a.user, a.device.id)
      assert id == a.device.id
    end

    test "returns nil for foreign, missing, revoked and malformed ids" do
      a = create_session()
      other = create_session()
      {:ok, :revoked} = Devices.revoke_device(a.user, a.device.id)

      assert Devices.get_active(a.user, other.device.id) == nil
      assert Devices.get_active(a.user, Ecto.UUID.generate()) == nil
      assert Devices.get_active(a.user, a.device.id) == nil
      assert Devices.get_active(a.user, "not-a-uuid") == nil
      assert Devices.get_active(a.user, nil) == nil
    end
  end

  describe "update_metadata/3" do
    test "replaces app_version, os_version and model and changes nothing else" do
      a = create_session()
      before = reloaded_device(a.device.id)

      assert {:ok, updated} =
               Devices.update_metadata(a.user, a.device.id, %{
                 "app_version" => "2.0.0",
                 "os_version" => "18.0",
                 "model" => "iPad"
               })

      assert updated.app_version == "2.0.0"
      assert updated.os_version == "18.0"
      assert updated.model == "iPad"
      assert updated.platform == before.platform
      assert updated.last_seen_at == before.last_seen_at
      assert updated.revoked_at == nil
    end

    test "requires all three editable fields" do
      a = create_session()

      assert {:error, changeset} =
               Devices.update_metadata(a.user, a.device.id, %{"app_version" => "2.0.0"})

      assert Keyword.has_key?(changeset.errors, :os_version)
      assert Keyword.has_key?(changeset.errors, :model)
      assert reloaded_device(a.device.id).app_version == a.device.app_version
    end

    test "rejects each omitted editable field and changes nothing" do
      a = create_session()
      before = reloaded_device(a.device.id)
      full = %{"app_version" => "9.9.9", "os_version" => "9", "model" => "X"}

      for key <- ~w(app_version os_version model) do
        params = Map.delete(full, key)

        assert {:error, changeset} = Devices.update_metadata(a.user, a.device.id, params)

        assert Keyword.has_key?(changeset.errors, String.to_existing_atom(key)),
               "expected a required error for omitted #{key}"
      end

      assert reloaded_device(a.device.id) == before
    end

    test "rejects an explicit null or empty editable field and changes nothing" do
      a = create_session()
      before = reloaded_device(a.device.id)
      full = %{"app_version" => "9.9.9", "os_version" => "9", "model" => "X"}

      for key <- ~w(app_version os_version model), value <- [nil, ""] do
        params = Map.put(full, key, value)

        assert {:error, changeset} = Devices.update_metadata(a.user, a.device.id, params)

        assert Keyword.has_key?(changeset.errors, String.to_existing_atom(key)),
               "expected a required error for #{key} = #{inspect(value)}"
      end

      assert reloaded_device(a.device.id) == before
    end

    test "refuses unknown and restricted fields and changes nothing" do
      a = create_session()
      before = reloaded_device(a.device.id)
      valid = %{"app_version" => "9.9.9", "os_version" => "9", "model" => "X"}

      for key <- ~w(push_token platform user_id id capabilities last_seen_at revoked_at nickname) do
        assert {:error, changeset} =
                 Devices.update_metadata(a.user, a.device.id, Map.put(valid, key, "value"))

        assert Keyword.has_key?(changeset.errors, :fields), "expected a fields error for #{key}"
      end

      assert reloaded_device(a.device.id) == before
    end

    test "a foreign, missing, revoked or malformed id returns not_found and changes nothing" do
      a = create_session()
      other = create_session()
      revoked = session_for(a.user)
      {:ok, :revoked} = Devices.revoke_device(a.user, revoked.device.id)
      params = %{"app_version" => "2.0.0", "os_version" => "18.0", "model" => "iPad"}
      foreign_before = reloaded_device(other.device.id)

      assert Devices.update_metadata(a.user, other.device.id, params) == {:error, :not_found}
      assert Devices.update_metadata(a.user, Ecto.UUID.generate(), params) == {:error, :not_found}
      assert Devices.update_metadata(a.user, revoked.device.id, params) == {:error, :not_found}
      assert Devices.update_metadata(a.user, "not-a-uuid", params) == {:error, :not_found}
      assert reloaded_device(other.device.id) == foreign_before
    end
  end

  describe "revoke_device/2" do
    test "soft-revokes the device and revokes its session tokens" do
      a = create_session()
      assert {:ok, :revoked} = Devices.revoke_device(a.user, a.device.id)

      assert %Device{revoked_at: %DateTime{}} = reloaded_device(a.device.id)
      assert Enum.all?(session_tokens(a.device.id), &(&1.revoked_at != nil))
      assert Accounts.verify_session(a.token) == {:error, :unauthorized}
    end

    test "leaves another device's sessions valid" do
      a = create_session()
      b = session_for(a.user)
      {:ok, :revoked} = Devices.revoke_device(a.user, b.device.id)

      assert {:ok, _} = Accounts.verify_session(a.token)
      assert Accounts.verify_session(b.token) == {:error, :unauthorized}
    end

    test "clears the reminder designation when it points at the revoked device" do
      a = create_session()
      assert {:ok, _} = Devices.designate_reminder_device(a.user, %{"device_id" => a.device.id})

      assert {:ok, :revoked} = Devices.revoke_device(a.user, a.device.id)
      assert reminder_device_id(a.user.id) == nil
    end

    test "keeps the designation when it points at a different device" do
      a = create_session()
      b = session_for(a.user)
      assert {:ok, _} = Devices.designate_reminder_device(a.user, %{"device_id" => b.device.id})

      assert {:ok, :revoked} = Devices.revoke_device(a.user, a.device.id)
      assert reminder_device_id(a.user.id) == b.device.id
    end

    test "a second revocation, a foreign id and a malformed id return not_found and change nothing" do
      a = create_session()
      other = create_session()
      assert {:ok, :revoked} = Devices.revoke_device(a.user, a.device.id)

      assert Devices.revoke_device(a.user, a.device.id) == {:error, :not_found}
      assert Devices.revoke_device(a.user, "not-a-uuid") == {:error, :not_found}

      foreign_before = reloaded_device(other.device.id)
      assert Devices.revoke_device(a.user, other.device.id) == {:error, :not_found}
      assert reloaded_device(other.device.id) == foreign_before
      assert {:ok, _} = Accounts.verify_session(other.token)
    end

    test "permanent revocation scrubs every tombstone field and keeps id, platform and inserted_at" do
      a = create_session()

      Repo.update_all(from(d in Device, where: d.id == ^a.device.id),
        set: [
          push_token: "token-#{System.unique_integer([:positive])}",
          capabilities: %{"planner" => true},
          last_seen_at: ~U[2026-12-01 10:00:00.000000Z],
          last_planner_run_at: ~U[2026-12-01 11:00:00.000000Z],
          planned_region_count: 3
        ]
      )

      before = reloaded_device(a.device.id)
      assert {:ok, :revoked} = Devices.revoke_device(a.user, a.device.id)
      tombstone = reloaded_device(a.device.id)

      assert tombstone.app_version == nil
      assert tombstone.os_version == nil
      assert tombstone.model == nil
      assert tombstone.push_token == nil
      assert tombstone.capabilities == %{}
      assert tombstone.last_seen_at == nil
      assert tombstone.last_planner_run_at == nil
      assert tombstone.planned_region_count == 0
      assert tombstone.updated_at == nil

      assert %DateTime{} = tombstone.revoked_at
      assert tombstone.id == before.id
      assert tombstone.platform == before.platform
      assert tombstone.inserted_at == before.inserted_at
    end

    test "a tombstone cannot be claimed again by its former owner or by any other account" do
      a = create_session()
      other = create_user()
      params = device_params(%{"id" => a.device.id})

      assert {:ok, :revoked} = Devices.revoke_device(a.user, a.device.id)

      assert Devices.claim_for_user(a.user, params) == {:error, :device_unavailable}
      assert Devices.claim_for_user(other, params) == {:error, :device_unavailable}
      assert Accounts.login_session(other, params) == {:error, :device_unavailable}

      assert %Device{revoked_at: %DateTime{}} = reloaded_device(a.device.id)
    end
  end

  describe "ordinary logout" do
    test "releases the ownership but does not tombstone the device" do
      a = create_session()
      before = reloaded_device(a.device.id)

      assert {:ok, :revoked} = Accounts.revoke_session(a.token)

      after_logout = reloaded_device(a.device.id)
      assert after_logout.revoked_at == nil
      assert after_logout.platform == before.platform
      assert after_logout.app_version == before.app_version
      assert after_logout.os_version == before.os_version
      assert after_logout.model == before.model
      assert after_logout.inserted_at == before.inserted_at
      assert Devices.list_active(a.user) == []
    end
  end

  describe "designate_reminder_device/2" do
    test "designates the caller's active device" do
      a = create_session()

      assert {:ok, %User{} = designated} =
               Devices.designate_reminder_device(a.user, %{"device_id" => a.device.id})

      assert reminder_device_id(designated) == a.device.id
      assert reminder_device_id(a.user.id) == a.device.id
    end

    test "foreign, missing and revoked devices return not_found and change nothing" do
      a = create_session()
      other = create_session()
      revoked = session_for(a.user)
      {:ok, :revoked} = Devices.revoke_device(a.user, revoked.device.id)

      for id <- [other.device.id, Ecto.UUID.generate(), revoked.device.id] do
        assert Devices.designate_reminder_device(a.user, %{"device_id" => id}) ==
                 {:error, :not_found}
      end

      assert reminder_device_id(a.user.id) == nil
    end

    test "null, missing, malformed and extra keys return a validation error and change nothing" do
      a = create_session()

      for params <- [
            %{"device_id" => nil},
            %{},
            %{"device_id" => "not-a-uuid"},
            %{"device_id" => a.device.id, "user_id" => Ecto.UUID.generate()}
          ] do
        assert {:error, %Ecto.Changeset{valid?: false}} =
                 Devices.designate_reminder_device(a.user, params)
      end

      assert reminder_device_id(a.user.id) == nil
    end
  end
end
