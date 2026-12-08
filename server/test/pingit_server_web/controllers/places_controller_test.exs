defmodule PingitServerWeb.PlacesControllerTest do
  # POST /api/v1/places/candidates over HTTP (M15A). Authentication and device checks, the
  # response shape, validation errors and the privacy boundary. Fixture: Abu Dhabi demo places.
  use PingitServerWeb.ConnCase, async: true

  import PingitServerWeb.AuthHelpers

  @url "/api/v1/places/candidates"
  # Cells computed from the fixture (see places_test.exs for the full table).
  @reem "thqeq"
  @downtown_ne "thqej"
  @saadiyat "thqew"
  @khalifa "thqfc"
  @downtown_nw "thqeh"
  @downtown_se "thqem"
  @empty "u4pru"
  @five ~w(grocery_store pharmacy bank cafe restaurant)

  defp authed(conn, %{token: token, device: device}) do
    conn |> bearer(token) |> put_req_header("x-device-id", device.id)
  end

  defp post_candidates(conn, session, body) do
    conn |> authed(session) |> post(@url, body)
  end

  describe "authentication and device checks" do
    test "401 without a bearer token", %{conn: conn} do
      conn = post(conn, @url, %{"areas" => [@reem], "place_categories" => ["bank"]})

      assert json_response(conn, 401)["error"]["code"] == "unauthorized"
    end

    test "401 without X-Device-Id", %{conn: conn} do
      session = create_session()

      conn =
        conn
        |> bearer(session.token)
        |> post(@url, %{"areas" => [@reem], "place_categories" => ["bank"]})

      assert json_response(conn, 401)["error"]["code"] == "unauthorized"
    end

    test "401 when X-Device-Id does not match the session's device", %{conn: conn} do
      session = create_session()

      conn =
        conn
        |> bearer(session.token)
        |> put_req_header("x-device-id", Ecto.UUID.generate())
        |> post(@url, %{"areas" => [@reem], "place_categories" => ["bank"]})

      assert json_response(conn, 401)["error"]["code"] == "unauthorized"
    end
  end

  describe "successful requests" do
    test "200 with the documented per-area shape", %{conn: conn} do
      session = create_session()

      conn =
        post_candidates(conn, session, %{
          "areas" => [@downtown_ne],
          "place_categories" => ["bank", "fuel_station"]
        })

      assert %{"areas" => [area]} = json_response(conn, 200)
      assert area["area"] == @downtown_ne
      assert area["status"] == "fresh"
      assert Enum.map(area["places"], & &1["id"]) == ["fixture:ad-003", "fixture:ad-007"]

      place = Enum.find(area["places"], &(&1["provider_place_id"] == "ad-003"))

      assert Enum.sort(Map.keys(place)) == [
               "categories",
               "coords_expire_at",
               "id",
               "lat",
               "lng",
               "name",
               "provider",
               "provider_place_id"
             ]

      assert place["id"] == "fixture:ad-003"
      assert place["provider"] == "fixture"
      assert place["categories"] == ["bank"]
      assert place["coords_expire_at"] == nil
    end

    test "200 with an empty places list for a valid area with no match", %{conn: conn} do
      session = create_session()

      conn =
        post_candidates(conn, session, %{
          "areas" => [@empty],
          "place_categories" => ["pharmacy"]
        })

      assert json_response(conn, 200) == %{
               "areas" => [%{"area" => @empty, "status" => "fresh", "places" => []}]
             }
    end

    test "returns at most 20 places in total", %{conn: conn} do
      session = create_session()

      conn =
        post_candidates(conn, session, %{
          "areas" => [@reem, @saadiyat, @khalifa, @downtown_nw, @downtown_se, @downtown_ne],
          "place_categories" => @five
        })

      body = json_response(conn, 200)

      total = body |> Map.fetch!("areas") |> Enum.flat_map(& &1["places"]) |> length()

      # Matches: 5 + 5 + 4 + 3 + 3 + 2 = 22. The last area is cut off by the limit of 20.
      assert total == 20
      assert [%{"places" => []}] = Enum.filter(body["areas"], &(&1["area"] == @downtown_ne))
    end
  end

  describe "validation" do
    test "422 for an unknown category, with no echo of the submitted value", %{conn: conn} do
      session = create_session()

      conn =
        post_candidates(conn, session, %{"areas" => [@reem], "place_categories" => ["casino"]})

      body = json_response(conn, 422)
      assert body["error"]["code"] == "validation_failed"
      assert Map.has_key?(body["error"]["details"], "place_categories")
      refute conn.resp_body =~ "casino"
    end

    test "422 for a malformed geohash", %{conn: conn} do
      session = create_session()

      conn =
        post_candidates(conn, session, %{"areas" => ["thq"], "place_categories" => ["bank"]})

      assert json_response(conn, 422)["error"]["details"]["areas"] != nil
    end

    test "422 for more than 9 areas or 5 categories", %{conn: conn} do
      session = create_session()

      areas = ~w(thqeq thqew thqfc thqeh thqem thqej thqek thqdx thqfg thqg5)

      conn =
        post_candidates(conn, session, %{"areas" => areas, "place_categories" => ["bank"]})

      assert json_response(conn, 422)

      categories = ~w(grocery_store pharmacy hardware_store bank post_office fuel_station)

      conn =
        post_candidates(build_conn(), session, %{
          "areas" => [@reem],
          "place_categories" => categories
        })

      assert json_response(conn, 422)
    end

    test "422 when coordinates are submitted, and they are not echoed back", %{conn: conn} do
      session = create_session()

      conn =
        post_candidates(conn, session, %{
          "areas" => [@reem],
          "place_categories" => ["bank"],
          "lat" => 24.4711,
          "lng" => 54.6053
        })

      body = json_response(conn, 422)
      assert Map.has_key?(body["error"]["details"], "fields")
      refute conn.resp_body =~ "24.4711"
      refute conn.resp_body =~ "54.6053"
    end

    test "422 when required fields are missing", %{conn: conn} do
      session = create_session()
      conn = post_candidates(conn, session, %{})

      assert json_response(conn, 422)["error"]["code"] == "validation_failed"
    end
  end
end
