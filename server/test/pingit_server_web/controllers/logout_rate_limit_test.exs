defmodule PingitServerWeb.LogoutRateLimitTest do
  # Per-IP limit on logout (approved recoverable logout). Not async: it temporarily lowers the
  # global limiter configuration for `logout_ip`, as the interpretation limit test does.
  #
  # The limiter keeps state for the whole node, so each test uses its own client address. Otherwise
  # attempts made by one test would drain the bucket another test depends on.
  use PingitServerWeb.ConnCase, async: false

  import PingitServerWeb.AuthHelpers

  alias PingitServer.Infra.RateLimiter

  setup do
    original = Application.get_env(:pingit_server, RateLimiter)
    on_exit(fn -> Application.put_env(:pingit_server, RateLimiter, original) end)

    # Two attempts per window. The limit counts every attempt, whether or not the token is valid.
    Application.put_env(
      :pingit_server,
      RateLimiter,
      Keyword.put(original, :logout_ip, capacity: 2, period_s: 3600)
    )

    :ok
  end

  # A client address no other test uses, so this test's bucket starts full.
  defp own_ip do
    n = System.unique_integer([:positive])
    {10, rem(div(n, 65_536), 256), rem(div(n, 256), 256), rem(n, 256)}
  end

  defp logout(token, ip) do
    conn = %{build_conn() | remote_ip: ip}
    conn |> bearer(token) |> delete(~p"/api/v1/auth/session")
  end

  test "attempts within the limit are not rate limited: a logout and its retry both return 204" do
    %{token: token} = create_session()
    ip = own_ip()

    assert response(logout(token, ip), 204) == ""
    assert response(logout(token, ip), 204) == ""
  end

  test "an attempt above the limit returns 429 with an integer Retry-After and the rate-limited body" do
    %{token: token} = create_session()
    ip = own_ip()
    _ = logout(token, ip)
    _ = logout(token, ip)

    limited = logout(token, ip)

    assert limited.status == 429
    [retry_after] = get_resp_header(limited, "retry-after")
    assert {seconds, ""} = Integer.parse(retry_after)
    assert seconds >= 1

    assert %{"error" => %{"code" => "rate_limited", "details" => %{}}} =
             json_response(limited, 429)
  end

  test "invalid tokens count against the limit, and within it still get the generic 401" do
    ip = own_ip()

    first = logout("garbage", ip)
    assert json_response(first, 401)["error"]["code"] == "unauthorized"

    second = logout("garbage", ip)
    assert json_response(second, 401)["error"]["code"] == "unauthorized"

    third = logout("garbage", ip)
    assert third.status == 429
  end
end
