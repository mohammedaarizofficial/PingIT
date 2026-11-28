defmodule PingitServerWeb.RegisterDisplayNameTest do
  # Records the observed behaviour for a whitespace-only display_name (documented in
  # docs/API_SPEC.md). No validation rule is added for it: Ecto's cast treats a
  # whitespace-only string as empty, so the required check rejects it.
  use PingitServerWeb.ConnCase, async: true

  import PingitServerWeb.AuthHelpers

  alias PingitServer.Accounts.User
  alias PingitServer.Repo

  test "whitespace-only display_name is rejected with 422 keyed under display_name", %{conn: conn} do
    conn = post(conn, ~p"/api/v1/auth/register", register_params(%{"display_name" => "   "}))

    assert %{"error" => %{"code" => "validation_failed", "details" => details}} =
             json_response(conn, 422)

    assert details == %{"display_name" => ["can't be blank"]}
    assert Repo.aggregate(User, :count) == 0
  end
end
