defmodule PingitServerWeb.ApiContractTest do
  # Checks real responses against the response declared in PingitServerWeb.ApiSpec for the
  # same operation and status. A status that is not documented for an operation fails.
  #
  # Not async: the 429/503 cases override the global rate limiter configuration.
  use PingitServerWeb.ConnCase, async: false

  import Ecto.Query, only: [from: 2]
  import OpenApiSpex.TestAssertions, only: [assert_raw_schema: 3]
  import PingitServerWeb.AuthHelpers

  alias OpenApiSpex.Reference
  alias PingitServer.Devices.Device
  alias PingitServer.Infra.RateLimiter
  alias PingitServer.Repo
  alias PingitServerWeb.ApiSpec

  @limiter_key PingitServer.Infra.RateLimiter

  setup_all do
    %{spec: ApiSpec.spec()}
  end

  # -- Contract helpers ------------------------------------------------------------

  defp documented_response(spec, method, path, status) do
    operation = Map.fetch!(spec.paths[path], method)

    response =
      Map.get(operation.responses, status) ||
        flunk("#{method} #{path} does not document status #{status}")

    case response do
      %Reference{} = ref -> Reference.resolve_response(ref, spec.components.responses)
      response -> response
    end
  end

  # Asserts the status, the JSON body schema and the declared headers of `conn`.
  defp assert_contract(conn, spec, method, path) do
    response = documented_response(spec, method, path, conn.status)

    case response.content do
      content when content in [nil, %{}] ->
        assert conn.resp_body == ""

      %{"application/json" => %{schema: schema}} ->
        assert ["application/json" <> _] = get_resp_header(conn, "content-type")
        assert_raw_schema(Jason.decode!(conn.resp_body), schema, spec)
    end

    for {name, header} <- response.headers || %{} do
      if header.required, do: assert([_] = get_resp_header(conn, String.downcase(name)))
    end

    conn
  end

  defp assert_error(conn, status, code) do
    assert %{"error" => %{"code" => ^code, "details" => details}} = json_response(conn, status)
    assert is_map(details)
    conn
  end

  defp login_body(user_email, overrides \\ %{}) do
    Map.merge(
      %{"email" => user_email, "password" => password(), "device" => device_params()},
      overrides
    )
  end

  defp authed(conn, %{token: token, device: device}) do
    conn |> bearer(token) |> put_req_header("x-device-id", device.id)
  end

  defp retry_after(conn) do
    assert [value] = get_resp_header(conn, "retry-after")
    assert {n, ""} = Integer.parse(value)
    assert n >= 1
    n
  end

  # -- Success and client errors ---------------------------------------------------

  test "GET /api/health 200 matches Health", %{conn: conn, spec: spec} do
    conn = get(conn, ~p"/api/health")
    assert_contract(conn, spec, :get, "/api/health")
    assert json_response(conn, 200) == %{"status" => "ok", "service" => "PingIT"}
  end

  describe "password reset (M1-F S4)" do
    test "forgot 202 matches ForgotAccepted and has the fixed body", %{conn: conn, spec: spec} do
      email = "contract-forgot-#{System.unique_integer([:positive])}@example.test"
      conn = post(conn, ~p"/api/v1/auth/password/forgot", %{"email" => email})

      assert_contract(conn, spec, :post, "/api/v1/auth/password/forgot")
      assert json_response(conn, 202) == %{"status" => "accepted"}
    end

    test "forgot 422 matches ErrorEnvelope keyed by email", %{conn: conn, spec: spec} do
      conn = post(conn, ~p"/api/v1/auth/password/forgot", %{"email" => "not-an-address"})

      assert_contract(conn, spec, :post, "/api/v1/auth/password/forgot")
      assert_error(conn, 422, "validation_failed")
      assert %{"error" => %{"details" => %{"email" => _}}} = json_response(conn, 422)
    end

    test "reset 204 matches the documented response with no body", %{conn: conn, spec: spec} do
      email = "contract-reset-#{System.unique_integer([:positive])}@example.test"

      {:ok, :accepted} =
        PingitServer.Accounts.register_user(%{
          email: email,
          password: "correct horse battery",
          display_name: "Contract",
          timezone: "Etc/UTC",
          locale: "en"
        })

      user = Repo.get_by!(PingitServer.Accounts.User, email: email)
      {:ok, %{token: token}} = PingitServer.Accounts.create_password_reset_token(user.id, email)

      conn =
        post(conn, ~p"/api/v1/auth/password/reset", %{
          "token" => token,
          "password" => "a brand new passphrase"
        })

      assert_contract(conn, spec, :post, "/api/v1/auth/password/reset")
      assert conn.status == 204
      assert conn.resp_body == ""
    end

    test "reset 422 matches ErrorEnvelope with the generic token detail", %{
      conn: conn,
      spec: spec
    } do
      conn =
        post(conn, ~p"/api/v1/auth/password/reset", %{
          "token" => "not-a-real-token",
          "password" => "a brand new passphrase"
        })

      assert_contract(conn, spec, :post, "/api/v1/auth/password/reset")
      assert_error(conn, 422, "validation_failed")

      assert %{"error" => %{"details" => %{"token" => ["is invalid or has expired"]}}} =
               json_response(conn, 422)
    end
  end

  describe "register" do
    test "202 for a new email and an identical 202 for a duplicate", %{conn: conn, spec: spec} do
      params = register_params()

      first = conn |> post(~p"/api/v1/auth/register", params)
      second = build_conn() |> post(~p"/api/v1/auth/register", params)

      assert_contract(first, spec, :post, "/api/v1/auth/register")
      assert_contract(second, spec, :post, "/api/v1/auth/register")
      assert first.status == 202
      assert second.status == first.status
      assert second.resp_body == first.resp_body
      assert json_response(first, 202) == %{"status" => "accepted"}
    end

    test "422 matches ErrorEnvelope with details keyed by field", %{conn: conn, spec: spec} do
      conn = post(conn, ~p"/api/v1/auth/register", register_params(%{"password" => "short"}))
      assert_contract(conn, spec, :post, "/api/v1/auth/register")
      assert_error(conn, 422, "validation_failed")
      assert %{"error" => %{"details" => %{"password" => [_ | _]}}} = json_response(conn, 422)
    end

    test "400 for malformed JSON matches ErrorEnvelope", %{conn: conn, spec: spec} do
      {400, headers, body} =
        assert_error_sent 400, fn ->
          conn
          |> put_req_header("content-type", "application/json")
          |> post(~p"/api/v1/auth/register", ~s({"email": ))
        end

      conn = %{conn | status: 400, resp_body: body, resp_headers: headers}
      assert_contract(conn, spec, :post, "/api/v1/auth/register")
      assert %{"error" => %{"code" => "bad_request", "details" => %{}}} = Jason.decode!(body)
    end
  end

  describe "login" do
    setup do
      %{user: create_user(%{"email" => "contract.user@example.com"})}
    end

    test "200 matches Session", %{conn: conn, spec: spec, user: user} do
      conn = post(conn, ~p"/api/v1/auth/login", login_body(user.email))
      assert_contract(conn, spec, :post, "/api/v1/auth/login")

      assert %{"token" => token, "expires_at" => expires_at, "user" => user_json} =
               json_response(conn, 200)

      assert token =~ ~r/\A[A-Za-z0-9_-]{43}\z/
      assert {:ok, _, 0} = DateTime.from_iso8601(expires_at)

      assert Map.keys(user_json) |> Enum.sort() ==
               ~w(display_name email id locale reminder_device_id timezone)
    end

    test "401 is generic for unknown email, wrong password, malformed email and oversized password",
         %{spec: spec, user: user} do
      bodies = [
        login_body("nobody@example.com"),
        login_body(user.email, %{"password" => "wrong password here"}),
        login_body("not-an-email"),
        login_body(user.email, %{"password" => String.duplicate("a", 2000)})
      ]

      responses =
        for body <- bodies do
          resp = post(build_conn(), ~p"/api/v1/auth/login", body)
          assert_contract(resp, spec, :post, "/api/v1/auth/login")
          assert_error(resp, 401, "unauthorized")
          assert json_response(resp, 401)["error"]["details"] == %{}
          resp.resp_body
        end

      assert length(Enum.uniq(responses)) == 1
    end

    test "422 for a device owned by another user returns details {}", %{
      conn: conn,
      spec: spec,
      user: user
    } do
      other = create_session()
      body = login_body(user.email, %{"device" => device_params(%{"id" => other.device.id})})

      conn = post(conn, ~p"/api/v1/auth/login", body)
      assert_contract(conn, spec, :post, "/api/v1/auth/login")
      assert_error(conn, 422, "validation_failed")
      assert json_response(conn, 422)["error"]["details"] == %{}
    end

    test "422 for a revoked device returns details {}", %{spec: spec, user: user} do
      %{device: device} = session_for(user)

      # A valid revoked tombstone: every scrubbed field is cleared with revoked_at, as
      # devices_tombstone_scrub_check requires. Setting revoked_at alone would be rejected.
      Repo.update_all(
        from(d in Device, where: d.id == ^device.id),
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

      body = login_body(user.email, %{"device" => device_params(%{"id" => device.id})})
      conn = post(build_conn(), ~p"/api/v1/auth/login", body)
      assert_contract(conn, spec, :post, "/api/v1/auth/login")
      assert_error(conn, 422, "validation_failed")
      assert json_response(conn, 422)["error"]["details"] == %{}
    end

    test "422 for invalid device attributes is keyed by flat device field names",
         %{conn: conn, spec: spec, user: user} do
      body = login_body(user.email, %{"device" => %{"id" => "nope", "platform" => "windows"}})
      conn = post(conn, ~p"/api/v1/auth/login", body)
      assert_contract(conn, spec, :post, "/api/v1/auth/login")

      assert %{"error" => %{"details" => details}} = json_response(conn, 422)
      assert Map.has_key?(details, "id")
      assert Map.has_key?(details, "platform")
    end

    test "422 for a missing device", %{conn: conn, spec: spec, user: user} do
      conn = post(conn, ~p"/api/v1/auth/login", Map.delete(login_body(user.email), "device"))
      assert_contract(conn, spec, :post, "/api/v1/auth/login")
      assert %{"error" => %{"details" => %{"device" => [_]}}} = json_response(conn, 422)
    end
  end

  describe "logout" do
    test "204 has an empty body and needs no X-Device-Id", %{conn: conn, spec: spec} do
      %{token: token} = create_session()
      conn = conn |> bearer(token) |> delete(~p"/api/v1/auth/session")
      assert_contract(conn, spec, :delete, "/api/v1/auth/session")
      assert response(conn, 204) == ""
    end

    test "401 matches ErrorEnvelope", %{conn: conn, spec: spec} do
      conn = delete(conn, ~p"/api/v1/auth/session")
      assert_contract(conn, spec, :delete, "/api/v1/auth/session")
      assert_error(conn, 401, "unauthorized")
    end
  end

  describe "me" do
    test "200 matches MeResponse with exactly six user fields", %{conn: conn, spec: spec} do
      session = create_session()
      conn = conn |> authed(session) |> get(~p"/api/v1/me")
      assert_contract(conn, spec, :get, "/api/v1/me")

      assert %{"user" => user} = json_response(conn, 200)

      assert Map.keys(user) |> Enum.sort() ==
               ~w(display_name email id locale reminder_device_id timezone)
    end

    test "401 for missing token, and for a missing or mismatched X-Device-Id use one body",
         %{conn: conn, spec: spec} do
      session = create_session()

      bodies =
        for conn <- [
              conn,
              build_conn() |> bearer(session.token),
              build_conn()
              |> bearer(session.token)
              |> put_req_header("x-device-id", Ecto.UUID.generate()),
              build_conn() |> bearer(session.token) |> put_req_header("x-device-id", "not-a-uuid")
            ] do
          resp = get(conn, ~p"/api/v1/me")
          assert_contract(resp, spec, :get, "/api/v1/me")
          assert_error(resp, 401, "unauthorized")
          resp.resp_body
        end

      assert length(Enum.uniq(bodies)) == 1
    end
  end

  describe "device management (M1-F S7)" do
    test "PUT /me/reminder-device 200 matches MeResponse; 404 and 422 match their documented responses",
         %{conn: conn, spec: spec} do
      session = create_session()
      other = create_session()

      ok =
        conn
        |> authed(session)
        |> put(~p"/api/v1/me/reminder-device", %{"device_id" => session.device.id})

      assert_contract(ok, spec, :put, "/api/v1/me/reminder-device")

      foreign =
        build_conn()
        |> authed(session)
        |> put(~p"/api/v1/me/reminder-device", %{"device_id" => other.device.id})

      assert_contract(foreign, spec, :put, "/api/v1/me/reminder-device")
      assert_error(foreign, 404, "not_found")

      invalid =
        build_conn()
        |> authed(session)
        |> put(~p"/api/v1/me/reminder-device", %{"device_id" => nil})

      assert_contract(invalid, spec, :put, "/api/v1/me/reminder-device")
      assert_error(invalid, 422, "validation_failed")
    end

    test "GET /devices 200 matches DevicesResponse", %{conn: conn, spec: spec} do
      session = create_session()
      conn = conn |> authed(session) |> get(~p"/api/v1/devices")

      assert_contract(conn, spec, :get, "/api/v1/devices")
      assert [%{"id" => _}] = json_response(conn, 200)["devices"]
    end

    test "GET /devices/{id} 200 matches DeviceResponse and 404 matches ErrorEnvelope",
         %{conn: conn, spec: spec} do
      session = create_session()

      ok = conn |> authed(session) |> get(~p"/api/v1/devices/#{session.device.id}")
      assert_contract(ok, spec, :get, "/api/v1/devices/{id}")

      missing =
        build_conn() |> authed(session) |> get(~p"/api/v1/devices/#{Ecto.UUID.generate()}")

      assert_contract(missing, spec, :get, "/api/v1/devices/{id}")
      assert_error(missing, 404, "not_found")
    end

    test "PUT /devices/{id} 200 matches DeviceResponse; 422 and 404 match ErrorEnvelope",
         %{conn: conn, spec: spec} do
      session = create_session()
      update = %{"app_version" => "2.0.0", "os_version" => "18.0", "model" => "iPad"}

      ok = conn |> authed(session) |> put(~p"/api/v1/devices/#{session.device.id}", update)
      assert_contract(ok, spec, :put, "/api/v1/devices/{id}")

      restricted =
        build_conn()
        |> authed(session)
        |> put(~p"/api/v1/devices/#{session.device.id}", Map.put(update, "push_token", "x"))

      assert_contract(restricted, spec, :put, "/api/v1/devices/{id}")
      assert_error(restricted, 422, "validation_failed")

      missing =
        build_conn()
        |> authed(session)
        |> put(~p"/api/v1/devices/#{Ecto.UUID.generate()}", update)

      assert_contract(missing, spec, :put, "/api/v1/devices/{id}")
      assert_error(missing, 404, "not_found")
    end

    test "DELETE /devices/{id} 204 has no body; 404 matches ErrorEnvelope",
         %{conn: conn, spec: spec} do
      session = create_session()
      other = session_for(session.user)

      ok = conn |> authed(session) |> delete(~p"/api/v1/devices/#{other.device.id}")
      assert_contract(ok, spec, :delete, "/api/v1/devices/{id}")
      assert ok.resp_body == ""

      again =
        build_conn() |> authed(session) |> delete(~p"/api/v1/devices/#{other.device.id}")

      assert_contract(again, spec, :delete, "/api/v1/devices/{id}")
      assert_error(again, 404, "not_found")
    end
  end

  test "404 uses the ErrorEnvelope schema", %{conn: conn, spec: spec} do
    conn = get(conn, "/api/v1/does-not-exist")
    assert_error(conn, 404, "not_found")

    assert_raw_schema(
      Jason.decode!(conn.resp_body),
      %Reference{"$ref": "#/components/schemas/ErrorEnvelope"},
      spec.components.schemas
    )
  end

  # -- Rate limiting (429 and 503) --------------------------------------------------

  describe "rate limiting" do
    setup do
      original = Application.get_env(:pingit_server, @limiter_key)
      name = :"limiter_contract_#{System.unique_integer([:positive])}"
      start_supervised!({RateLimiter, name: name, sweep_interval_ms: 3_600_000})
      on_exit(fn -> Application.put_env(:pingit_server, @limiter_key, original) end)
      %{limiter: name, original: original}
    end

    defp put_limits(base, overrides) do
      Application.put_env(:pingit_server, @limiter_key, Keyword.merge(base, overrides))
    end

    test "register 429 matches RateLimited and sends an integer Retry-After >= 1",
         %{spec: spec, limiter: name, original: original} do
      put_limits(original, name: name, register_ip: [capacity: 1, period_s: 3600])

      assert post(build_conn(), ~p"/api/v1/auth/register", register_params()).status == 202
      conn = post(build_conn(), ~p"/api/v1/auth/register", register_params())

      assert_contract(conn, spec, :post, "/api/v1/auth/register")
      assert_error(conn, 429, "rate_limited")
      retry_after(conn)
    end

    test "login 429 matches RateLimited and sends an integer Retry-After >= 1",
         %{spec: spec, limiter: name, original: original} do
      put_limits(original, name: name, login_ip: [capacity: 1, period_s: 900])
      body = login_body("nobody@example.com")

      assert post(build_conn(), ~p"/api/v1/auth/login", body).status == 401
      conn = post(build_conn(), ~p"/api/v1/auth/login", body)

      assert_contract(conn, spec, :post, "/api/v1/auth/login")
      assert_error(conn, 429, "rate_limited")
      retry_after(conn)
    end

    test "login 429 for the per-email bucket looks the same as the per-IP bucket",
         %{limiter: name, original: original} do
      put_limits(original,
        name: name,
        login_ip: [capacity: 1000, period_s: 900],
        login_email: [capacity: 1, period_s: 900]
      )

      body = login_body("nobody@example.com")
      post(build_conn(), ~p"/api/v1/auth/login", body)
      conn = post(build_conn(), ~p"/api/v1/auth/login", body)

      assert_error(conn, 429, "rate_limited")
      assert json_response(conn, 429)["error"]["message"] == "Too many requests. Try again later."
    end

    test "503 on limiter outage has code service_unavailable and no Retry-After",
         %{spec: spec, original: original} do
      put_limits(original, name: :contract_limiter_not_running)

      for {conn, path} <- [
            {post(build_conn(), ~p"/api/v1/auth/register", register_params()),
             "/api/v1/auth/register"},
            {post(build_conn(), ~p"/api/v1/auth/login", login_body("a@example.com")),
             "/api/v1/auth/login"}
          ] do
        assert_contract(conn, spec, :post, path)
        assert_error(conn, 503, "service_unavailable")
        assert get_resp_header(conn, "retry-after") == []
      end
    end
  end
end
