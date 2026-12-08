defmodule PingitServer.Places.Fixture do
  @moduledoc """
  Fixture place provider (ARCHITECTURE.md section 6.2, the default in M15A).

  The places come from `shared/fixtures/places/*.json`. They are read at compile time, so the
  built application needs no file at runtime. Every record is checked when the module compiles:
  a missing field, a duplicate id, an unknown category or invalid coordinates stop the build.

  No network call is made. Each place's area key is its geohash5 cell, and a request matches a
  place only when the requested area key equals that cell. Fixture coordinates are public demo
  locations, not user data.
  """

  @behaviour PingitServer.Places.Provider

  alias PingitServer.Places.Geohash
  alias PingitServer.Reminders.Reminder

  @provider "fixture"
  @fixture_dir Path.expand("../../../../shared/fixtures/places", __DIR__)
  @fixture_files @fixture_dir |> Path.join("*.json") |> Path.wildcard() |> Enum.sort()

  for file <- @fixture_files, do: @external_resource(file)

  # Compile-time load and validation. Every record is checked here, before the module exists.
  @places @fixture_files
          |> Enum.flat_map(fn file ->
            %{"places" => records} = file |> File.read!() |> Jason.decode!()
            records
          end)
          |> Enum.map(fn record ->
            provider_place_id = Map.fetch!(record, "provider_place_id")
            lat = Map.fetch!(record, "lat")
            lng = Map.fetch!(record, "lng")
            categories = Map.fetch!(record, "categories")

            unless is_number(lat) and lat >= -90 and lat <= 90 and is_number(lng) and
                     lng >= -180 and lng <= 180 do
              raise "fixture #{provider_place_id}: coordinates out of range"
            end

            unless categories != [] and
                     Enum.all?(categories, &(&1 in Reminder.place_categories())) do
              raise "fixture #{provider_place_id}: unknown or empty category"
            end

            %{
              area: Geohash.encode(lat, lng, Geohash.precision()),
              id: "#{@provider}:#{provider_place_id}",
              provider: @provider,
              provider_place_id: provider_place_id,
              lat: lat * 1.0,
              lng: lng * 1.0,
              name: Map.fetch!(record, "name"),
              categories: categories
            }
          end)
          |> Enum.sort_by(& &1.provider_place_id)

  ids = Enum.map(@places, & &1.id)

  if length(ids) != length(Enum.uniq(ids)),
    do: raise("fixture: duplicate place ids")

  if @places == [],
    do: raise("fixture: no places found in #{@fixture_dir}")

  @doc "All fixture places (compile-time data). Used by tests and by `candidates/2`."
  def all, do: @places

  @impl true
  def candidates(areas, categories) do
    for place <- @places,
        place.area in areas,
        Enum.any?(place.categories, &(&1 in categories)),
        do: place
  end
end
