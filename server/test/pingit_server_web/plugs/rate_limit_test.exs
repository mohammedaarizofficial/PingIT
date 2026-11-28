defmodule PingitServerWeb.Plugs.RateLimitTest do
  # Not async: overrides global application config and the global Logger level.
  # Each test starts its own limiter (unique name) and points the plug at it.
  use PingitServerWeb.ConnCase, async: false

  import ExUnit.CaptureLog
  import PingitServerWeb.AuthHelpers

  alias PingitServer.Infra.RateLimiter

  @key PingitServer.Infra.RateLimiter

  setup do
    original = Application.get_env(:pingit_server, @key)
    name = :"limiter_http_#{System.unique_integer([:positive])}"
    {:ok, clock} = Agent.start_link(fn -> 0 end)

    start_supervised!(
      {RateLimiter,
       name: name, clock: fn -> Agent.get(clock, & &1) end, sweep_interval_ms: 3_600_000}
    )

    put_limits(name: name)
    on_exit(fn -> Application.put_env(:pingit_server, @key, original) end)
    %{name: name, clock: clock}
  end

  defp put_limits(overrides) do
    base = Application.get_env(:pingit_server, @key)
    Application.put_env(:pingit_server, @key, Keyword.merge(base, overrides))
  end

  defp from_ip(ip), do: %{build_conn() | remote_ip: ip}

  defp login(conn, email, password \\ "wrong password") do
    post(conn, ~p"/api/v1/auth/login", %{
      "email" => email,
      "password" => password,
      "device" => device_params()
    })
  end

  defp assert_429(conn) do
    assert %{"error" => %{"code" => "rate_limited", "message" => msg, "details" => %{}}} =
             json_response(conn, 429)

    assert msg == "Too many requests. Try again later."
    assert [retry] = get_resp_header(conn, "retry-after")
    assert {n, ""} = Integer.parse(retry)
    assert n >= 1
    n
  end

  describe "login" do
    test "client IP limit returns 429 with Retry-After", %{} do
      put_limits(
        login_ip: [capacity: 3, period_s: 900],
        login_email: [capacity: 100, period_s: 900]
      )

      ip = {10, 0, 0, 1}

      for i <- 1..3, do: assert(json_response(login(from_ip(ip), "u#{i}@example.com"), 401))
      retry = assert_429(login(from_ip(ip), "u4@example.com"))
      # One token per 300 s.
      assert retry == 300

      # Another IP is unaffected.
      assert json_response(login(from_ip({10, 0, 0, 2}), "u1@example.com"), 401)
    end

    test "normalized email limit returns 429 across IPs and case/whitespace" do
      put_limits(
        login_ip: [capacity: 100, period_s: 900],
        login_email: [capacity: 2, period_s: 900]
      )

      assert json_response(login(from_ip({10, 1, 0, 1}), "Victim@Example.com"), 401)
      assert json_response(login(from_ip({10, 1, 0, 2}), "  victim@example.com "), 401)
      # Retry-After is 450 s (one token per 450 s).
      assert 450 == assert_429(login(from_ip({10, 1, 0, 3}), "VICTIM@example.com"))

      # A different email on the same IP is a separate bucket.
      assert json_response(login(from_ip({10, 1, 0, 3}), "other@example.com"), 401)
    end

    test "rejected login does not consume the IP bucket (no partial consumption)", %{name: name} do
      put_limits(
        login_ip: [capacity: 5, period_s: 900],
        login_email: [capacity: 1, period_s: 900]
      )

      ip = {10, 2, 0, 1}

      assert json_response(login(from_ip(ip), "a@example.com"), 401)
      assert_429(login(from_ip(ip), "a@example.com"))
      assert_429(login(from_ip(ip), "a@example.com"))

      ip_rows =
        for {{:login_ip, ^ip}, units, _, _, per} <- RateLimiter.dump(name), do: div(units, per)

      assert ip_rows == [4]
    end

    test "failed logins count; consumption is on attempt" do
      put_limits(login_email: [capacity: 1, period_s: 900])
      user = create_user()

      assert json_response(login(from_ip({10, 3, 0, 1}), user.email, "bad password"), 401)
      assert_429(login(from_ip({10, 3, 0, 1}), user.email, password()))
    end

    test "missing or non-string email consumes IP bucket only, then the existing 422", %{
      name: name
    } do
      ip = {10, 4, 0, 1}

      for params <- [%{}, %{"email" => 123, "password" => "x", "device" => %{}}] do
        assert %{"error" => %{"code" => "validation_failed"}} =
                 json_response(post(from_ip(ip), ~p"/api/v1/auth/login", params), 422)
      end

      keys = Enum.map(RateLimiter.dump(name), &elem(&1, 0))
      assert keys == [{:login_ip, ip}]
    end

    test "success, 401 and 422 behaviour is unchanged under the limit" do
      user = create_user()
      device = device_params()
      ip = {10, 5, 0, 1}

      ok =
        post(from_ip(ip), ~p"/api/v1/auth/login", %{
          "email" => user.email,
          "password" => password(),
          "device" => device
        })

      assert %{"token" => _} = json_response(ok, 200)

      unknown = json_response(login(from_ip(ip), "nobody@example.com"), 401)
      known = json_response(login(from_ip(ip), user.email), 401)
      assert unknown == known
    end

    test "spoofed forwarding headers do not change the selected IP" do
      put_limits(
        login_ip: [capacity: 2, period_s: 900],
        login_email: [capacity: 100, period_s: 900]
      )

      ip = {10, 6, 0, 1}

      for n <- 1..2 do
        conn =
          from_ip(ip)
          |> put_req_header("x-forwarded-for", "203.0.113.#{n}")
          |> put_req_header("forwarded", "for=198.51.100.#{n}")

        assert json_response(login(conn, "u#{n}@example.com"), 401)
      end

      spoofed =
        from_ip(ip)
        |> put_req_header("x-forwarded-for", "203.0.113.99")
        |> login("u3@example.com")

      assert_429(spoofed)
    end

    test "refills over time", %{clock: clock} do
      put_limits(
        login_ip: [capacity: 1, period_s: 10],
        login_email: [capacity: 100, period_s: 900]
      )

      ip = {10, 7, 0, 1}

      assert json_response(login(from_ip(ip), "a@example.com"), 401)
      assert_429(login(from_ip(ip), "b@example.com"))
      Agent.update(clock, &(&1 + 10_000))
      assert json_response(login(from_ip(ip), "c@example.com"), 401)
    end
  end

  describe "register" do
    test "client IP limit returns 429 with Retry-After; 202 unchanged under limit" do
      put_limits(register_ip: [capacity: 2, period_s: 3600])
      ip = {10, 8, 0, 1}

      for _ <- 1..2 do
        conn = post(from_ip(ip), ~p"/api/v1/auth/register", register_params())
        assert json_response(conn, 202) == %{"status" => "accepted"}
      end

      conn = post(from_ip(ip), ~p"/api/v1/auth/register", register_params())
      assert 1800 == assert_429(conn)

      other = post(from_ip({10, 8, 0, 2}), ~p"/api/v1/auth/register", register_params())
      assert json_response(other, 202)
    end

    test "registration does not use the login buckets", %{name: name} do
      post(from_ip({10, 9, 0, 1}), ~p"/api/v1/auth/register", register_params())
      assert [{:register_ip, {10, 9, 0, 1}}] = Enum.map(RateLimiter.dump(name), &elem(&1, 0))
    end
  end

  describe "privacy" do
    test "raw email is never in ETS keys or values; same bucket for normalized variants", %{
      name: name
    } do
      email = "Private.Person@Example.COM"
      login(from_ip({10, 10, 0, 1}), email)
      login(from_ip({10, 10, 0, 2}), " private.person@example.com")

      rows = RateLimiter.dump(name)
      dumped = inspect(rows, limit: :infinity, binaries: :as_binaries)
      refute dumped =~ "rivate"
      refute dumped =~ "example"

      assert [{{:login_email, hmac}, units, _, cap, per}] =
               Enum.filter(rows, fn {k, _, _, _, _} -> match?({:login_email, _}, k) end)

      assert byte_size(hmac) == 32
      # Both attempts hit the same bucket: exactly two tokens consumed.
      assert cap * per - units == 2 * per

      normalized = PingitServer.Accounts.Email.normalize(email)
      refute hmac == normalized
      refute hmac == :crypto.hash(:sha256, normalized)
    end

    test "raw email, IP and bucket key never appear in logs or responses", %{name: name} do
      put_limits(login_ip: [capacity: 1, period_s: 900])
      original = Logger.level()
      :ok = Logger.configure(level: :debug)
      on_exit(fn -> Logger.configure(level: original) end)

      email = "log.check.#{System.unique_integer([:positive])}@example.com"
      ip = {10, 11, 0, 1}

      {conns, log} =
        with_log(fn ->
          [login(from_ip(ip), email), login(from_ip(ip), email)]
        end)

      assert Enum.map(conns, & &1.status) == [401, 429]

      hmacs = for {{:login_email, h}, _, _, _, _} <- RateLimiter.dump(name), do: h
      assert [hmac] = hmacs

      for conn <- conns do
        for secret <- [
              email,
              "10.11.0.1",
              "{10, 11, 0, 1}",
              hmac,
              Base.encode16(hmac, case: :lower),
              Base.url_encode64(hmac)
            ] do
          refute conn.resp_body =~ secret
          refute inspect(conn.resp_headers) =~ secret
        end
      end

      for secret <- [
            email,
            "10.11.0.1",
            Base.encode16(hmac, case: :lower),
            Base.url_encode64(hmac),
            inspect(hmac)
          ] do
        refute log =~ secret
      end
    end
  end

  describe "limiter outage (fail closed)" do
    test "returns 503 generic envelope on login and register, never 429" do
      put_limits(name: :limiter_that_is_not_running)

      for conn <- [
            login(from_ip({10, 12, 0, 1}), "a@example.com"),
            post(from_ip({10, 12, 0, 1}), ~p"/api/v1/auth/register", register_params())
          ] do
        assert json_response(conn, 503) == %{
                 "error" => %{
                   "code" => "service_unavailable",
                   "message" => "The service is temporarily unavailable.",
                   "details" => %{}
                 }
               }

        assert get_resp_header(conn, "retry-after") == []
        refute conn.resp_body =~ "exit"
        refute conn.resp_body =~ "noproc"
        refute conn.resp_body =~ "ets"
      end
    end

    test "no account is created when the limiter is down" do
      put_limits(name: :limiter_that_is_not_running)
      post(from_ip({10, 12, 0, 2}), ~p"/api/v1/auth/register", register_params())
      assert PingitServer.Repo.aggregate(PingitServer.Accounts.User, :count) == 0
    end

    test "recovers after a limiter crash", %{name: name} do
      pid = Process.whereis(name)
      ref = Process.monitor(pid)
      Process.exit(pid, :kill)
      assert_receive {:DOWN, ^ref, _, _, _}

      statuses =
        for _ <- 1..50, reduce: [] do
          acc ->
            Process.sleep(20)

            if 401 in acc,
              do: acc,
              else: [login(from_ip({10, 13, 0, 1}), "a@example.com").status | acc]
        end

      assert 401 in statuses
    end
  end
end
