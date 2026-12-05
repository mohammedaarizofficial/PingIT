defmodule PingitServerWeb.ReminderDeviceTest do
  # M1-F S7: PUT /api/v1/me/reminder-device. The device must be an active device of the caller.
  # Foreign, missing and revoked devices return one 404 body. The body accepts only device_id.
  use PingitServerWeb.ConnCase, async: true

  import PingitServerWeb.AuthHelpers

  alias PingitServer.Accounts.User
  alias PingitServer.Devices
  alias PingitServer.Repo

  defp authed(conn, %{token: token, device: device}) do
    conn |> bearer(token) |> put_req_header("x-device-id", device.id)
  end

  defp designation(user_id), do: Repo.get!(User, user_id).reminder_device_id

  test "designates the caller's active device and returns the user", %{conn: conn} do
    a = create_session()
    conn = conn |> authed(a) |> put(~p"/api/v1/me/reminder-device", %{"device_id" => a.device.id})

    assert %{"user" => user} = json_response(conn, 200)
    assert user["id"] == a.user.id
    assert user["reminder_device_id"] == a.device.id

    assert user |> Map.keys() |> Enum.sort() ==
             ~w(display_name email id locale reminder_device_id timezone)

    assert designation(a.user.id) == a.device.id
  end

  test "foreign, missing and revoked devices return identical 404 bodies and change nothing" do
    a = create_session()
    other = create_session()
    revoked = session_for(a.user)
    {:ok, :revoked} = Devices.revoke_device(a.user, revoked.device.id)

    bodies =
      for id <- [other.device.id, Ecto.UUID.generate(), revoked.device.id] do
        conn =
          build_conn() |> authed(a) |> put(~p"/api/v1/me/reminder-device", %{"device_id" => id})

        assert conn.status == 404
        conn.resp_body
      end

    assert bodies |> Enum.uniq() |> length() == 1
    assert designation(a.user.id) == nil
  end

  test "null, missing, malformed and extra keys return 422 and change nothing" do
    a = create_session()

    for body <- [
          %{"device_id" => nil},
          %{},
          %{"device_id" => "not-a-uuid"},
          %{"device_id" => a.device.id, "user_id" => Ecto.UUID.generate()}
        ] do
      conn = build_conn() |> authed(a) |> put(~p"/api/v1/me/reminder-device", body)
      assert %{"error" => %{"code" => "validation_failed"}} = json_response(conn, 422)
    end

    assert designation(a.user.id) == nil
  end

  test "an unauthenticated request returns the generic 401", %{conn: conn} do
    a = create_session()
    conn = put(conn, ~p"/api/v1/me/reminder-device", %{"device_id" => a.device.id})
    assert json_response(conn, 401)["error"]["code"] == "unauthorized"
  end
end
