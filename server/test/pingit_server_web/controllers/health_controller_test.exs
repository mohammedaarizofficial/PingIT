defmodule PingitServerWeb.HealthControllerTest do
  use PingitServerWeb.ConnCase

  test "GET /api/health returns liveness JSON", %{conn: conn} do
    conn = get(conn, ~p"/api/health")

    assert conn.status == 200
    assert [content_type] = get_resp_header(conn, "content-type")
    assert content_type =~ "application/json"

    body = json_response(conn, 200)
    assert body == %{"status" => "ok", "service" => "PingIT"}
    assert Map.keys(body) |> Enum.sort() == ["service", "status"]
  end

  test "GET /api/health works without authentication or accept header", %{conn: conn} do
    conn = get(conn, "/api/health")
    assert json_response(conn, 200)["status"] == "ok"
  end
end
