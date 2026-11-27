defmodule PingitServer.Argon2LoggingTest do
  # Not async: this module temporarily lowers the global Logger level, which
  # affects every process. ExUnit runs async modules before sync ones, so no
  # other test module is running while these tests execute.
  use ExUnit.Case, async: false

  import ExUnit.CaptureLog
  require Logger

  setup do
    original_level = Logger.level()
    :ok = Logger.configure(level: :debug)
    on_exit(fn -> Logger.configure(level: original_level) end)
    :ok
  end

  test "capture at debug level sees debug messages (positive control)" do
    # Without this, the leak tests below could pass only because capture is broken.
    log = capture_log(fn -> Logger.debug("argon2-logging-control") end)

    assert log =~ "argon2-logging-control"
  end

  test "hashing and verification write no password or hash at debug level" do
    secret = "very-secret-" <> Integer.to_string(System.unique_integer([:positive]))
    parent = self()

    log =
      capture_log(fn ->
        hash = Argon2.hash_pwd_salt(secret)
        send(parent, {:hash, hash})
        assert Argon2.verify_pass(secret, hash)
        refute Argon2.verify_pass("nope", hash)
        refute Argon2.no_user_verify()
      end)

    assert_received {:hash, hash}
    refute log =~ secret
    refute log =~ hash
    refute log =~ "$argon2id$"
  end

  test "a failed verification of a malformed hash writes no password at debug level" do
    secret = "very-secret-" <> Integer.to_string(System.unique_integer([:positive]))

    log =
      capture_log(fn ->
        assert_raise ArgumentError, fn -> Argon2.verify_pass(secret, "not-an-argon2-hash") end
      end)

    refute log =~ secret
  end
end
