defmodule PingitServerWeb.Plugs.RequireDeviceTest do
  use PingitServerWeb.ConnCase, async: true

  import PingitServerWeb.AuthHelpers

  alias PingitServerWeb.Plugs.{Authenticate, RequireDevice}

  defp run(session, header_value) do
    conn = build_conn() |> bearer(session.token)
    conn = if header_value, do: put_req_header(conn, "x-device-id", header_value), else: conn

    conn
    |> Authenticate.call(Authenticate.init([]))
    |> RequireDevice.call(RequireDevice.init([]))
  end

  defp generic_body(conn) do
    assert conn.halted
    assert conn.status == 401
    conn.resp_body
  end

  test "matching device id passes, case-insensitively" do
    session = create_session()
    refute run(session, session.device.id).halted
    refute run(session, String.upcase(session.device.id)).halted
  end

  test "missing, malformed, other-device and other-user headers share one generic body" do
    session = create_session()
    same_user_other = session_for(session.user)
    other_user = create_session()

    bodies =
      [
        run(session, nil),
        run(session, "not-a-uuid"),
        run(session, ""),
        run(session, same_user_other.device.id),
        run(session, other_user.device.id)
      ]
      |> Enum.map(&generic_body/1)

    assert [body] = Enum.uniq(bodies)
    assert %{"error" => %{"code" => "unauthorized", "details" => %{}}} = Jason.decode!(body)
  end

  test "duplicate X-Device-Id headers are rejected" do
    session = create_session()
    id = session.device.id

    conn =
      %{
        build_conn()
        | req_headers: [
            {"authorization", "Bearer " <> session.token},
            {"x-device-id", id},
            {"x-device-id", id}
          ]
      }
      |> Authenticate.call([])
      |> RequireDevice.call([])

    generic_body(conn)
  end

  test "without an authenticated token it halts with 401" do
    conn = build_conn() |> put_req_header("x-device-id", Ecto.UUID.generate())
    generic_body(RequireDevice.call(conn, []))
  end
end
