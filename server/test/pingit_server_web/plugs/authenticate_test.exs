defmodule PingitServerWeb.Plugs.AuthenticateTest do
  use PingitServerWeb.ConnCase, async: true

  import Ecto.Query, only: [from: 2]
  import PingitServerWeb.AuthHelpers

  alias PingitServer.Accounts.{Token, User, UserToken}
  alias PingitServer.Devices.Device
  alias PingitServer.Repo
  alias PingitServerWeb.Plugs.Authenticate

  @generic %{
    "error" => %{
      "code" => "unauthorized",
      "message" => "Authentication failed.",
      "details" => %{}
    }
  }

  defp call(conn), do: Authenticate.call(conn, Authenticate.init([]))

  defp assert_generic_401(conn) do
    assert conn.halted
    assert conn.status == 401
    assert Jason.decode!(conn.resp_body) == @generic
  end

  test "valid token assigns user, token record and halts nothing" do
    %{user: user, device: device, token: token} = create_session()
    conn = build_conn() |> bearer(token) |> call()

    refute conn.halted
    assert conn.assigns.current_user.id == user.id
    assert conn.assigns.current_token.device_id == device.id
  end

  for scheme <- ["Bearer", "bearer", "BEARER", "bEaReR"] do
    test "scheme #{scheme} is accepted case-insensitively" do
      %{user: user, token: token} = create_session()

      conn =
        build_conn() |> put_req_header("authorization", "#{unquote(scheme)} " <> token) |> call()

      refute conn.halted
      assert conn.assigns.current_user.id == user.id
      assert conn.assigns.bearer_token == token
      assert conn.assigns.current_token
    end
  end

  test "extra spaces around the token are rejected" do
    %{token: token} = create_session()

    for value <- [
          "Bearer  " <> token,
          "bearer   " <> token,
          "Bearer " <> token <> " ",
          "Bearer	" <> token
        ] do
      assert_generic_401(build_conn() |> put_req_header("authorization", value) |> call())
    end
  end

  test "empty token after any scheme casing" do
    for value <- ["Bearer ", "bearer ", "BEARER ", "Bearer"] do
      assert_generic_401(build_conn() |> put_req_header("authorization", value) |> call())
    end
  end

  test "missing header" do
    assert_generic_401(call(build_conn()))
  end

  test "Basic scheme" do
    %{token: token} = create_session()
    conn = build_conn() |> put_req_header("authorization", "Basic " <> token) |> call()
    assert_generic_401(conn)
  end

  test "bare token without scheme and empty bearer value" do
    %{token: token} = create_session()
    assert_generic_401(build_conn() |> put_req_header("authorization", token) |> call())
    assert_generic_401(build_conn() |> put_req_header("authorization", "Bearer ") |> call())
  end

  test "duplicate authorization headers are rejected even if one is valid" do
    %{token: token} = create_session()

    conn = %{
      build_conn()
      | req_headers: [
          {"authorization", "Bearer " <> token},
          {"authorization", "Bearer " <> token}
        ]
    }

    assert_generic_401(call(conn))
  end

  test "malformed token" do
    assert_generic_401(build_conn() |> bearer("not-a-token") |> call())
    assert_generic_401(build_conn() |> bearer("a b c") |> call())
  end

  test "unknown but well-formed token" do
    assert_generic_401(build_conn() |> bearer(Token.encode(Token.generate())) |> call())
  end

  test "expired token" do
    %{token: token, user: user} = create_session()
    past = DateTime.add(DateTime.utc_now(), -60, :second)
    Repo.update_all(from(t in UserToken, where: t.user_id == ^user.id), set: [expires_at: past])

    assert_generic_401(build_conn() |> bearer(token) |> call())
  end

  test "revoked token" do
    %{token: token, user: user} = create_session()

    Repo.update_all(from(t in UserToken, where: t.user_id == ^user.id),
      set: [revoked_at: DateTime.utc_now()]
    )

    assert_generic_401(build_conn() |> bearer(token) |> call())
  end

  test "revoked device" do
    %{token: token, device: device} = create_session()

    # A valid revoked tombstone: every scrubbed field is cleared with revoked_at, as
    # devices_tombstone_scrub_check requires. Setting revoked_at alone would be rejected.
    Repo.update_all(from(d in Device, where: d.id == ^device.id),
      set: [
        revoked_at: DateTime.utc_now(),
        app_version: nil,
        os_version: nil,
        model: nil,
        push_token: nil,
        last_seen_at: nil,
        last_planner_run_at: nil,
        capabilities: %{},
        planned_region_count: 0,
        updated_at: nil
      ]
    )

    assert_generic_401(build_conn() |> bearer(token) |> call())
  end

  test "deleted user" do
    %{token: token, user: user} = create_session()
    Repo.delete_all(from(u in User, where: u.id == ^user.id))

    assert_generic_401(build_conn() |> bearer(token) |> call())
  end
end
