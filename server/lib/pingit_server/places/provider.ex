defmodule PingitServer.Places.Provider do
  @moduledoc """
  Behaviour for place providers (ARCHITECTURE.md section 6). M15A ships one implementation,
  `PingitServer.Places.Fixture`. Google Places is deferred.

  `candidates/2` returns every known place whose area key is one of `areas` and that has at
  least one of `categories`. The result is unordered beyond being deterministic. Each candidate is
  a map with these keys:

    * `:area` - the geohash5 area key the place falls in;
    * `:id` - the stable public identifier, `"<provider>:<provider_place_id>"`;
    * `:provider` and `:provider_place_id`;
    * `:lat`, `:lng` - the place's own coordinates (never the user's);
    * `:name`;
    * `:categories` - the place's categories from the reminder allowlist.

  Providers must not perform network calls in this milestone and must not receive user
  coordinates. The context (`PingitServer.Places`) applies the response limits.
  """

  @type candidate :: %{
          required(:area) => String.t(),
          required(:id) => String.t(),
          required(:provider) => String.t(),
          required(:provider_place_id) => String.t(),
          required(:lat) => float(),
          required(:lng) => float(),
          required(:name) => String.t(),
          required(:categories) => [String.t()]
        }

  @callback candidates(areas :: [String.t()], categories :: [String.t()]) :: [candidate()]
end
