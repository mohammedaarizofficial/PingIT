defmodule PingitServerWeb.DeviceControllerTest do
  # M1-F S7: GET /api/v1/devices, GET/PUT/DELETE /api/v1/devices/:id over HTTP. Ownership comes
  # from the authenticated user. Foreign, missing, revoked and malformed ids share one 404 body.
  use PingitServerWeb.ConnCase, async: true

  import PingitServerWeb.AuthHelpers

  alias PingitServer.Accounts
  alias PingitServer.Devices
  alias PingitServer.Devices.Device
  alias PingitServer.Repo

  @device_fields ~w(app_version id last_seen_at model os_version platform)
  @valid_update %{"app_version" => "2.0.0", "os_version" => "18.0", "model" => "iPad"}

  defp authed(conn, %{token: token, device: device}) do
    conn |> bearer(token) |> put_req_header("x-device-id", device.id)
  end

  defp snapshot(device_id), do: Repo.get!(Device, device_id)

  describe "GET /api/v1/devices" do
    test "returns only the caller's active devices with the public fields only", %{conn: conn} do
      a = create_session()
      b = session_for(a.user)
      revoked = session_for(a.user)
      _other = create_session()
      {:ok, :revoked} = Devices.revoke_device(a.user, revoked.device.id)

      conn = conn |> authed(a) |> get(~p"/api/v1/devices")
      body = json_response(conn, 200)

      ids = body["devices"] |> Enum.map(& &1["id"]) |> Enum.sort()
      assert ids == Enum.sort([a.device.id, b.device.id])

      for device <- body["devices"] do
        assert device |> Map.keys() |> Enum.sort() == @device_fields
      end

      refute conn.resp_body =~ "user_id"
      refute conn.resp_body =~ "push_token"
    end

    test "an unauthenticated request returns the generic 401", %{conn: conn} do
      conn = get(conn, ~p"/api/v1/devices")
      assert json_response(conn, 401)["error"]["code"] == "unauthorized"
    end

    test "a token presented with another device's X-Device-Id is refused", %{conn: conn} do
      a = create_session()
      b = session_for(a.user)

      conn =
        conn
        |> bearer(a.token)
        |> put_req_header("x-device-id", b.device.id)
        |> get(~p"/api/v1/devices")

      assert json_response(conn, 401)["error"]["code"] == "unauthorized"
    end

    test "a request without X-Device-Id is refused", %{conn: conn} do
      a = create_session()
      conn = conn |> bearer(a.token) |> get(~p"/api/v1/devices")
      assert json_response(conn, 401)["error"]["code"] == "unauthorized"
    end
  end

  describe "GET /api/v1/devices/:id" do
    test "returns the caller's own device", %{conn: conn} do
      a = create_session()
      conn = conn |> authed(a) |> get(~p"/api/v1/devices/#{a.device.id}")

      assert %{"device" => device} = json_response(conn, 200)
      assert device["id"] == a.device.id
      assert device |> Map.keys() |> Enum.sort() == @device_fields
    end

    test "foreign, missing, revoked and malformed ids return identical 404 bodies", %{conn: conn} do
      a = create_session()
      other = create_session()
      revoked = session_for(a.user)
      {:ok, :revoked} = Devices.revoke_device(a.user, revoked.device.id)

      bodies =
        for id <- [other.device.id, Ecto.UUID.generate(), revoked.device.id, "not-a-uuid"] do
          conn = conn |> authed(a) |> get(~p"/api/v1/devices/#{id}")
          assert conn.status == 404
          conn.resp_body
        end

      assert bodies |> Enum.uniq() |> length() == 1
    end
  end

  describe "PUT /api/v1/devices/:id" do
    test "replaces the editable metadata of the caller's own device", %{conn: conn} do
      a = create_session()
      conn = conn |> authed(a) |> put(~p"/api/v1/devices/#{a.device.id}", @valid_update)

      assert %{"device" => device} = json_response(conn, 200)
      assert device["app_version"] == "2.0.0"
      assert device["model"] == "iPad"
      assert snapshot(a.device.id).app_version == "2.0.0"
    end

    test "refuses restricted and unknown fields and changes nothing", %{conn: conn} do
      a = create_session()
      before = snapshot(a.device.id)

      for {key, value} <- [
            {"push_token", "tok"},
            {"platform", "android"},
            {"user_id", Ecto.UUID.generate()},
            {"id", Ecto.UUID.generate()},
            {"capabilities", %{"location" => true}},
            {"last_seen_at", "2026-01-01T00:00:00Z"},
            {"revoked_at", "2026-01-01T00:00:00Z"},
            {"nickname", "x"}
          ] do
        conn =
          conn
          |> authed(a)
          |> put(~p"/api/v1/devices/#{a.device.id}", Map.put(@valid_update, key, value))

        assert %{"error" => %{"code" => "validation_failed", "details" => details}} =
                 json_response(conn, 422)

        assert Map.has_key?(details, "fields"), "expected a fields error for #{key}"
      end

      assert snapshot(a.device.id) == before
    end

    test "an omitted, null or empty editable field returns 422 and leaves the stored device unchanged",
         %{conn: conn} do
      a = create_session()
      before = snapshot(a.device.id)
      full = %{"app_version" => "9.9.9", "os_version" => "9", "model" => "X"}

      invalid =
        for key <- ~w(app_version os_version model),
            body <- [Map.delete(full, key), Map.put(full, key, nil), Map.put(full, key, "")] do
          resp = build_conn() |> authed(a) |> put(~p"/api/v1/devices/#{a.device.id}", body)

          assert %{"error" => %{"code" => "validation_failed", "details" => details}} =
                   json_response(resp, 422)

          assert Map.has_key?(details, key)
          resp
        end

      assert length(invalid) == 9
      assert snapshot(a.device.id) == before
    end

    test "a complete, valid replacement returns 200 with the new values", %{conn: conn} do
      a = create_session()
      body = %{"app_version" => "3.0.0", "os_version" => "19.0", "model" => "iPhone 17"}

      conn = conn |> authed(a) |> put(~p"/api/v1/devices/#{a.device.id}", body)

      assert %{"device" => device} = json_response(conn, 200)
      assert device["app_version"] == "3.0.0"
      assert device["os_version"] == "19.0"
      assert device["model"] == "iPhone 17"
    end

    test "requires all three editable fields", %{conn: conn} do
      a = create_session()
      conn = conn |> authed(a) |> put(~p"/api/v1/devices/#{a.device.id}", %{"model" => "iPad"})

      assert %{"error" => %{"code" => "validation_failed", "details" => details}} =
               json_response(conn, 422)

      assert Map.has_key?(details, "app_version")
      assert Map.has_key?(details, "os_version")
    end

    test "another user's device returns 404 and is not modified", %{conn: conn} do
      a = create_session()
      other = create_session()
      before = snapshot(other.device.id)

      conn = conn |> authed(a) |> put(~p"/api/v1/devices/#{other.device.id}", @valid_update)

      assert json_response(conn, 404)["error"]["code"] == "not_found"
      assert snapshot(other.device.id) == before
    end
  end

  describe "DELETE /api/v1/devices/:id" do
    test "revokes the caller's own device and returns 204 with no body", %{conn: conn} do
      a = create_session()
      b = session_for(a.user)

      conn = conn |> authed(a) |> delete(~p"/api/v1/devices/#{b.device.id}")

      assert conn.status == 204
      assert conn.resp_body == ""
      assert %Device{revoked_at: %DateTime{}} = snapshot(b.device.id)
    end

    test "the revoked device's session fails and other devices keep working", %{conn: conn} do
      a = create_session()
      b = session_for(a.user)
      conn |> authed(a) |> delete(~p"/api/v1/devices/#{b.device.id}")

      conn_b = build_conn() |> authed(b) |> get(~p"/api/v1/me")
      assert json_response(conn_b, 401)["error"]["code"] == "unauthorized"

      conn_a = build_conn() |> authed(a) |> get(~p"/api/v1/me")
      assert json_response(conn_a, 200)["user"]["id"] == a.user.id
    end

    test "revoking the current device succeeds, and the same token then fails", %{conn: conn} do
      a = create_session()

      assert conn
             |> authed(a)
             |> delete(~p"/api/v1/devices/#{a.device.id}")
             |> Map.fetch!(:status) ==
               204

      conn = build_conn() |> authed(a) |> get(~p"/api/v1/me")
      assert json_response(conn, 401)["error"]["code"] == "unauthorized"
    end

    test "revoking clears the reminder designation over HTTP", %{conn: conn} do
      a = create_session()
      b = session_for(a.user)
      {:ok, _} = Devices.designate_reminder_device(a.user, %{"device_id" => b.device.id})

      conn |> authed(a) |> delete(~p"/api/v1/devices/#{b.device.id}")

      assert Repo.get!(PingitServer.Accounts.User, a.user.id).reminder_device_id == nil
    end

    test "another user's device returns 404; the device and its session are unchanged", %{
      conn: conn
    } do
      a = create_session()
      other = create_session()
      before = snapshot(other.device.id)

      conn = conn |> authed(a) |> delete(~p"/api/v1/devices/#{other.device.id}")

      assert json_response(conn, 404)["error"]["code"] == "not_found"
      assert snapshot(other.device.id) == before
      assert {:ok, _} = Accounts.verify_session(other.token)
    end

    test "deleting an already revoked device returns the same 404", %{conn: conn} do
      a = create_session()
      b = session_for(a.user)
      conn |> authed(a) |> delete(~p"/api/v1/devices/#{b.device.id}")

      conn = build_conn() |> authed(a) |> delete(~p"/api/v1/devices/#{b.device.id}")
      assert json_response(conn, 404)["error"]["code"] == "not_found"
    end
  end

  describe "404 consistency for PUT and DELETE" do
    test "foreign, missing, revoked and malformed ids return identical bodies for PUT and DELETE" do
      a = create_session()
      other = create_session()
      revoked = session_for(a.user)
      {:ok, :revoked} = Devices.revoke_device(a.user, revoked.device.id)
      update = %{"app_version" => "2.0.0", "os_version" => "18.0", "model" => "iPad"}

      ids = [other.device.id, Ecto.UUID.generate(), revoked.device.id, "not-a-uuid"]

      for method <- [:put, :delete] do
        bodies =
          for id <- ids do
            conn =
              case method do
                :put -> build_conn() |> authed(a) |> put(~p"/api/v1/devices/#{id}", update)
                :delete -> build_conn() |> authed(a) |> delete(~p"/api/v1/devices/#{id}")
              end

            assert conn.status == 404, "#{method} #{id} should be 404"
            conn.resp_body
          end

        assert bodies |> Enum.uniq() |> length() == 1, "#{method} bodies differ"
      end

      # The foreign device is untouched by the PUT and DELETE attempts above.
      assert %Device{revoked_at: nil} = Repo.get!(Device, other.device.id)
      assert {:ok, _} = Accounts.verify_session(other.token)
    end
  end
end
