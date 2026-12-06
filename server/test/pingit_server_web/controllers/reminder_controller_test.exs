defmodule PingitServerWeb.ReminderControllerTest do
  # MVP reminder endpoints over HTTP: envelopes, status codes, ownership and the shared 404 body.
  use PingitServerWeb.ConnCase, async: true

  import PingitServerWeb.AuthHelpers

  alias PingitServer.Reminders

  @reminder_fields ~w(completed_at id inserted_at lock_version notes place_categories radius_m scheduled_at snooze_until status task trigger_type updated_at)

  defp authed(conn, %{token: token, device: device}) do
    conn |> bearer(token) |> put_req_header("x-device-id", device.id)
  end

  defp future_iso(seconds \\ 3600) do
    DateTime.utc_now() |> DateTime.add(seconds, :second) |> DateTime.to_iso8601()
  end

  defp time_body(overrides \\ %{}) do
    Map.merge(
      %{"task" => "Call the bank", "trigger_type" => "time", "scheduled_at" => future_iso()},
      overrides
    )
  end

  defp create_reminder!(user, overrides \\ %{}) do
    {:ok, reminder} = Reminders.create(user, time_body(overrides))
    reminder
  end

  describe "POST /api/v1/reminders" do
    test "201 returns the reminder with exactly the documented fields and no owner", %{conn: conn} do
      session = create_session()
      conn = conn |> authed(session) |> post(~p"/api/v1/reminders", time_body())

      assert %{"reminder" => reminder} = json_response(conn, 201)
      assert reminder |> Map.keys() |> Enum.sort() == @reminder_fields
      assert reminder["status"] == "active"
      assert reminder["lock_version"] == 1
      refute Map.has_key?(reminder, "user_id")
    end

    test "422 for a missing task, a bad trigger and a server-controlled field", %{conn: conn} do
      session = create_session()

      for body <- [
            %{"trigger_type" => "time", "scheduled_at" => future_iso()},
            time_body(%{"trigger_type" => "none"}),
            time_body(%{"status" => "completed"})
          ] do
        resp = build_conn() |> authed(session) |> post(~p"/api/v1/reminders", body)
        assert %{"error" => %{"code" => "validation_failed"}} = json_response(resp, 422)
      end
    end

    test "422 for a scheduled_at without an explicit UTC offset, in the standard envelope", %{conn: conn} do
      session = create_session()
      body = time_body(%{"scheduled_at" => "2099-12-02T10:00"})

      conn = conn |> authed(session) |> post(~p"/api/v1/reminders", body)

      assert %{"error" => %{"code" => "validation_failed", "details" => details}} =
               json_response(conn, 422)

      assert Map.has_key?(details, "scheduled_at")
    end

    test "401 without authentication", %{conn: conn} do
      conn = post(conn, ~p"/api/v1/reminders", time_body())
      assert json_response(conn, 401)["error"]["code"] == "unauthorized"
    end
  end

  describe "GET /api/v1/reminders" do
    test "lists only the caller's reminders, and filters by status", %{conn: conn} do
      session = create_session()
      mine = create_reminder!(session.user)
      {:ok, _} = Reminders.complete(session.user, mine.id)
      _open = create_reminder!(session.user)
      _theirs = create_reminder!(create_session().user)

      conn
      |> authed(session)
      |> get(~p"/api/v1/reminders", %{"status" => "completed"})
      |> json_response(200)
      |> then(fn body ->
        assert [%{"id" => id}] = body["reminders"]
        assert id == mine.id
      end)

      all = build_conn() |> authed(session) |> get(~p"/api/v1/reminders") |> json_response(200)
      assert length(all["reminders"]) == 2
    end

    test "422 for an unsupported status filter", %{conn: conn} do
      session = create_session()
      conn = conn |> authed(session) |> get(~p"/api/v1/reminders", %{"status" => "archived"})
      assert json_response(conn, 422)["error"]["code"] == "validation_failed"
    end
  end

  describe "GET /api/v1/reminders/:id" do
    test "200 for the caller's reminder", %{conn: conn} do
      session = create_session()
      reminder = create_reminder!(session.user)

      conn = conn |> authed(session) |> get(~p"/api/v1/reminders/#{reminder.id}")
      assert %{"reminder" => %{"id" => id}} = json_response(conn, 200)
      assert id == reminder.id
    end

    test "foreign, missing, deleted and malformed ids return one identical 404 body", %{
      conn: conn
    } do
      session = create_session()
      other = create_session()
      foreign = create_reminder!(other.user)
      deleted = create_reminder!(session.user)
      {:ok, _} = Reminders.delete(session.user, deleted.id, %{"lock_version" => 1})

      bodies =
        for id <- [foreign.id, Ecto.UUID.generate(), deleted.id, "not-a-uuid"] do
          resp = build_conn() |> authed(session) |> get(~p"/api/v1/reminders/#{id}")
          assert resp.status == 404
          resp.resp_body
        end

      assert bodies |> Enum.uniq() |> length() == 1
    end
  end

  describe "PATCH /api/v1/reminders/:id" do
    test "200 with the new value and an incremented lock_version", %{conn: conn} do
      session = create_session()
      reminder = create_reminder!(session.user)

      conn =
        conn
        |> authed(session)
        |> patch(~p"/api/v1/reminders/#{reminder.id}", %{
          "task" => "Call the savings bank",
          "lock_version" => 1
        })

      assert %{"reminder" => r} = json_response(conn, 200)
      assert r["task"] == "Call the savings bank"
      assert r["lock_version"] == 2
    end

    test "409 with the conflict code for a stale lock_version", %{conn: conn} do
      session = create_session()
      reminder = create_reminder!(session.user)

      conn =
        conn
        |> authed(session)
        |> patch(~p"/api/v1/reminders/#{reminder.id}", %{"task" => "Stale", "lock_version" => 99})

      assert json_response(conn, 409)["error"]["code"] == "conflict"
    end

    test "422 when lock_version is missing", %{conn: conn} do
      session = create_session()
      reminder = create_reminder!(session.user)

      conn =
        conn
        |> authed(session)
        |> patch(~p"/api/v1/reminders/#{reminder.id}", %{"task" => "No version"})

      assert json_response(conn, 422)["error"]["code"] == "validation_failed"
    end
  end

  describe "POST /api/v1/reminders/:id/complete and /snooze" do
    test "complete returns 200 with status completed, and is repeatable", %{conn: conn} do
      session = create_session()
      reminder = create_reminder!(session.user)

      conn = conn |> authed(session) |> post(~p"/api/v1/reminders/#{reminder.id}/complete")
      assert %{"reminder" => %{"status" => "completed"}} = json_response(conn, 200)

      again =
        build_conn() |> authed(session) |> post(~p"/api/v1/reminders/#{reminder.id}/complete")

      assert json_response(again, 200)["reminder"]["status"] == "completed"
    end

    test "complete of a cancelled reminder returns 409", %{conn: conn} do
      session = create_session()
      reminder = create_reminder!(session.user)

      {:ok, _} =
        Reminders.update(session.user, reminder.id, %{
          "status" => "cancelled",
          "lock_version" => 1
        })

      conn = conn |> authed(session) |> post(~p"/api/v1/reminders/#{reminder.id}/complete")
      assert json_response(conn, 409)["error"]["code"] == "conflict"
    end

    test "snooze returns 200 with snooze_until; a past time returns 422", %{conn: conn} do
      session = create_session()
      reminder = create_reminder!(session.user)

      conn =
        conn
        |> authed(session)
        |> post(~p"/api/v1/reminders/#{reminder.id}/snooze", %{
          "snooze_until" => future_iso(1800),
          "lock_version" => 1
        })

      assert %{"reminder" => %{"snooze_until" => until}} = json_response(conn, 200)
      assert is_binary(until)

      past =
        build_conn()
        |> authed(session)
        |> post(~p"/api/v1/reminders/#{reminder.id}/snooze", %{
          "snooze_until" => future_iso(-60),
          "lock_version" => 2
        })

      assert json_response(past, 422)["error"]["code"] == "validation_failed"
    end
  end

  describe "DELETE /api/v1/reminders/:id" do
    test "204 with no body, then the reminder is gone", %{conn: conn} do
      session = create_session()
      reminder = create_reminder!(session.user)

      conn = conn |> authed(session) |> delete("/api/v1/reminders/#{reminder.id}?lock_version=1")
      assert conn.status == 204
      assert conn.resp_body == ""

      gone = build_conn() |> authed(session) |> get(~p"/api/v1/reminders/#{reminder.id}")
      assert json_response(gone, 404)["error"]["code"] == "not_found"
    end

    test "422 when lock_version is missing, and 409 when it is stale", %{conn: conn} do
      session = create_session()
      reminder = create_reminder!(session.user)

      missing = conn |> authed(session) |> delete(~p"/api/v1/reminders/#{reminder.id}")
      assert json_response(missing, 422)["error"]["code"] == "validation_failed"

      stale =
        build_conn()
        |> authed(session)
        |> delete("/api/v1/reminders/#{reminder.id}?lock_version=42")

      assert json_response(stale, 409)["error"]["code"] == "conflict"
    end

    test "another user's reminder returns 404 and is not deleted", %{conn: conn} do
      session = create_session()
      other = create_session()
      reminder = create_reminder!(other.user)

      conn = conn |> authed(session) |> delete("/api/v1/reminders/#{reminder.id}?lock_version=1")
      assert json_response(conn, 404)["error"]["code"] == "not_found"
      assert {:ok, [_]} = Reminders.list(other.user)
    end
  end
end
