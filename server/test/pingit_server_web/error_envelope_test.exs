defmodule PingitServerWeb.ErrorEnvelopeTest do
  # Leakage and envelope checks for the HTTP layer.
  #
  # Not async: lowers the global Logger level to :debug so that Phoenix request logging
  # (which includes filtered params) is actually captured. Restored in on_exit.
  use PingitServerWeb.ConnCase, async: false

  import ExUnit.CaptureLog
  import PingitServerWeb.AuthHelpers

  alias PingitServerWeb.ErrorJSON

  defp assert_envelope(body, code) do
    assert %{"error" => %{"code" => ^code, "message" => message, "details" => details}} = body
    assert is_binary(message)
    assert is_map(details)
    assert Map.keys(body) == ["error"]
  end

  test "envelope keys for 401, 404, 422 and 500", %{conn: conn} do
    assert_envelope(json_response(get(conn, ~p"/api/v1/me"), 401), "unauthorized")

    not_found = get(build_conn(), "/api/v1/does-not-exist")
    assert_envelope(json_response(not_found, 404), "not_found")

    invalid = post(build_conn(), ~p"/api/v1/auth/register", %{})
    assert_envelope(json_response(invalid, 422), "validation_failed")

    body = ErrorJSON.render("500.json", %{}) |> Jason.encode!() |> Jason.decode!()
    assert_envelope(body, "internal_error")
  end

  describe "error format negotiation" do
    test "unknown /api/v1 path without Accept gets a JSON not_found envelope" do
      conn = get(build_conn(), "/api/v1/does-not-exist")
      assert conn.status == 404
      assert ["application/json" <> _] = get_resp_header(conn, "content-type")
      assert_envelope(Jason.decode!(conn.resp_body), "not_found")
    end

    test "malformed JSON body to login without Accept gets a JSON 400 envelope" do
      {status, headers, body} =
        assert_error_sent 400, fn ->
          build_conn()
          |> put_req_header("content-type", "application/json")
          |> post(~p"/api/v1/auth/login", ~s({"email": "a@b.c", ))
        end

      assert status == 400
      assert {"content-type", "application/json" <> _} = List.keyfind(headers, "content-type", 0)
      assert_envelope(Jason.decode!(body), "bad_request")
      refute body =~ "Jason"
      refute body =~ "Plug"
      refute body =~ "unexpected"
    end

    test "unknown route with Accept: text/html still gets HTML" do
      conn =
        build_conn()
        |> put_req_header("accept", "text/html")
        |> get("/does-not-exist")

      assert conn.status == 404
      assert ["text/html" <> _] = get_resp_header(conn, "content-type")
      refute conn.resp_body =~ ~s("error")
    end

    test "/api/v1 with Accept: text/html is rejected as 406 and rendered as HTML" do
      {status, headers, _body} =
        assert_error_sent 406, fn ->
          build_conn()
          |> put_req_header("accept", "text/html")
          |> get("/api/v1/me")
        end

      assert status == 406
      assert {"content-type", "text/html" <> _} = List.keyfind(headers, "content-type", 0)
    end
  end

  test "health endpoint is unchanged", %{conn: conn} do
    assert json_response(get(conn, "/api/health"), 200) == %{
             "status" => "ok",
             "service" => "PingIT"
           }
  end

  test "responses and logs never contain secrets, SQL or changeset internals" do
    original = Logger.level()
    :ok = Logger.configure(level: :debug)
    on_exit(fn -> Logger.configure(level: original) end)

    n = System.unique_integer([:positive])
    email = "leak.check#{n}@example.com"
    pw = "LEAK-password-#{n}-horse-staple"
    wrong = "LEAK-wrong-#{n}-guess-guess"
    device = device_params()

    {{token, responses}, log} =
      with_log(fn ->
        reg =
          post(
            build_conn(),
            ~p"/api/v1/auth/register",
            register_params(%{"email" => email, "password" => pw})
          )

        dup =
          post(
            build_conn(),
            ~p"/api/v1/auth/register",
            register_params(%{"email" => email, "password" => pw})
          )

        bad =
          post(
            build_conn(),
            ~p"/api/v1/auth/register",
            register_params(%{"email" => email, "password" => "short"})
          )

        bad_login =
          post(build_conn(), ~p"/api/v1/auth/login", %{
            "email" => email,
            "password" => wrong,
            "device" => device
          })

        login =
          post(build_conn(), ~p"/api/v1/auth/login", %{
            "email" => email,
            "password" => pw,
            "device" => device
          })

        %{"token" => token} = Jason.decode!(login.resp_body)

        me =
          build_conn()
          |> bearer(token)
          |> put_req_header("x-device-id", device["id"])
          |> get(~p"/api/v1/me")

        out = build_conn() |> bearer(token) |> delete(~p"/api/v1/auth/session")
        again = build_conn() |> bearer(token) |> delete(~p"/api/v1/auth/session")

        {status, _headers, malformed_body} =
          assert_error_sent 400, fn ->
            build_conn()
            |> put_req_header("content-type", "application/json")
            |> post(~p"/api/v1/auth/register", ~s({"password": "#{pw}", ))
          end

        malformed = %{status: status, resp_body: malformed_body}

        {token, [reg, dup, bad, bad_login, login, me, out, again, malformed]}
      end)

    # Error responses (not the successful login/me bodies, which legitimately carry
    # the token and email) must not contain any secret or internal detail.
    error_bodies =
      for r <- responses, r.status >= 400, do: r.resp_body

    assert error_bodies != []

    for body <- error_bodies do
      refute body =~ pw
      refute body =~ wrong
      refute body =~ token
      refute body =~ email
      refute body =~ "Ecto"
      refute body =~ "%{"
      refute body =~ "SELECT"
      refute body =~ "constraint"
      refute body =~ "changeset"
      refute body =~ "stacktrace"
    end

    # Register responses carry no token, password or email at all.
    for r <- Enum.take(responses, 3) do
      refute r.resp_body =~ email
      refute r.resp_body =~ pw
    end

    assert log =~ "POST" or log =~ "/api/v1"
    refute log =~ pw
    refute log =~ wrong
    refute log =~ token
    refute log =~ email
  end
end
