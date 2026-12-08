defmodule PingitServerWeb.PlacesJSON do
  @moduledoc "Public representation of place candidates (`{\"areas\": [...]}`)."

  def candidates(%{result: %{areas: areas}}), do: %{areas: areas}
end
