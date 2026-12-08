defmodule PingitServer.Places.Geohash do
  @moduledoc """
  Geohash encoding and validation for place-area keys (ARCHITECTURE.md section 6.2: area key is
  geohash precision 5, about 4.9 km cells).

  The phone computes an area key from its own position and sends only that key. The backend
  never receives a latitude or longitude from the phone. `encode/3` is used only for fixture
  place locations, so that each fixture place can be matched to an area.

  The standard public-domain geohash algorithm is used: longitude bits first, then latitude,
  interleaved, five bits per base-32 character with the alphabet `0123456789bcdefghjkmnpqrstuvwxyz`.
  """

  @alphabet ~c"0123456789bcdefghjkmnpqrstuvwxyz"
  @precision 5

  @doc "The fixed area-key precision (geohash5)."
  def precision, do: @precision

  @doc """
  True for a geohash5 area key: exactly five characters from the lowercase base-32 alphabet.
  Uppercase, other lengths and other characters are rejected.
  """
  @spec valid?(term()) :: boolean()
  def valid?(key) when is_binary(key) do
    byte_size(key) == @precision and
      key |> String.to_charlist() |> Enum.all?(&(&1 in @alphabet))
  end

  def valid?(_key), do: false

  @doc "Encodes a latitude and longitude as a geohash of `precision` characters."
  @spec encode(number(), number(), pos_integer()) :: String.t()
  def encode(lat, lng, precision \\ @precision)
      when is_number(lat) and is_number(lng) and lat >= -90 and lat <= 90 and
             lng >= -180 and lng <= 180 and is_integer(precision) and precision in 1..12 do
    bits = bits(lat * 1.0, lng * 1.0, {-90.0, 90.0}, {-180.0, 180.0}, true, precision * 5, [])

    bits
    |> Enum.chunk_every(5)
    |> Enum.map(fn chunk ->
      index = Enum.reduce(chunk, 0, fn bit, acc -> acc * 2 + bit end)
      Enum.at(@alphabet, index)
    end)
    |> List.to_string()
  end

  defp bits(_lat, _lng, _lat_range, _lng_range, _lng_turn?, 0, acc), do: Enum.reverse(acc)

  defp bits(lat, lng, {lat_lo, lat_hi}, {lng_lo, lng_hi}, true, remaining, acc) do
    mid = (lng_lo + lng_hi) / 2

    if lng >= mid do
      bits(lat, lng, {lat_lo, lat_hi}, {mid, lng_hi}, false, remaining - 1, [1 | acc])
    else
      bits(lat, lng, {lat_lo, lat_hi}, {lng_lo, mid}, false, remaining - 1, [0 | acc])
    end
  end

  defp bits(lat, lng, {lat_lo, lat_hi}, {lng_lo, lng_hi}, false, remaining, acc) do
    mid = (lat_lo + lat_hi) / 2

    if lat >= mid do
      bits(lat, lng, {mid, lat_hi}, {lng_lo, lng_hi}, true, remaining - 1, [1 | acc])
    else
      bits(lat, lng, {lat_lo, mid}, {lng_lo, lng_hi}, true, remaining - 1, [0 | acc])
    end
  end
end
