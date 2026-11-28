defmodule PingitServerWeb.MeControllerTest do
  use PingitServerWeb.ConnCase, async: true

  import Ecto.Query, only: [from: 2]
  import PingitServerWeb.AuthHelpers

  alias PingitServer.Accounts.UserToken
  alias PingitServer.Repo

  @generic_401 %{
    "error" => %{
      "code" => "unauthorized",
      "message" => "Authentication failed.",
      "details" => %{}
    }
  }

  defp authed(conn, %{token: token, device: device}) do
    conn |> bearer(token) |> put_req_header("x-device-id", device.id)
  end

  test "valid session returns exactly the six user fields", %{conn: conn} do
    session = create_session(%{"email" => "me.user@example.com", "display_name" => "Me"})
    conn = conn |> authed(session) |> get(~p"/api/v1/me")

    assert %{"user" => user} = json_response(conn, 200)

    assert user == %{
             "id" => session.user.id,
             "email" => "me.user@example.com",
             "display_name" => "Me",
             "timezone" => "Europe/Berlin",
             "locale" => "en",
             "reminder_device_id" => nil
           }
  end

  test "uppercase X-Device-Id is accepted", %{conn: conn} do
    session = create_session()

    conn =
      conn
      |> bearer(session.token)
      |> put_req_header("x-device-id", String.upcase(session.device.id))
      |> get(~p"/api/v1/me")

    assert json_response(conn, 200)
  end

  test "missing and invalid sessions return the generic 401", %{conn: conn} do
    assert json_response(get(conn, ~p"/api/v1/me"), 401) == @generic_401

    bad = build_conn() |> bearer("garbage") |> put_req_header("x-device-id", Ecto.UUID.generate())
    assert json_response(get(bad, ~p"/api/v1/me"), 401) == @generic_401
  end

  test "revoked and expired sessions return 401", %{conn: conn} do
    session = create_session()

    Repo.update_all(from(t in UserToken, where: t.user_id == ^session.user.id),
      set: [expires_at: DateTime.add(DateTime.utc_now(), -5, :second)]
    )

    assert json_response(conn |> authed(session) |> get(~p"/api/v1/me"), 401) == @generic_401
  end

  test "missing, malformed and mismatched X-Device-Id return the same 401", %{conn: conn} do
    session = create_session()
    other_device = session_for(session.user).device
    foreign = create_session().device

    responses =
      [
        conn |> bearer(session.token),
        conn |> bearer(session.token) |> put_req_header("x-device-id", "xyz"),
        conn |> bearer(session.token) |> put_req_header("x-device-id", other_device.id),
        conn |> bearer(session.token) |> put_req_header("x-device-id", foreign.id)
      ]
      |> Enum.map(&get(&1, ~p"/api/v1/me"))

    for resp <- responses, do: assert(json_response(resp, 401) == @generic_401)
    assert responses |> Enum.map(& &1.resp_body) |> Enum.uniq() |> length() == 1
  end

  test "a session never returns another user's data", %{conn: conn} do
    a = create_session(%{"email" => "a.user@example.com"})
    b = create_session(%{"email" => "b.user@example.com"})

    conn = conn |> bearer(a.token) |> put_req_header("x-device-id", b.device.id)
    assert json_response(get(conn, ~p"/api/v1/me"), 401) == @generic_401
  end
end
