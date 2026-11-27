defmodule PingitServer.Argon2HashingTest do
  use ExUnit.Case, async: true

  @password "correct horse battery staple"

  test "hash_pwd_salt returns an Argon2id encoded hash" do
    hash = Argon2.hash_pwd_salt(@password)

    assert is_binary(hash)
    assert String.starts_with?(hash, "$argon2id$")
  end

  test "verify_pass accepts the correct password and rejects a wrong one" do
    hash = Argon2.hash_pwd_salt(@password)

    assert Argon2.verify_pass(@password, hash)
    refute Argon2.verify_pass("wrong password", hash)
  end

  test "passwords longer than 72 bytes are not truncated" do
    long = String.duplicate("a", 100)
    hash = Argon2.hash_pwd_salt(long)

    assert Argon2.verify_pass(long, hash)
    # Differs only after byte 72, so it must not verify.
    refute Argon2.verify_pass(String.duplicate("a", 72) <> String.duplicate("b", 28), hash)
  end

  test "test environment uses the exact reduced Argon2 parameters" do
    assert Application.fetch_env!(:argon2_elixir, :argon2_type) == 2
    assert Application.fetch_env!(:argon2_elixir, :t_cost) == 1
    assert Application.fetch_env!(:argon2_elixir, :m_cost) == 3
    assert Application.fetch_env!(:argon2_elixir, :parallelism) == 1
  end

  test "encoded hash records the configured memory (KiB), time and parallelism" do
    # m_cost 3 is 2^3 = 8 KiB in the encoded hash; t=1, p=1 in test.
    hash = Argon2.hash_pwd_salt(@password)

    assert hash =~ "$argon2id$"
    assert hash =~ "$m=8,t=1,p=1$"
  end

  test "a value without an Argon2 prefix raises instead of verifying" do
    assert_raise ArgumentError, fn ->
      Argon2.verify_pass(@password, "not-an-argon2-hash")
    end
  end

  test "a hash with a corrupt encoding raises instead of verifying" do
    hash = Argon2.hash_pwd_salt(@password)
    # Overwrites part of the "t=" parameter field. The library raises ArgumentError
    # for this input (observed in this environment, not a documented contract).
    corrupt = String.slice(hash, 0, 20) <> "AAAA" <> String.slice(hash, 24..-1//1)

    assert_raise ArgumentError, fn -> Argon2.verify_pass(@password, corrupt) end
  end

  test "a hash with an altered digest does not verify" do
    hash = Argon2.hash_pwd_salt(@password)
    # Change a character in the middle of the digest. The last base64 character carries
    # padding bits, so altering it may not change the decoded digest.
    index = String.length(hash) - 10
    original = String.at(hash, index)
    replacement = if original == "A", do: "B", else: "A"

    tampered =
      String.slice(hash, 0, index) <> replacement <> String.slice(hash, (index + 1)..-1//1)

    refute Argon2.verify_pass(@password, tampered)
  end

  test "no_user_verify always returns false" do
    # Library-level check only. The login path that calls this does not exist yet (B2).
    assert Argon2.no_user_verify() == false
  end
end
