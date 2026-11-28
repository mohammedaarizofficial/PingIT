defmodule PingitServer.Accounts.TokenTest do
  use ExUnit.Case, async: true

  alias PingitServer.Accounts.Token

  describe "generate/0" do
    test "returns 32 random bytes" do
      raw = Token.generate()

      assert is_binary(raw)
      assert byte_size(raw) == 32
    end

    test "returns different values on each call" do
      refute Token.generate() == Token.generate()
    end
  end

  describe "encode/1 and decode/1" do
    test "encodes to 43 URL-safe characters without padding" do
      encoded = Token.encode(Token.generate())

      assert byte_size(encoded) == 43
      assert encoded =~ ~r/\A[A-Za-z0-9_-]{43}\z/
    end

    test "round-trips exactly" do
      raw = Token.generate()

      assert {:ok, ^raw} = Token.decode(Token.encode(raw))
    end

    test "rejects a token one character too short" do
      encoded = Token.encode(Token.generate())

      assert Token.decode(String.slice(encoded, 0, 42)) == :error
    end

    test "rejects a token one character too long" do
      encoded = Token.encode(Token.generate())

      assert Token.decode(encoded <> "A") == :error
    end

    test "rejects the empty string" do
      assert Token.decode("") == :error
    end

    test "rejects standard Base64 characters and padding" do
      assert Token.decode(String.duplicate("A", 42) <> "+") == :error
      assert Token.decode(String.duplicate("A", 42) <> "/") == :error
      assert Token.decode(String.duplicate("A", 42) <> "=") == :error
    end

    test "rejects a non-canonical final character" do
      # 43 characters carry 258 bits; the final character's two low bits are unused.
      # Using "B" (value 1) where the canonical value is "A" (value 0) is non-canonical.
      encoded = Token.encode(<<0::256>>)
      assert String.ends_with?(encoded, "A")

      non_canonical = String.slice(encoded, 0, 42) <> "B"

      assert Token.decode(non_canonical) == :error
    end

    test "rejects non-binary input" do
      assert Token.decode(nil) == :error
      assert Token.decode(123) == :error
      assert Token.decode(["a"]) == :error
    end
  end

  describe "hash/1" do
    test "returns a 32-byte SHA-256 digest" do
      hash = Token.hash(Token.generate())

      assert byte_size(hash) == 32
    end

    test "equals SHA-256 of the raw token" do
      raw = Token.generate()

      assert Token.hash(raw) == :crypto.hash(:sha256, raw)
    end

    test "is deterministic for the same raw token" do
      raw = Token.generate()

      assert Token.hash(raw) == Token.hash(raw)
    end

    test "differs for different raw tokens" do
      refute Token.hash(Token.generate()) == Token.hash(Token.generate())
    end

    test "does not equal the raw token" do
      raw = Token.generate()

      refute Token.hash(raw) == raw
    end
  end
end
