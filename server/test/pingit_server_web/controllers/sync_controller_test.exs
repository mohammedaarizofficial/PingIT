defmodule PingitServerWeb.SyncControllerTest do
  # GET /api/v1/sync over HTTP: authentication, the response shape, tombstones and validation
  # (API_SPEC.md section 6, Module 2 focused MVP).
  use PingitServerWeb.ConnCase, async: true

  import PingitServerWeb.AuthHelpers

  alias PingitServer.Reminders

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

  defp future_iso(seconds \\ 3600) do
    DateTime.utc_now() |> DateTime.add(seconds, :second) |> DateTime.to_iso8601()
  end

  defp create!(user, task) do
    {:ok, reminder} =
      Reminders.create(user, %{
        "task" => task,
        "trigger_type" => "time",
        "scheduled_at" => future_iso()
      })

    reminder
  end

  test "requires the bearer token", %{conn: conn} do
    assert json_response(get(conn, ~p"/api/v1/sync"), 401) == @generic_401
  end

  test "requires X-Device-Id matching the session device", %{conn: conn} do
    session = create_session()

    missing = conn |> bearer(session.token) |> get(~p"/api/v1/sync")
    assert json_response(missing, 401) == @generic_401

    foreign =
      build_conn() |> bearer(session.token) |> put_req_header("x-device-id", Ecto.UUID.generate())

    assert json_response(get(foreign, ~p"/api/v1/sync"), 401) == @generic_401
  end

  test "returns exactly the documented envelope, with live items carrying change_seq", %{
    conn: conn
  } do
    session = create_session()
    reminder = create!(session.user, "Buy milk")

    body = conn |> authed(session) |> get(~p"/api/v1/sync?cursor=0") |> json_response(200)

    assert Map.keys(body) |> Enum.sort() == [
             "cursor",
             "full_resync_required",
             "has_more",
             "reminders"
           ]

    assert body["full_resync_required"] == false
    assert body["has_more"] == false
    assert body["cursor"] == reminder.change_seq

    assert [item] = body["reminders"]
    assert item["id"] == reminder.id
    assert item["change_seq"] == reminder.change_seq
    assert item["task"] == "Buy milk"
    refute Map.has_key?(item, "deleted")
  end

  test "a tombstone has exactly the permitted keys and never exposes task or notes", %{conn: conn} do
    session = create_session()
    first = create!(session.user, "Keep this")
    doomed = create!(session.user, "Secret task text")
    {:ok, _} = Reminders.delete(session.user, doomed.id, %{"lock_version" => 1})

    body =
      conn
      |> authed(session)
      |> get("/api/v1/sync?cursor=#{first.change_seq}")
      |> json_response(200)

    assert [tombstone] = body["reminders"]

    assert Map.keys(tombstone) |> Enum.sort() ==
             ["change_seq", "deleted", "deleted_at", "id", "lock_version"]

    assert tombstone["deleted"] == true
    assert tombstone["id"] == doomed.id
    refute Map.has_key?(tombstone, "task")
    refute Map.has_key?(tombstone, "notes")
  end

  test "invalid cursor and limit return 422 validation_failed keyed by field", %{conn: conn} do
    session = create_session()

    for {query, field} <- [
          {"cursor=-1", "cursor"},
          {"cursor=abc", "cursor"},
          {"limit=0", "limit"},
          {"limit=501", "limit"}
        ] do
      body = conn |> authed(session) |> get("/api/v1/sync?" <> query) |> json_response(422)
      assert body["error"]["code"] == "validation_failed"
      assert Map.has_key?(body["error"]["details"], field)
    end
  end

  test "a cursor beyond the sequence head returns the full-resync envelope with 200", %{
    conn: conn
  } do
    session = create_session()
    beyond = PingitServer.Reminders.ChangeFeed.head() + 1_000_000

    body = conn |> authed(session) |> get("/api/v1/sync?cursor=#{beyond}") |> json_response(200)

    assert body == %{
             "reminders" => [],
             "cursor" => 0,
             "has_more" => false,
             "full_resync_required" => true
           }
  end

  test "a valid cursor keeps full_resync_required false", %{conn: conn} do
    session = create_session()

    body = conn |> authed(session) |> get("/api/v1/sync?cursor=0") |> json_response(200)

    assert body["full_resync_required"] == false
  end

  test "full-resync still requires the bearer token", %{conn: conn} do
    beyond = PingitServer.Reminders.ChangeFeed.head() + 1_000_000

    assert json_response(get(conn, "/api/v1/sync?cursor=#{beyond}"), 401) == @generic_401
  end
end
