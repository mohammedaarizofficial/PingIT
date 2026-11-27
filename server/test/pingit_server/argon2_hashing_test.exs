defmodule PingitServer.Argon2HashingTest do
  use ExUnit.Case, async: true

  import ExUnit.CaptureLog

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

  test "hashing and verifying does not log the password or the hash" do
    secret = "very-secret-" <> Integer.to_string(System.unique_integer([:positive]))
    parent = self()

    log =
      capture_log(fn ->
        hash = Argon2.hash_pwd_salt(secret)
        send(parent, {:hash, hash})
        Argon2.verify_pass(secret, hash)
        Argon2.verify_pass("nope", hash)
      end)

    assert_received {:hash, hash}
    refute log =~ secret
    refute log =~ hash
  end
end
