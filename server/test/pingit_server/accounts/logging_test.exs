defmodule PingitServer.Accounts.LoggingTest do
  # Log redaction for the Accounts flows (module-1-authentication.md section 15: log redaction).
  #
  # Guarantee tested: captured APPLICATION log output contains none of the raw passwords,
  # emails or session tokens used across success and failure paths.
  #
  # Separate guard: the Repo `log: false` setting (config/test.exs) stops Ecto from logging
  # SQL bound parameters, which carry emails and password hashes. That is asserted directly
  # below, because capture_log can only see what the application logs.
  #
  # Not async: this module temporarily lowers the global Logger level to :debug. The original
  # level is restored in on_exit even when a test fails.
  use PingitServer.DataCase, async: false

  import ExUnit.CaptureLog
  require Logger

  alias PingitServer.Accounts
  alias PingitServer.Accounts.Token
  alias PingitServer.Devices

  setup do
    original_level = Logger.level()
    :ok = Logger.configure(level: :debug)
    on_exit(fn -> Logger.configure(level: original_level) end)
    :ok
  end

  test "regression guard: test-environment SQL query logging stays disabled" do
    # With query logging enabled, the debug QUERY line carries bound parameters (emails,
    # password hashes). Earlier runs showed the email in that line. Production logging is
    # configured separately and is not changed here.
    assert Application.get_env(:pingit_server, PingitServer.Repo)[:log] == false
  end

  test "positive control: capture at debug level sees a known message" do
    log = capture_log(fn -> Logger.debug("c1-logging-control-message") end)

    assert log =~ "c1-logging-control-message"
  end

  test "no raw password, email or session token appears in captured logs across all flows" do
    n = System.unique_integer([:positive])

    email = "canary.user#{n}@example.com"
    second_email = "canary.second#{n}@example.com"
    unknown_email = "canary.unknown#{n}@example.com"
    password = "CANARY-password-#{n}-correct-horse"
    duplicate_password = "CANARY-duplicate-#{n}-password"
    wrong_password = "CANARY-wrong-#{n}-guess-guess"
    # Eight graphemes: genuinely below the 12-grapheme minimum.
    short_password = "CANARY-s"
    malformed_token = "CANARY-malformed-#{n}"

    {outcome, log} =
      with_log(fn ->
        reg_ok = Accounts.register_user(register_params(email, password))
        reg_duplicate = Accounts.register_user(register_params(email, duplicate_password))
        reg_invalid = Accounts.register_user(register_params(second_email, short_password))

        auth_ok = Accounts.authenticate(email, password)
        auth_wrong = Accounts.authenticate(email, wrong_password)
        auth_unknown = Accounts.authenticate(unknown_email, password)

        {:ok, user} = auth_ok

        {:ok, device} =
          Devices.claim_for_user(user, %{
            "id" => Ecto.UUID.generate(),
            "platform" => "ios",
            "app_version" => "1.0.0",
            "os_version" => "17.0",
            "model" => "iPhone"
          })

        {:ok, %{token: token}} = Accounts.issue_session(user, device)
        verify_ok = Accounts.verify_session(token)
        verify_malformed = Accounts.verify_session(malformed_token)

        unknown_token = Token.encode(Token.generate())
        verify_unknown = Accounts.verify_session(unknown_token)

        revoke_ok = Accounts.revoke_session(token)
        verify_revoked = Accounts.verify_session(token)
        revoke_malformed = Accounts.revoke_session(malformed_token)

        %{
          reg_ok: reg_ok,
          reg_duplicate: reg_duplicate,
          reg_invalid: reg_invalid,
          auth_ok: auth_ok,
          auth_wrong: auth_wrong,
          auth_unknown: auth_unknown,
          verify_ok: verify_ok,
          verify_malformed: verify_malformed,
          verify_unknown: verify_unknown,
          verify_revoked: verify_revoked,
          revoke_ok: revoke_ok,
          revoke_malformed: revoke_malformed,
          token: token,
          unknown_token: unknown_token
        }
      end)

    # The paths really ran as expected, so the redaction checks below cover real flows.
    assert outcome.reg_ok == {:ok, :accepted}
    assert outcome.reg_duplicate == {:ok, :accepted}
    assert {:error, _changeset} = outcome.reg_invalid
    assert {:ok, _user} = outcome.auth_ok
    assert outcome.auth_wrong == {:error, :invalid_credentials}
    assert outcome.auth_unknown == {:error, :invalid_credentials}
    assert {:ok, %{}} = outcome.verify_ok
    assert outcome.verify_malformed == {:error, :unauthorized}
    assert outcome.verify_unknown == {:error, :unauthorized}
    assert outcome.revoke_ok == {:ok, :revoked}
    assert outcome.verify_revoked == {:error, :unauthorized}
    assert outcome.revoke_malformed == {:error, :unauthorized}

    assert is_binary(log)

    sensitive = [
      password,
      duplicate_password,
      wrong_password,
      short_password,
      malformed_token,
      outcome.token,
      outcome.unknown_token,
      email,
      String.downcase(email),
      second_email,
      unknown_email
    ]

    for value <- sensitive do
      refute log =~ value
    end
  end

  defp register_params(email, password) do
    %{
      "email" => email,
      "password" => password,
      "display_name" => "Canary User",
      "timezone" => "Etc/UTC",
      "locale" => "en"
    }
  end
end
