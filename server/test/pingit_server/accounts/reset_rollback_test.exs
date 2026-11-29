defmodule PingitServer.Accounts.ResetRollbackTest do
  # M1-F S2: proves a failure AFTER the password update rolls back the whole reset.
  #
  # Fault injection: a test-only BEFORE UPDATE trigger on user_tokens raises when a session
  # token is being revoked, which is the step after the password update. The trigger and its
  # function are created inside the sandbox transaction, so they are never committed and are
  # discarded when the sandbox rolls the test back, even if the test fails. The DDL takes a
  # table lock, so this module is not async.
  use PingitServer.DataCase, async: false

  alias PingitServer.Accounts
  alias PingitServer.Accounts.{Password, User, UserToken}
  alias PingitServer.Devices

  @password "correct horse battery"
  @new_password "a brand new passphrase"

  defp register!(email) do
    {:ok, :accepted} =
      Accounts.register_user(%{
        email: email,
        password: @password,
        display_name: "Rollback Tester",
        timezone: "Etc/UTC",
        locale: "en"
      })

    Repo.get_by!(User, email: email)
  end

  defp session_for!(user) do
    {:ok, device} =
      Devices.claim_for_user(user, %{
        "id" => Ecto.UUID.generate(),
        "platform" => "ios",
        "app_version" => "1.0",
        "os_version" => "17.0",
        "model" => "iPhone"
      })

    {:ok, %{token: token}} = Accounts.issue_session(user, device)
    token
  end

  defp token_rows(user_id) do
    Repo.all(from t in UserToken, where: t.user_id == ^user_id, order_by: t.id)
  end

  # The trigger reports, from inside the failing statement, whether the user's stored hash
  # already differs from the original and whether the reset token is already consumed:
  # evidence that the password UPDATE executed before the injected failure.
  defp install_fault!(original_hash) do
    Repo.query!("""
    CREATE FUNCTION test_fail_session_revocation() RETURNS trigger AS $fn$
    DECLARE current_hash text;
    BEGIN
      SELECT hashed_password INTO current_hash FROM users WHERE id = OLD.user_id;
      RAISE EXCEPTION 'injected_failure password_changed=% reset_token_consumed=%',
        current_hash IS DISTINCT FROM TG_ARGV[0],
        EXISTS (SELECT 1 FROM user_tokens WHERE user_id = OLD.user_id
                AND context = 'reset_password' AND revoked_at IS NOT NULL);
    END
    $fn$ LANGUAGE plpgsql
    """)

    Repo.query!(
      "CREATE TRIGGER test_fail_session_revocation BEFORE UPDATE ON user_tokens " <>
        "FOR EACH ROW WHEN (OLD.context = 'session' AND OLD.revoked_at IS NULL " <>
        "AND NEW.revoked_at IS NOT NULL) " <>
        "EXECUTE FUNCTION test_fail_session_revocation('" <>
        String.replace(original_hash, "'", "''") <> "')"
    )
  end

  test "a failure in session revocation, after the password update, rolls everything back" do
    user = register!("rollback-mid@example.test")
    other = register!("rollback-other@example.test")
    session = session_for!(user)
    other_session = session_for!(other)

    # An earlier, already revoked reset token plus the active one under test, and another
    # user's active token: any partial revocation would show up as a changed row.
    {:ok, _} = Accounts.create_password_reset_token(user.id, user.email)
    {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)
    {:ok, _} = Accounts.create_password_reset_token(other.id, other.email)

    original_hash = Repo.get!(User, user.id).hashed_password
    user_tokens_before = token_rows(user.id)
    other_tokens_before = token_rows(other.id)
    other_user_before = Repo.get!(User, other.id)

    assert Enum.count(
             user_tokens_before,
             &(&1.context == "reset_password" and is_nil(&1.revoked_at))
           ) ==
             1

    install_fault!(original_hash)

    error = assert_raise Postgrex.Error, fn -> Accounts.reset_password(token, @new_password) end

    # The failure fired inside session revocation, after the password UPDATE changed the
    # stored hash and the reset token had been consumed.
    assert error.postgres.message =~ "injected_failure"
    assert error.postgres.message =~ "password_changed=t"
    assert error.postgres.message =~ "reset_token_consumed=t"

    # Everything rolled back.
    stored = Repo.get!(User, user.id)
    assert stored.hashed_password == original_hash
    assert Password.verify(@password, stored.hashed_password)
    refute Password.verify(@new_password, stored.hashed_password)

    assert token_rows(user.id) == user_tokens_before
    assert {:ok, %{user: found}} = Accounts.verify_session(session)
    assert found.id == user.id

    assert token_rows(other.id) == other_tokens_before
    assert Repo.get!(User, other.id) == other_user_before
    assert {:ok, _} = Accounts.verify_session(other_session)
  end
end
