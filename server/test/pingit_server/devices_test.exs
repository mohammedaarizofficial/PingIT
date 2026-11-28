defmodule PingitServer.DevicesTest do
  # Devices context ownership and revocation rules (module-1-authentication.md sections 5.2, 7.1, 15).
  use PingitServer.DataCase, async: true

  alias PingitServer.Accounts.User
  alias PingitServer.Devices
  alias PingitServer.Devices.Device
  alias PingitServer.Repo

  defp make_user do
    %User{}
    |> User.server_changeset(%{
      email: "user#{System.unique_integer([:positive])}@example.com",
      hashed_password: "placeholder-not-a-real-hash",
      display_name: "Test User",
      timezone: "Etc/UTC"
    })
    |> Repo.insert!()
  end

  defp device_params(overrides \\ %{}) do
    Map.merge(
      %{
        "id" => Ecto.UUID.generate(),
        "platform" => "ios",
        "app_version" => "1.0.0",
        "os_version" => "17.0",
        "model" => "iPhone"
      },
      overrides
    )
  end

  defp revoke!(device_id) do
    Repo.get!(Device, device_id)
    |> Ecto.Changeset.change(revoked_at: DateTime.utc_now() |> DateTime.truncate(:microsecond))
    |> Repo.update!()
  end

  describe "claim_for_user/2" do
    test "creates an unclaimed device owned by the claiming user" do
      user = make_user()
      params = device_params()

      assert {:ok, %Device{id: id, user_id: owner}} = Devices.claim_for_user(user, params)
      assert id == params["id"]
      assert owner == user.id
    end

    test "claiming a device already owned by the same user returns it and keeps one row" do
      user = make_user()
      params = device_params()

      assert {:ok, %Device{}} = Devices.claim_for_user(user, params)
      assert {:ok, %Device{user_id: owner}} = Devices.claim_for_user(user, params)
      assert owner == user.id
      assert Repo.aggregate(Device, :count) == 1
    end

    test "re-login refreshes app_version, os_version, model and last_seen_at" do
      user = make_user()
      params = device_params()

      assert {:ok, first} = Devices.claim_for_user(user, params)

      updated = %{
        "app_version" => "2.0.0",
        "os_version" => "18.1",
        "model" => "iPad"
      }

      assert {:ok, second} = Devices.claim_for_user(user, Map.merge(params, updated))

      assert second.app_version == "2.0.0"
      assert second.os_version == "18.1"
      assert second.model == "iPad"
      assert DateTime.compare(second.last_seen_at, first.last_seen_at) in [:gt, :eq]
    end

    test "a login naming a different platform for an existing device is refused, changing nothing" do
      user = make_user()
      params = device_params()
      assert {:ok, _} = Devices.claim_for_user(user, params)

      mismatched = Map.merge(params, %{"platform" => "android", "model" => "Pixel"})

      assert Devices.claim_for_user(user, mismatched) == {:error, :device_unavailable}

      assert %Device{platform: "ios", model: "iPhone", user_id: owner} =
               Repo.get!(Device, params["id"])

      assert owner == user.id
    end

    test "a platform mismatch from another user is also refused without disclosure" do
      owner = make_user()
      stranger = make_user()
      params = device_params()
      assert {:ok, _} = Devices.claim_for_user(owner, params)

      assert Devices.claim_for_user(stranger, Map.put(params, "platform", "android")) ==
               {:error, :device_unavailable}
    end

    test "a device owned by another user is never reassigned" do
      owner = make_user()
      stranger = make_user()
      params = device_params()

      assert {:ok, %Device{}} = Devices.claim_for_user(owner, params)
      assert Devices.claim_for_user(stranger, params) == {:error, :device_unavailable}

      assert %Device{user_id: current} = Repo.get!(Device, params["id"])
      assert current == owner.id
    end

    test "a revoked device is refused even for its owner, and is not reactivated" do
      user = make_user()
      params = device_params()
      assert {:ok, _} = Devices.claim_for_user(user, params)
      revoke!(params["id"])

      assert Devices.claim_for_user(user, params) == {:error, :device_unavailable}

      assert %Device{revoked_at: revoked} = Repo.get!(Device, params["id"])
      refute is_nil(revoked)
    end

    test "a revoked device owned by another user is refused without disclosure" do
      owner = make_user()
      stranger = make_user()
      params = device_params()
      assert {:ok, _} = Devices.claim_for_user(owner, params)
      revoke!(params["id"])

      assert Devices.claim_for_user(stranger, params) == {:error, :device_unavailable}
    end

    test "ownership is set from the authenticated user, not from params" do
      user = make_user()
      other = make_user()

      params = device_params(%{"user_id" => other.id})

      assert {:ok, %Device{user_id: owner}} = Devices.claim_for_user(user, params)
      assert owner == user.id
    end

    test "rejects an unknown platform" do
      user = make_user()

      assert {:error, changeset} =
               Devices.claim_for_user(user, device_params(%{"platform" => "windows"}))

      assert errors_on(changeset).platform != []
      assert Repo.aggregate(Device, :count) == 0
    end

    test "rejects a device id that is not a UUID" do
      user = make_user()

      assert {:error, changeset} =
               Devices.claim_for_user(user, device_params(%{"id" => "not-a-uuid"}))

      assert errors_on(changeset).id != []
    end

    test "rejects a NUL byte in metadata without raising and stores nothing" do
      user = make_user()

      assert {:error, changeset} =
               Devices.claim_for_user(user, device_params(%{"model" => "iPh\u0000one"}))

      assert errors_on(changeset).model != []
      assert Repo.aggregate(Device, :count) == 0
    end

    test "rejects missing required device attributes" do
      user = make_user()

      assert {:error, changeset} = Devices.claim_for_user(user, %{"id" => Ecto.UUID.generate()})
      assert errors_on(changeset).platform != []
    end

    test "non-map attributes are refused without raising" do
      user = make_user()

      assert Devices.claim_for_user(user, "not a map") == {:error, :device_unavailable}
    end
  end
end
