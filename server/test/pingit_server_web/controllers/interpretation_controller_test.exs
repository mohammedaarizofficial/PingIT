defmodule PingitServerWeb.InterpretationControllerTest do
  # POST /api/v1/reminders/interpret over HTTP, with the fake provider. Authentication and device
  # checks, the response shape, failure mapping, and proof that no reminder is ever written.
  use PingitServerWeb.ConnCase, async: true

  import PingitServerWeb.AuthHelpers

  alias PingitServer.Interpretation.FakeProvider
  alias PingitServer.Reminders

  @url "/api/v1/reminders/interpret"

  defp authed(conn, %{token: token, device: device}) do
    conn |> bearer(token) |> put_req_header("x-device-id", device.id)
  end

  defp grocery do
    %{
      "status" => "ready",
      "task" => "Buy milk",
      "trigger_type" => "location",
      "scheduled_at" => nil,
      "place_categories" => ["grocery_store"],
      "radius_m" => nil,
      "clarification_question" => nil
    }
  end

  defp post_text(conn, session, body \\ %{"text" => "Buy milk", "timezone" => "Europe/Berlin"}) do
    conn |> authed(session) |> post(@url, body)
  end

  describe "authentication and device checks" do
    test "401 without a bearer token, and no provider call", %{conn: conn} do
      conn = post(conn, @url, %{"text" => "Buy milk"})

      assert %{"error" => %{"code" => "unauthorized"}} = json_response(conn, 401)
      refute_received {:interpretation_request, _}
    end

    test "401 without X-Device-Id", %{conn: conn} do
      session = create_session()
      conn = conn |> bearer(session.token) |> post(@url, %{"text" => "Buy milk"})

      assert json_response(conn, 401)["error"]["code"] == "unauthorized"
      refute_received {:interpretation_request, _}
    end

    test "401 when X-Device-Id does not match the session's device", %{conn: conn} do
      session = create_session()

      conn =
        conn
        |> bearer(session.token)
        |> put_req_header("x-device-id", Ecto.UUID.generate())
        |> post(@url, %{"text" => "Buy milk"})

      assert json_response(conn, 401)["error"]["code"] == "unauthorized"
    end
  end

  describe "successful interpretation" do
    test "200 returns the validated interpretation with exactly the documented fields", %{
      conn: conn
    } do
      session = create_session()
      FakeProvider.put_response({:ok, grocery()})

      conn = post_text(conn, session)

      assert %{"interpretation" => interpretation} = json_response(conn, 200)

      assert Enum.sort(Map.keys(interpretation)) ==
               Enum.sort(
                 ~w(status task trigger_type scheduled_at place_categories radius_m clarification_question)
               )

      assert interpretation["status"] == "ready"
      assert interpretation["place_categories"] == ["grocery_store"]
      assert interpretation["radius_m"] == 200
      assert interpretation["scheduled_at"] == nil
    end

    test "a time request returns scheduled_at as an ISO 8601 UTC timestamp", %{conn: conn} do
      session = create_session()

      FakeProvider.put_response(
        {:ok,
         %{
           "status" => "ready",
           "task" => "Call the bank",
           "trigger_type" => "time",
           "scheduled_at" => "2099-12-04T10:00:00+01:00",
           "place_categories" => [],
           "radius_m" => nil,
           "clarification_question" => nil
         }}
      )

      conn = post_text(conn, session, %{"text" => "Call the bank tomorrow at 10 AM"})

      assert %{"interpretation" => %{"scheduled_at" => "2099-12-04T09:00:00Z"}} =
               json_response(conn, 200)
    end

    test "a clarification is 200 with a question", %{conn: conn} do
      session = create_session()

      FakeProvider.put_response(
        {:ok,
         %{
           "status" => "needs_clarification",
           "missing" => ["time"],
           "task" => "Call someone",
           "trigger_type" => "time",
           "scheduled_at" => nil,
           "place_categories" => [],
           "radius_m" => nil,
           "clarification_question" => "Who should I remind you to call?"
         }}
      )

      conn = post_text(conn, session, %{"text" => "Call someone tomorrow"})

      assert %{
               "interpretation" => %{
                 "status" => "needs_clarification",
                 "clarification_question" => q
               }
             } =
               json_response(conn, 200)

      assert q == "Who should I remind you to call?"
    end

    test "the interpretation never creates a reminder", %{conn: conn} do
      session = create_session()
      before = Reminders.list(session.user) |> elem(1) |> length()
      FakeProvider.put_response({:ok, grocery()})

      assert conn |> post_text(session) |> json_response(200)

      assert {:ok, reminders} = Reminders.list(session.user)
      assert length(reminders) == before
    end
  end

  describe "clarification text over HTTP" do
    test "a newline-separated Original/Answer request returns 200 and reaches the provider unchanged",
         %{conn: conn} do
      session = create_session()
      FakeProvider.put_response({:ok, grocery()})
      text = "Original: Call Amaan tomorrow at 10 a\nAnswer: 10 AM"

      conn = post_text(conn, session, %{"text" => text, "timezone" => "Asia/Dubai"})

      assert %{"interpretation" => _} = json_response(conn, 200)
      assert_received {:interpretation_request, request}
      assert Jason.decode!(request.user)["request_text"] == text
    end

    test "a NUL or ESC character still returns 422 with details keyed by text", %{conn: conn} do
      session = create_session()

      for text <- ["Original: Buy\u0000milk", "Original: Buy\u001Bmilk"] do
        conn = post_text(conn, session, %{"text" => text})

        assert %{"error" => %{"code" => "validation_failed", "details" => %{"text" => _}}} =
                 json_response(conn, 422)
      end

      refute_received {:interpretation_request, _}
    end
  end

  describe "invalid requests" do
    test "422 for missing text", %{conn: conn} do
      session = create_session()
      conn = post_text(conn, session, %{"timezone" => "Europe/Berlin"})

      assert %{"error" => %{"code" => "validation_failed", "details" => %{"text" => _}}} =
               json_response(conn, 422)
    end

    test "422 for an unknown field, without echoing its value", %{conn: conn} do
      session = create_session()
      conn = post_text(conn, session, %{"text" => "Buy milk", "user_id" => "someone-else"})

      body = json_response(conn, 422)
      assert body["error"]["code"] == "validation_failed"
      refute conn.resp_body =~ "someone-else"
      refute_received {:interpretation_request, _}
    end

    test "422 for an invalid timezone", %{conn: conn} do
      session = create_session()
      conn = post_text(conn, session, %{"text" => "Buy milk", "timezone" => "Mars/Base"})

      assert json_response(conn, 422)["error"]["code"] == "validation_failed"
    end
  end

  describe "provider failures are safe and actionable" do
    for {reason, label} <- [
          {:timeout, "timeout"},
          {:unauthorized, "authentication failure"},
          {:rate_limited, "rate limit"},
          {:unavailable, "provider error"},
          {:malformed, "malformed output"},
          {:invalid_request, "invalid request"},
          {:not_configured, "missing key"}
        ] do
      test "503 service_unavailable for #{label}, with no details", %{conn: conn} do
        session = create_session()
        FakeProvider.put_response({:error, unquote(reason)})

        conn = post_text(conn, session)

        assert %{"error" => %{"code" => "service_unavailable", "details" => %{}}} =
                 json_response(conn, 503)
      end
    end

    test "invalid model output is 503 and creates no reminder", %{conn: conn} do
      session = create_session()
      FakeProvider.put_response({:ok, %{grocery() | "place_categories" => ["casino"]}})

      conn = post_text(conn, session)

      assert json_response(conn, 503)["error"]["code"] == "service_unavailable"
      assert {:ok, []} = Reminders.list(session.user)
    end
  end
end
