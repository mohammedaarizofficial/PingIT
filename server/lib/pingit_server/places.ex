defmodule PingitServer.Places do
  @moduledoc """
  Place discovery for location reminders (M15A, fixture-based).

  `candidates/1` answers `POST /api/v1/places/candidates` (API_SPEC.md section 7). The phone sends
  coarse geohash5 area keys and the reminder categories it needs. The backend validates the
  request, asks the configured provider for matching places and returns them grouped by area.

  Privacy rules enforced here:

    * the request accepts only `areas` and `place_categories`. Any other key, including `lat`
      or `lng`, is rejected, so precise coordinates cannot be submitted by mistake;
    * nothing is stored. There is no table, cache or log of the request;
    * the backend never monitors location. The phone selects regions and registers geofences.

  Limits: 1 to 9 unique areas, 1 to 5 unique categories, and at most 20 candidates in total
  across the whole response. Areas are answered in request order. Within an area, places are
  ordered by their stable id. When the 20-result limit is reached, later areas return an empty
  `places` list with `status` `"fresh"`. The phone should request fewer areas if it needs more.
  """

  import Ecto.Changeset

  alias PingitServer.Places.Geohash
  alias PingitServer.Reminders.Reminder

  @max_areas 9
  @max_categories 5
  @max_candidates 20
  @keys ~w(areas place_categories)

  @doc """
  Candidate places for the request `params` (`"areas"` and `"place_categories"`).

  Returns `{:ok, %{areas: [...]}}`, where each element is
  `%{area: key, status: "fresh", places: [...]}`, or `{:error, changeset}` for invalid input.
  Each place has `id`, `provider`, `provider_place_id`, `lat`, `lng`, `name`, `categories` and
  `coords_expire_at` (always `nil` for the fixture provider).
  """
  @spec candidates(map()) :: {:ok, %{areas: [map()]}} | {:error, Ecto.Changeset.t()}
  def candidates(params) when is_map(params) do
    with {:ok, areas, categories} <- parse(params) do
      found = provider().candidates(areas, categories)
      {:ok, %{areas: group(areas, found)}}
    end
  end

  defp provider do
    Application.get_env(:pingit_server, :places_provider, PingitServer.Places.Fixture)
  end

  # -- Input -----------------------------------------------------------------------------

  defp parse(params) do
    types = %{areas: {:array, :string}, place_categories: {:array, :string}}

    changeset =
      {%{}, types}
      |> cast(params, Map.keys(types))
      |> check_keys(params)
      |> validate_required([:areas, :place_categories])
      |> validate_list(:areas, @max_areas)
      |> validate_list(:place_categories, @max_categories)
      |> validate_change(:areas, fn :areas, areas ->
        if Enum.all?(areas, &Geohash.valid?/1),
          do: [],
          else: [areas: "contains an invalid area key"]
      end)
      |> validate_change(:place_categories, fn :place_categories, categories ->
        if Enum.all?(categories, &(&1 in Reminder.place_categories())),
          do: [],
          else: [place_categories: "contains an unsupported category"]
      end)

    if changeset.valid? do
      {:ok, get_field(changeset, :areas) |> Enum.uniq(),
       get_field(changeset, :place_categories) |> Enum.uniq()}
    else
      {:error, %{changeset | action: :validate}}
    end
  end

  # Non-empty and within the limit, counted after removing duplicates.
  defp validate_list(changeset, field, max) do
    case get_field(changeset, field) do
      nil ->
        changeset

      [] ->
        add_error(changeset, field, "can't be blank")

      values ->
        if length(Enum.uniq(values)) > max,
          do: add_error(changeset, field, "must have at most #{max} unique values"),
          else: changeset
    end
  end

  defp check_keys(changeset, params) do
    unknown = params |> Map.keys() |> Enum.map(&to_string/1) |> Kernel.--(@keys)

    if unknown == [],
      do: changeset,
      else: add_error(changeset, :fields, "contains fields that are not allowed")
  end

  # -- Response --------------------------------------------------------------------------

  defp group(areas, found) do
    {groups, _left} =
      Enum.map_reduce(areas, @max_candidates, fn area, left ->
        places =
          found
          |> Enum.filter(&(&1.area == area))
          |> Enum.sort_by(& &1.id)
          |> Enum.take(left)
          |> Enum.map(&public/1)

        {%{area: area, status: "fresh", places: places}, left - length(places)}
      end)

    groups
  end

  defp public(place) do
    %{
      id: place.id,
      provider: place.provider,
      provider_place_id: place.provider_place_id,
      lat: place.lat,
      lng: place.lng,
      name: place.name,
      categories: place.categories,
      coords_expire_at: nil
    }
  end
end
