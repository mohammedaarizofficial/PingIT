defmodule PingitServerWeb.PageControllerTest do
  use PingitServerWeb.ConnCase

  test "GET /", %{conn: conn} do
    conn = get(conn, ~p"/")
    assert html_response(conn, 200) =~ "Mohammed Aariz"
  end
end
