defmodule PingitServerWeb.InterpretationRateLimitTest do
  # Per-user limit on interpretation (paid external API). Not async: it temporarily lowers the
  # global limiter configuration for `interpret_user`.
  use PingitServerWeb.ConnCase, async: false

  import PingitServerWeb.AuthHelpers

  alias PingitServer.Interpretation.FakeProvider
  alias PingitServer.Infra.RateLimiter

  @url "/api/v1/reminders/interpret"

  setup do
    original = Application.get_env(:pingit_server, RateLimiter)
    on_exit(fn -> Application.put_env(:pingit_server, RateLimiter, original) end)

    Application.put_env(
      :pingit_server,
      RateLimiter,
      Keyword.put(original, :interpret_user, capacity: 2, period_s: 3600)
    )

    :ok
  end

  defp authed(conn, %{token: token, device: device}) do
    conn |> bearer(token) |> put_req_header("x-device-id", device.id)
  end

  defp interpret(conn, session) do
    FakeProvider.put_response(
      {:ok,
       %{
         "status" => "needs_clarification",
         "task" => nil,
         "trigger_type" => nil,
         "scheduled_at" => nil,
         "place_categories" => [],
         "radius_m" => nil,
         "clarification_question" => "What should I remind you about?"
       }}
    )

    conn |> authed(session) |> post(@url, %{"text" => "Remind me", "timezone" => "Europe/Berlin"})
  end

  test "the third request in the window is 429 with Retry-After, and no provider call", %{
    conn: conn
  } do
    session = create_session()

    assert json_response(interpret(conn, session), 200)
    assert json_response(interpret(build_conn(), session), 200)

    conn = interpret(build_conn(), session)
    assert json_response(conn, 429)["error"]["code"] == "rate_limited"
    assert [retry] = get_resp_header(conn, "retry-after")
    assert String.to_integer(retry) >= 1

    # Two requests reached the provider; the limited one did not.
    assert_received {:interpretation_request, _}
    assert_received {:interpretation_request, _}
    refute_received {:interpretation_request, _}
  end

  test "rate limiting runs after authentication and device validation", %{conn: conn} do
    session = create_session()

    # More attempts than the capacity (2): none is 429, so no bucket was consumed and the
    # plug never read a missing current_user.
    for _ <- 1..4 do
      assert json_response(post(build_conn(), @url, %{"text" => "x"}), 401)["error"]["code"] ==
               "unauthorized"

      malformed = build_conn() |> bearer(session.token) |> put_req_header("x-device-id", "nope")

      assert json_response(post(malformed, @url, %{"text" => "x"}), 401)["error"]["code"] ==
               "unauthorized"
    end

    # The valid user still has the full allowance.
    assert json_response(interpret(conn, session), 200)
    assert json_response(interpret(build_conn(), session), 200)
    assert json_response(interpret(build_conn(), session), 429)
  end

  test "the limit is per user: another user is not affected", %{conn: conn} do
    first = create_session()
    second = create_session()

    interpret(conn, first)
    interpret(build_conn(), first)
    assert json_response(interpret(build_conn(), first), 429)

    assert json_response(interpret(build_conn(), second), 200)
  end

  test "ordinary reminder CRUD is not rate-limited by the interpretation limit", %{conn: conn} do
    session = create_session()
    interpret(conn, session)
    interpret(build_conn(), session)
    assert json_response(interpret(build_conn(), session), 429)

    for _ <- 1..3 do
      assert json_response(build_conn() |> authed(session) |> get(~p"/api/v1/reminders"), 200)
    end
  end
end
