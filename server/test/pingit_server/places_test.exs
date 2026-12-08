defmodule PingitServer.PlacesTest do
  # Context tests for fixture-based place discovery (M15A). No database is used: the fixture
  # provider is in-memory and compiled from shared/fixtures/places/abu-dhabi-demo.json.
  use ExUnit.Case, async: true

  alias PingitServer.Places
  alias PingitServer.Places.Fixture
  alias PingitServer.Reminders.Reminder

  # Geohash5 cells of the Abu Dhabi fixture, computed with PingitServer.Places.Geohash.
  #   thqeq  Al Reem Island         6 places (5 match @five)
  #   thqew  Saadiyat Island        6 places (5 match @five)
  #   thqfc  Khalifa City           6 places (4 match @five)
  #   thqeh  Downtown (north-west)  4 places (3 match @five)
  #   thqem  Downtown (south-east)  4 places (3 match @five)
  #   thqej  Downtown (north-east)  4 places (2 match @five)
  #   thqek  Downtown (north-mid)   4 places (2 match @five)
  #   thqdx  Mussafah               6 places (2 match @five)
  #   thqfg  Airport Road           4 places (2 match @five)
  #   thqg5  Airport Road (edge)    2 places (1 match @five)
  #   u4pru  no fixture places (outside the city, used for the empty result)
  @reem "thqeq"
  @saadiyat "thqew"
  @khalifa "thqfc"
  @downtown_nw "thqeh"
  @downtown_se "thqem"
  @downtown_ne "thqej"
  @downtown_n "thqek"
  @mussafah "thqdx"
  @airport "thqfg"
  @airport_edge "thqg5"
  @empty "u4pru"

  @all_categories Reminder.place_categories()
  # Five categories, the request limit. They match 29 fixture places across the city.
  @five ~w(grocery_store pharmacy bank cafe restaurant)

  defp ids(result, area) do
    result.areas
    |> Enum.find(&(&1.area == area))
    |> Map.fetch!(:places)
    |> Enum.map(& &1.provider_place_id)
  end

  defp request(areas, categories), do: %{"areas" => areas, "place_categories" => categories}

  describe "category and area filtering" do
    test "returns only places in the requested area with a requested category" do
      {:ok, result} = Places.candidates(request([@downtown_ne], ["bank"]))

      assert [%{area: @downtown_ne, status: "fresh", places: [place]}] = result.areas
      assert place.provider_place_id == "ad-003"
      assert place.categories == ["bank"]
    end

    test "matches several requested categories at once" do
      {:ok, result} = Places.candidates(request([@downtown_ne], ["bank", "fuel_station"]))

      assert ids(result, @downtown_ne) == ["ad-003", "ad-007"]
    end

    test "a set of categories returns every matching place in the cell" do
      {:ok, result} = Places.candidates(request([@reem], @five))

      places = result.areas |> hd() |> Map.fetch!(:places)
      assert length(places) == 5
      assert Enum.all?(places, fn p -> Enum.any?(p.categories, &(&1 in @five)) end)
    end

    test "an area with no matching category returns an empty, valid list" do
      {:ok, result} = Places.candidates(request([@reem], ["pet_store"]))

      assert [%{area: @reem, status: "fresh", places: []}] = result.areas
    end

    test "an area with no fixture places returns an empty list" do
      {:ok, result} = Places.candidates(request([@empty], @five))

      assert [%{area: @empty, status: "fresh", places: []}] = result.areas
    end

    test "answers each area in request order, with its own places" do
      {:ok, result} = Places.candidates(request([@saadiyat, @reem], ["cafe"]))

      assert Enum.map(result.areas, & &1.area) == [@saadiyat, @reem]
      assert ids(result, @saadiyat) == ["ad-035"]
      assert ids(result, @reem) == ["ad-019"]
    end

    test "duplicate areas and categories are answered once" do
      {:ok, result} = Places.candidates(request([@downtown_ne, @downtown_ne], ["bank", "bank"]))

      assert Enum.map(result.areas, & &1.area) == [@downtown_ne]
      assert ids(result, @downtown_ne) == ["ad-003"]
    end

    test "neighbouring cells are answered separately, so a request can cover a cluster" do
      {:ok, result} = Places.candidates(request([@downtown_nw, @downtown_se], ["restaurant"]))

      assert ids(result, @downtown_nw) == ["ad-005"]
      assert ids(result, @downtown_se) == ["ad-015"]
    end
  end

  describe "response limits" do
    # Nine cells covering the whole city. With @five they match 28 places in total.
    @nine_cells [
      @reem,
      @saadiyat,
      @khalifa,
      @downtown_nw,
      @downtown_se,
      @downtown_ne,
      @downtown_n,
      @mussafah,
      @airport
    ]

    test "returns at most 20 candidates in total across the whole response" do
      {:ok, result} = Places.candidates(request(@nine_cells, @five))

      total = result.areas |> Enum.flat_map(& &1.places) |> length()
      assert total == 20
    end

    test "fills the limit in area order: earlier areas are full, the cell at the limit is partial" do
      # Cumulative counts: khalifa 4, downtown_nw 3, downtown_se 3, downtown_ne 2, downtown_n 2,
      # mussafah 2 (16 so far), then saadiyat has 5 matches but only 4 slots are left.
      areas = [
        @khalifa,
        @downtown_nw,
        @downtown_se,
        @downtown_ne,
        @downtown_n,
        @mussafah,
        @saadiyat,
        @reem
      ]

      {:ok, result} = Places.candidates(request(areas, @five))

      assert ids(result, @khalifa) == ["ad-029", "ad-030", "ad-031", "ad-032"]
      assert ids(result, @saadiyat) == ["ad-035", "ad-036", "ad-037", "ad-038"]
      assert ids(result, @reem) == []
      assert Enum.sum(Enum.map(result.areas, &length(&1.places))) == 20
    end

    test "an area reached after the limit is shown as fresh with no places" do
      areas = [@reem, @saadiyat, @khalifa, @downtown_nw, @downtown_se, @downtown_ne]

      {:ok, result} = Places.candidates(request(areas, @five))

      assert %{status: "fresh", places: []} = Enum.find(result.areas, &(&1.area == @downtown_ne))
      assert Enum.sum(Enum.map(result.areas, &length(&1.places))) == 20
    end

    test "places inside a cell are ordered by their stable id" do
      {:ok, result} = Places.candidates(request([@saadiyat], @five))

      assert ids(result, @saadiyat) == Enum.sort(ids(result, @saadiyat))
    end

    test "an edge cell with one match is answered normally" do
      {:ok, result} = Places.candidates(request([@airport_edge], @five))

      assert ids(result, @airport_edge) == ["ad-045"]
    end
  end

  describe "invalid input" do
    test "rejects more than 9 areas" do
      areas = [
        @reem,
        @saadiyat,
        @khalifa,
        @downtown_nw,
        @downtown_se,
        @downtown_ne,
        @downtown_n,
        @mussafah,
        @airport,
        @airport_edge
      ]

      assert {:error, %Ecto.Changeset{valid?: false}} =
               Places.candidates(request(areas, ["bank"]))
    end

    test "rejects more than 5 categories" do
      categories = Enum.take(@all_categories, 6)

      assert {:error, %Ecto.Changeset{valid?: false}} =
               Places.candidates(request([@reem], categories))
    end

    test "rejects empty or missing lists" do
      assert {:error, _} = Places.candidates(request([], ["bank"]))
      assert {:error, _} = Places.candidates(request([@reem], []))
      assert {:error, _} = Places.candidates(%{"place_categories" => ["bank"]})
      assert {:error, _} = Places.candidates(%{"areas" => [@reem]})
    end

    test "rejects an unknown category" do
      assert {:error, changeset} = Places.candidates(request([@reem], ["casino"]))
      assert {:place_categories, _} = hd(changeset.errors)
    end

    test "rejects malformed geohashes" do
      for bad <- ["thq", "thqeqx", "THQEQ", "thqea", "thqei", "", "12345 "] do
        assert {:error, changeset} = Places.candidates(request([bad], ["bank"])),
               "expected #{inspect(bad)} to be rejected"

        assert {:areas, _} = hd(changeset.errors)
      end
    end

    test "rejects non-string area and category values" do
      assert {:error, _} = Places.candidates(request([12_345], ["bank"]))
      assert {:error, _} = Places.candidates(request([@reem], [["bank"]]))
    end
  end

  describe "privacy" do
    test "coordinates submitted by the phone are rejected, not accepted or echoed" do
      params = Map.merge(request([@reem], ["bank"]), %{"lat" => 24.4711, "lng" => 54.6053})

      assert {:error, changeset} = Places.candidates(params)
      assert {:fields, {"contains fields that are not allowed", _}} = hd(changeset.errors)
      refute inspect(changeset) =~ "24.4711"
    end

    test "a response contains only fixture place coordinates, never a request value" do
      {:ok, result} = Places.candidates(request([@reem], @five))

      fixture_coords = Fixture.all() |> Enum.map(&{&1.lat, &1.lng}) |> MapSet.new()

      for place <- Enum.flat_map(result.areas, & &1.places) do
        assert MapSet.member?(fixture_coords, {place.lat, place.lng})
        assert place.coords_expire_at == nil
      end
    end

    test "the response has no field beyond the documented public keys" do
      {:ok, result} = Places.candidates(request([@downtown_ne], ["bank"]))
      [area] = result.areas

      assert Enum.sort(Map.keys(area)) == [:area, :places, :status]

      [place] = area.places

      assert Enum.sort(Map.keys(place)) ==
               [
                 :categories,
                 :coords_expire_at,
                 :id,
                 :lat,
                 :lng,
                 :name,
                 :provider,
                 :provider_place_id
               ]
    end
  end

  describe "fixture integrity" do
    test "the Abu Dhabi fixture has 46 places with unique stable ids and allowed categories" do
      places = Fixture.all()
      ids = Enum.map(places, & &1.id)

      assert length(places) == 46
      assert length(ids) == length(Enum.uniq(ids))
      assert Enum.all?(places, &PingitServer.Places.Geohash.valid?(&1.area))
      assert Enum.all?(places, fn p -> Enum.all?(p.categories, &(&1 in @all_categories)) end)
      assert Enum.all?(places, &String.starts_with?(&1.id, "fixture:ad-"))
    end

    test "every allowed category is represented in the fixture" do
      covered = Fixture.all() |> Enum.flat_map(& &1.categories) |> MapSet.new()

      assert MapSet.equal?(covered, MapSet.new(@all_categories))
    end

    test "no fixture place is outside the Abu Dhabi city area" do
      # Abu Dhabi city area, generous bounding box: latitude 24.3 to 24.6, longitude 54.3 to 54.7.
      assert Enum.all?(Fixture.all(), fn p ->
               p.lat >= 24.3 and p.lat <= 24.6 and p.lng >= 54.3 and p.lng <= 54.7
             end)
    end

    test "the fixture covers neighbouring cells, not a single cell" do
      cells = Fixture.all() |> Enum.map(& &1.area) |> Enum.uniq()

      assert length(cells) == 10
    end

    test "no fixture record names a real business" do
      assert Enum.all?(Fixture.all(), &String.starts_with?(&1.name, "PingIT Demo "))
    end
  end
end
