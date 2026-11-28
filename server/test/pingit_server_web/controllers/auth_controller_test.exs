defmodule PingitServerWeb.AuthControllerTest do
  use PingitServerWeb.ConnCase, async: true

  import Ecto.Query, only: [from: 2]
  import PingitServerWeb.AuthHelpers

  alias PingitServer.Accounts
  alias PingitServer.Accounts.{User, UserToken}
  alias PingitServer.Devices.Device
  alias PingitServer.Repo

  @generic_401 %{
    "error" => %{
      "code" => "unauthorized",
      "message" => "Authentication failed.",
      "details" => %{}
    }
  }

  defp count(schema), do: Repo.aggregate(schema, :count)

  describe "POST /api/v1/auth/register" do
    test "new email returns 202 accepted and creates no session", %{conn: conn} do
      params = register_params()
      conn = post(conn, ~p"/api/v1/auth/register", params)

      assert json_response(conn, 202) == %{"status" => "accepted"}
      assert count(User) == 1
      assert count(UserToken) == 0
      assert count(Device) == 0
      assert {:ok, _} = Accounts.authenticate(params["email"], params["password"])
    end

    test "duplicate email is identical to a new registration", %{conn: conn} do
      params = register_params()
      first = post(conn, ~p"/api/v1/auth/register", params)
      second = post(build_conn(), ~p"/api/v1/auth/register", params)

      assert first.status == second.status
      assert first.resp_body == second.resp_body
      assert count(User) == 1
    end

    test "duplicate email differing only by case is accepted without a second user", %{conn: conn} do
      params = register_params(%{"email" => "Case.Test@Example.com"})
      post(conn, ~p"/api/v1/auth/register", params)

      conn =
        post(build_conn(), ~p"/api/v1/auth/register", %{
          params
          | "email" => "case.test@example.com"
        })

      assert json_response(conn, 202) == %{"status" => "accepted"}
      assert count(User) == 1
    end

    for {field, value} <- [
          {"email", "not-an-email"},
          {"password", "short"},
          {"password", String.duplicate("a", 1025)},
          {"timezone", "Mars/Olympus"},
          {"locale", "xx"},
          {"display_name", String.duplicate("n", 101)},
          {"display_name", "bad\u0000name"}
        ] do
      test "invalid #{field} (#{String.slice(inspect(value), 0, 20)}) returns 422 with field details",
           %{conn: conn} do
        field = unquote(field)
        conn = post(conn, ~p"/api/v1/auth/register", register_params(%{field => unquote(value)}))

        body = json_response(conn, 422)
        assert %{"error" => %{"code" => "validation_failed", "details" => details}} = body
        assert Map.has_key?(details, field)
        assert Enum.all?(details[field], &is_binary/1)
        assert count(User) == 0
        assert count(UserToken) == 0
      end
    end

    test "missing required fields return 422 listing each field (locale defaults to en)", %{
      conn: conn
    } do
      conn = post(conn, ~p"/api/v1/auth/register", %{})

      assert %{"error" => %{"code" => "validation_failed", "details" => details}} =
               json_response(conn, 422)

      assert Enum.sort(Map.keys(details)) ==
               ["display_name", "email", "password", "timezone"]
    end

    test "non-string field types return 422, not 500", %{conn: conn} do
      conn = post(conn, ~p"/api/v1/auth/register", register_params(%{"email" => 123}))
      assert json_response(conn, 422)
    end

    test "malformed JSON returns a controlled JSON 400 envelope", %{conn: conn} do
      {400, headers, body} =
        assert_error_sent 400, fn ->
          conn
          |> put_req_header("content-type", "application/json")
          |> post(~p"/api/v1/auth/register", ~s({"email": "a@b.co", "password": ))
        end

      assert {"content-type", "application/json; charset=utf-8"} in headers

      assert Jason.decode!(body) == %{
               "error" => %{
                 "code" => "bad_request",
                 "message" => "The request is invalid.",
                 "details" => %{}
               }
             }

      assert count(User) == 0
    end

    test "malformed JSON on the login route is also a JSON 400", %{conn: conn} do
      {400, _headers, body} =
        assert_error_sent 400, fn ->
          conn
          |> put_req_header("content-type", "application/json")
          |> post(~p"/api/v1/auth/login", "{")
        end

      assert %{"error" => %{"code" => "bad_request"}} = Jason.decode!(body)
    end

    test "unexpected JSON array body returns 422", %{conn: conn} do
      conn =
        conn
        |> put_req_header("content-type", "application/json")
        |> post(~p"/api/v1/auth/register", "[1,2,3]")

      assert json_response(conn, 422)
    end
  end

  describe "POST /api/v1/auth/login" do
    setup do
      user = create_user(%{"email" => "login.user@example.com"})
      {:ok, user: user}
    end

    defp login_body(overrides \\ %{}) do
      Map.merge(
        %{
          "email" => "login.user@example.com",
          "password" => password(),
          "device" => device_params()
        },
        overrides
      )
    end

    test "success returns token, expires_at and the six-field user", %{conn: conn, user: user} do
      body = login_body()
      conn = post(conn, ~p"/api/v1/auth/login", body)

      assert %{"token" => token, "expires_at" => expires_at, "user" => user_json} =
               json_response(conn, 200)

      assert is_binary(token)
      assert {:ok, _, _} = DateTime.from_iso8601(expires_at)

      assert Enum.sort(Map.keys(user_json)) ==
               ~w(display_name email id locale reminder_device_id timezone)

      assert user_json["id"] == user.id
      assert user_json["reminder_device_id"] == nil
      assert {:ok, %{user: %{id: id}}} = Accounts.verify_session(token)
      assert id == user.id
    end

    test "unknown email and wrong password are identical", %{conn: conn} do
      unknown = post(conn, ~p"/api/v1/auth/login", login_body(%{"email" => "nobody@example.com"}))

      wrong =
        post(
          build_conn(),
          ~p"/api/v1/auth/login",
          login_body(%{"password" => "wrong password!!"})
        )

      assert json_response(unknown, 401) == @generic_401
      assert unknown.status == wrong.status
      assert unknown.resp_body == wrong.resp_body
      assert count(Device) == 0
      assert count(UserToken) == 0
    end

    test "failed credentials never claim the device", %{conn: conn} do
      post(conn, ~p"/api/v1/auth/login", login_body(%{"password" => "wrong password!!"}))
      assert count(Device) == 0
    end

    for {name, key} <- [{"email", "email"}, {"password", "password"}, {"device", "device"}] do
      test "missing #{name} returns 422", %{conn: conn} do
        body = Map.delete(login_body(), unquote(key))
        conn = post(conn, ~p"/api/v1/auth/login", body)

        assert %{"error" => %{"code" => "validation_failed", "details" => details}} =
                 json_response(conn, 422)

        assert Map.keys(details) == [unquote(key)]
      end
    end

    test "malformed field shapes return 422", %{conn: conn} do
      for overrides <- [
            %{"email" => 5},
            %{"password" => ["x"]},
            %{"device" => "ios"},
            %{"device" => [1]},
            %{"email" => nil}
          ] do
        conn = post(conn, ~p"/api/v1/auth/login", login_body(overrides))
        assert %{"error" => %{"code" => "validation_failed"}} = json_response(conn, 422)
      end
    end

    test "invalid device attributes with correct credentials return 422 field details",
         %{conn: conn} do
      conn =
        post(conn, ~p"/api/v1/auth/login", login_body(%{"device" => %{"id" => "nope"}}))

      assert %{"error" => %{"details" => details}} = json_response(conn, 422)
      assert Map.has_key?(details, "id")
      assert count(UserToken) == 0
    end

    test "device owned by another user returns generic 422 and is not reassigned",
         %{conn: conn} do
      other = create_session()

      conn =
        post(
          conn,
          ~p"/api/v1/auth/login",
          login_body(%{"device" => %{device_params() | "id" => other.device.id}})
        )

      assert %{"error" => %{"code" => "validation_failed", "details" => %{}}} =
               json_response(conn, 422)

      assert Repo.get!(Device, other.device.id).user_id == other.user.id
      assert Accounts.verify_session(other.token) |> elem(0) == :ok
    end

    test "revoked device returns generic 422 and stays revoked", %{conn: conn, user: user} do
      %{device: device} = session_for(user)

      Repo.update_all(from(d in Device, where: d.id == ^device.id),
        set: [revoked_at: DateTime.utc_now()]
      )

      body = login_body(%{"device" => %{device_params() | "id" => device.id}})
      conn = post(conn, ~p"/api/v1/auth/login", body)

      assert %{"error" => %{"code" => "validation_failed", "details" => %{}}} =
               json_response(conn, 422)

      assert Repo.get!(Device, device.id).revoked_at
    end

    test "platform mismatch on an existing device returns generic 422", %{conn: conn, user: user} do
      %{device: device} = session_for(user)

      body =
        login_body(%{"device" => %{device_params() | "id" => device.id, "platform" => "android"}})

      conn = post(conn, ~p"/api/v1/auth/login", body)

      assert %{"error" => %{"code" => "validation_failed", "details" => %{}}} =
               json_response(conn, 422)

      assert Repo.get!(Device, device.id).platform == "ios"
    end

    test "existing session stays valid after a failed login", %{conn: conn, user: user} do
      %{token: token, device: device} = session_for(user)

      body =
        login_body(%{
          "password" => "wrong password!!",
          "device" => %{device_params() | "id" => device.id}
        })

      assert json_response(post(conn, ~p"/api/v1/auth/login", body), 401)
      assert {:ok, _} = Accounts.verify_session(token)
    end

    test "re-login on the same device replaces the previous session", %{conn: conn, user: user} do
      %{token: old, device: device} = session_for(user)
      body = login_body(%{"device" => %{device_params() | "id" => device.id}})
      conn = post(conn, ~p"/api/v1/auth/login", body)

      assert %{"token" => new} = json_response(conn, 200)
      assert {:ok, _} = Accounts.verify_session(new)
      assert {:error, :unauthorized} = Accounts.verify_session(old)
    end
  end

  describe "DELETE /api/v1/auth/session" do
    test "returns 204 with an empty body and the token is unusable afterwards", %{conn: conn} do
      %{token: token} = create_session()
      conn = conn |> bearer(token) |> delete(~p"/api/v1/auth/session")

      assert response(conn, 204) == ""
      assert {:error, :unauthorized} = Accounts.verify_session(token)
    end

    test "does not require X-Device-Id", %{conn: conn} do
      %{token: token} = create_session()
      conn = conn |> bearer(token) |> delete(~p"/api/v1/auth/session")
      assert response(conn, 204)
    end

    test "a repeated call returns 401", %{conn: conn} do
      %{token: token} = create_session()
      assert conn |> bearer(token) |> delete(~p"/api/v1/auth/session") |> response(204)

      again = build_conn() |> bearer(token) |> delete(~p"/api/v1/auth/session")
      assert json_response(again, 401) == @generic_401
    end

    test "missing and invalid tokens return 401", %{conn: conn} do
      assert json_response(delete(conn, ~p"/api/v1/auth/session"), 401) == @generic_401

      bad = build_conn() |> bearer("garbage") |> delete(~p"/api/v1/auth/session")
      assert json_response(bad, 401) == @generic_401
    end

    test "another device's session stays valid", %{conn: conn} do
      %{user: user, token: token_a} = create_session()
      %{token: token_b} = session_for(user)

      assert conn |> bearer(token_a) |> delete(~p"/api/v1/auth/session") |> response(204)
      assert {:ok, _} = Accounts.verify_session(token_b)
    end
  end
end
