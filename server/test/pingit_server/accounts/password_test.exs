defmodule PingitServer.Accounts.PasswordTest do
  use ExUnit.Case, async: true

  alias PingitServer.Accounts.Password

  # Test-only placeholder strings. They are not real credentials.
  @valid "correct horse battery"

  describe "check_length/1" do
    test "rejects 11 characters" do
      assert Password.check_length(String.duplicate("a", 11)) == {:error, :too_short}
    end

    test "accepts exactly 12 characters" do
      assert Password.check_length(String.duplicate("a", 12)) == :ok
    end

    test "counts grapheme clusters, not bytes or code points" do
      # "e" followed by a combining acute accent is one grapheme, two code points.
      twelve_graphemes = String.duplicate("é", 12)
      eleven_graphemes = String.duplicate("é", 11)

      assert String.length(twelve_graphemes) == 12
      assert Password.check_length(twelve_graphemes) == :ok
      assert Password.check_length(eleven_graphemes) == {:error, :too_short}
    end

    test "counts multi-byte emoji as one character each" do
      twelve_emoji = String.duplicate("👍", 12)

      assert byte_size(twelve_emoji) == 48
      assert Password.check_length(twelve_emoji) == :ok
    end

    test "accepts exactly 1024 bytes" do
      assert Password.check_length(String.duplicate("a", 1024)) == :ok
    end

    test "rejects 1025 bytes" do
      assert Password.check_length(String.duplicate("a", 1025)) == {:error, :too_long}
    end

    test "rejects oversized input before counting graphemes" do
      # 300 emoji is 1200 bytes: too long, although only 300 graphemes.
      assert Password.check_length(String.duplicate("👍", 300)) == {:error, :too_long}
    end

    test "exposes the documented limits" do
      assert Password.min_graphemes() == 12
      assert Password.max_bytes() == 1024
    end
  end

  describe "hash/1 and verify/2" do
    test "hashes with Argon2id" do
      hash = Password.hash(@valid)

      assert String.starts_with?(hash, "$argon2id$")
    end

    test "verifies the correct password" do
      hash = Password.hash(@valid)

      assert Password.verify(@valid, hash)
    end

    test "rejects a wrong password" do
      hash = Password.hash(@valid)

      refute Password.verify("wrong password here", hash)
    end

    test "does not store the password in the hash" do
      hash = Password.hash(@valid)

      refute String.contains?(hash, @valid)
    end

    test "without a stored hash, returns false" do
      refute Password.verify(@valid, nil)
    end

    test "oversized input returns false without raising" do
      hash = Password.hash(@valid)

      refute Password.verify(String.duplicate("a", 1025), hash)
    end
  end
end
