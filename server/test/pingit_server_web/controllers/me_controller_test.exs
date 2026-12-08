defmodule PingitServerWeb.MeControllerTest do
  use PingitServerWeb.ConnCase, async: true

  import Ecto.Query, only: [from: 2]
  import PingitServerWeb.AuthHelpers

  alias PingitServer.Accounts.{Token, User, UserToken}
  alias PingitServer.Devices.DeviceOwnership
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

  # Failed authentication must be read-only: an expired session rejected by /me keeps its row,
  # its expiry, its (unset) revocation and its ownership exactly as they were.
  test "an expired session rejected by /me is not revoked, changed or its ownership released", %{
    conn: conn
  } do
    session = create_session()
    {:ok, raw} = Token.decode(session.token)
    hash = Token.hash(raw)

    past = DateTime.utc_now() |> DateTime.add(-3600, :second) |> DateTime.truncate(:microsecond)
    Repo.update_all(from(t in UserToken, where: t.token_hash == ^hash), set: [expires_at: past])

    before_row = Repo.one!(from t in UserToken, where: t.token_hash == ^hash)
    before_own = Repo.get!(DeviceOwnership, before_row.ownership_id)

    assert before_row.revoked_at == nil
    assert before_own.released_at == nil
    assert before_own.release_reason == nil

    assert json_response(conn |> authed(session) |> get(~p"/api/v1/me"), 401) == @generic_401

    after_row = Repo.one!(from t in UserToken, where: t.token_hash == ^hash)
    assert after_row.id == before_row.id
    assert DateTime.compare(after_row.expires_at, before_row.expires_at) == :eq
    assert DateTime.compare(after_row.expires_at, past) == :eq
    assert after_row.revoked_at == nil
    assert after_row.ownership_id == before_row.ownership_id

    after_own = Repo.get!(DeviceOwnership, before_row.ownership_id)
    assert after_own.released_at == nil
    assert after_own.release_reason == nil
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

  describe "PATCH /api/v1/me (profile update)" do
    @six_fields ~w(email display_name id locale reminder_device_id timezone)

    test "updates display_name", %{conn: conn} do
      session = create_session()
      conn = conn |> authed(session) |> patch(~p"/api/v1/me", %{"display_name" => "New Name"})

      assert %{"user" => user} = json_response(conn, 200)
      assert user["display_name"] == "New Name"
      assert Repo.get!(User, session.user.id).display_name == "New Name"
    end

    test "updates timezone", %{conn: conn} do
      session = create_session()
      conn = conn |> authed(session) |> patch(~p"/api/v1/me", %{"timezone" => "Europe/Paris"})

      assert json_response(conn, 200)["user"]["timezone"] == "Europe/Paris"
      assert Repo.get!(User, session.user.id).timezone == "Europe/Paris"
    end

    test "accepts the supported locale", %{conn: conn} do
      session = create_session()
      conn = conn |> authed(session) |> patch(~p"/api/v1/me", %{"locale" => "en"})

      assert json_response(conn, 200)["user"]["locale"] == "en"
    end

    test "updates several allowed fields together", %{conn: conn} do
      session = create_session()

      conn =
        conn
        |> authed(session)
        |> patch(~p"/api/v1/me", %{
          "display_name" => "Both Changed",
          "timezone" => "Asia/Tokyo",
          "locale" => "en"
        })

      assert %{"user" => user} = json_response(conn, 200)
      assert user["display_name"] == "Both Changed"
      assert user["timezone"] == "Asia/Tokyo"
    end

    test "an empty body is a no-op that returns the current user", %{conn: conn} do
      session = create_session(%{"display_name" => "Unchanged"})
      before = Repo.get!(User, session.user.id)

      conn = conn |> authed(session) |> patch(~p"/api/v1/me", %{})

      assert json_response(conn, 200)["user"]["display_name"] == "Unchanged"
      assert Repo.get!(User, session.user.id).updated_at == before.updated_at
    end

    test "rejects an invalid display name and changes nothing", %{conn: conn} do
      session = create_session(%{"display_name" => "Keep Me"})
      long = String.duplicate("a", 101)

      for bad <- [long, "bad\u0007name", ""] do
        conn = conn |> authed(session) |> patch(~p"/api/v1/me", %{"display_name" => bad})

        assert %{"error" => %{"code" => "validation_failed", "details" => details}} =
                 json_response(conn, 422)

        assert Map.has_key?(details, "display_name")
      end

      assert Repo.get!(User, session.user.id).display_name == "Keep Me"
    end

    test "rejects an invalid timezone", %{conn: conn} do
      session = create_session()
      conn = conn |> authed(session) |> patch(~p"/api/v1/me", %{"timezone" => "Not/AZone"})

      assert %{"error" => %{"details" => details}} = json_response(conn, 422)
      assert Map.has_key?(details, "timezone")
    end

    test "rejects an unsupported locale", %{conn: conn} do
      session = create_session()
      conn = conn |> authed(session) |> patch(~p"/api/v1/me", %{"locale" => "fr"})

      assert %{"error" => %{"details" => details}} = json_response(conn, 422)
      assert Map.has_key?(details, "locale")
    end

    test "restricted fields are rejected on their own names and nothing changes", %{conn: conn} do
      session = create_session(%{"display_name" => "Stable"})
      before = Repo.get!(User, session.user.id)

      body = %{
        "email" => "hijack@example.com",
        "settings" => %{"quiet" => true},
        "hashed_password" => "$argon2id$v=19$m=65536,t=3,p=4$x$y",
        "reminder_device_id" => Ecto.UUID.generate(),
        "confirmed_at" => "2026-01-01T00:00:00Z",
        "user_id" => Ecto.UUID.generate()
      }

      conn = conn |> authed(session) |> patch(~p"/api/v1/me", body)
      assert %{"error" => %{"details" => details}} = json_response(conn, 422)

      for key <- ~w(email settings hashed_password reminder_device_id confirmed_at user_id) do
        assert Map.has_key?(details, key), "expected a field error for #{key}"
      end

      after_user = Repo.get!(User, session.user.id)
      assert after_user.email == before.email
      assert after_user.settings == before.settings
      assert after_user.hashed_password == before.hashed_password
      assert reminder_device_id(after_user) == reminder_device_id(before)
      assert after_user.display_name == "Stable"
    end

    test "unknown fields are rejected under fields and never echoed", %{conn: conn} do
      session = create_session()
      secret = "secret-value-#{System.unique_integer([:positive])}"

      conn =
        conn
        |> authed(session)
        |> patch(~p"/api/v1/me", %{"nickname" => secret, "display_name" => "Ok"})

      body = json_response(conn, 422)
      assert Map.has_key?(body["error"]["details"], "fields")
      refute conn.resp_body =~ secret
      refute conn.resp_body =~ "nickname"
      assert Repo.get!(User, session.user.id).display_name != "Ok"
    end

    test "a request without authentication returns the generic 401", %{conn: conn} do
      conn = patch(conn, ~p"/api/v1/me", %{"display_name" => "Anonymous"})
      assert json_response(conn, 401) == @generic_401
    end

    test "a successful response exposes only the six user fields", %{conn: conn} do
      session = create_session()
      conn = conn |> authed(session) |> patch(~p"/api/v1/me", %{"display_name" => "Private"})

      user = json_response(conn, 200)["user"]
      assert user |> Map.keys() |> Enum.sort() == Enum.sort(@six_fields)
      refute Map.has_key?(user, "hashed_password")
      refute Map.has_key?(user, "settings")
    end

    test "a mixed valid and invalid request changes nothing", %{conn: conn} do
      session = create_session(%{"display_name" => "Before"})

      conn =
        conn
        |> authed(session)
        |> patch(~p"/api/v1/me", %{"display_name" => "After", "timezone" => "Nowhere/Land"})

      assert json_response(conn, 422)
      assert Repo.get!(User, session.user.id).display_name == "Before"
    end
  end

  test "a session never returns another user's data", %{conn: conn} do
    a = create_session(%{"email" => "a.user@example.com"})
    b = create_session(%{"email" => "b.user@example.com"})

    conn = conn |> bearer(a.token) |> put_req_header("x-device-id", b.device.id)
    assert json_response(get(conn, ~p"/api/v1/me"), 401) == @generic_401
  end
end
