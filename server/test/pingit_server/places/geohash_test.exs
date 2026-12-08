defmodule PingitServer.Places.GeohashTest do
  use ExUnit.Case, async: true

  alias PingitServer.Places.Geohash

  describe "encode/3" do
    # Published reference vector (lat 57.64911, lng 10.40744).
    test "matches the published reference values" do
      assert Geohash.encode(57.64911, 10.40744, 11) == "u4pruydqqvj"
      assert Geohash.encode(57.64911, 10.40744, 5) == "u4pru"
    end

    test "defaults to precision 5" do
      assert Geohash.encode(57.64911, 10.40744) == "u4pru"
    end

    test "rejects out-of-range coordinates" do
      assert_raise FunctionClauseError, fn -> Geohash.encode(91, 0, 5) end
      assert_raise FunctionClauseError, fn -> Geohash.encode(0, 181, 5) end
    end
  end

  describe "valid?/1" do
    test "accepts a lowercase five-character base-32 key" do
      assert Geohash.valid?("u33dc")
      assert Geohash.valid?("00000")
    end

    test "rejects other lengths, uppercase, excluded letters and non-strings" do
      refute Geohash.valid?("u33d")
      refute Geohash.valid?("u33dca")
      refute Geohash.valid?("U33DC")
      # a, i, l and o are not in the geohash alphabet
      refute Geohash.valid?("u33da")
      refute Geohash.valid?("u33di")
      refute Geohash.valid?("")
      refute Geohash.valid?(nil)
      refute Geohash.valid?(33_220)
    end
  end
end
