defmodule PingitServer.Accounts.StaleAuthenticationTest do
  # M1-F S2: a session issued from credentials verified before a password reset must not
  # become valid. Deterministic (sandboxed) orderings; the true concurrent race is in
  # reset_concurrency_test.exs.
  use PingitServer.DataCase, async: true

  alias PingitServer.Accounts
  alias PingitServer.Accounts.{UserToken, User}
  alias PingitServer.Devices

  @password "correct horse battery"
  @new_password "a brand new passphrase"

  defp register!(email) do
    {:ok, :accepted} =
      Accounts.register_user(%{
        email: email,
        password: @password,
        display_name: "Stale Tester",
        timezone: "Etc/UTC",
        locale: "en"
      })

    Repo.get_by!(User, email: email)
  end

  defp device_for!(user) do
    attrs = %{
      "id" => Ecto.UUID.generate(),
      "platform" => "ios",
      "app_version" => "1.0",
      "os_version" => "17.0",
      "model" => "iPhone"
    }

    {:ok, device} = Devices.claim_for_user(user, attrs)
    device
  end

  defp live_sessions(user) do
    Repo.aggregate(
      from(t in UserToken,
        where: t.user_id == ^user.id and t.context == "session" and is_nil(t.revoked_at)
      ),
      :count
    )
  end

  defp reset_with_new_token!(user) do
    {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)
    {:ok, _} = Accounts.reset_password(token, @new_password)
    :ok
  end

  test "login verified before a reset cannot issue a session after it" do
    user = register!("stale-first@example.test")
    {:ok, snapshot} = Accounts.authenticate(user.email, @password)
    device = device_for!(snapshot)

    # The password is reset between verification and session issuance.
    reset_with_new_token!(user)

    assert {:error, :invalid_credentials} = Accounts.issue_session(snapshot, device)
    assert live_sessions(user) == 0
  end

  test "a session issued before a reset is revoked by it" do
    user = register!("session-first@example.test")
    {:ok, current} = Accounts.authenticate(user.email, @password)
    device = device_for!(current)
    {:ok, %{token: session}} = Accounts.issue_session(current, device)

    reset_with_new_token!(user)

    assert {:error, :unauthorized} = Accounts.verify_session(session)
    assert live_sessions(user) == 0
  end

  test "after a reset, a fresh authentication with the new password issues a session" do
    user = register!("fresh@example.test")
    {:ok, stale} = Accounts.authenticate(user.email, @password)
    device = device_for!(stale)
    reset_with_new_token!(user)

    assert {:error, :invalid_credentials} = Accounts.authenticate(user.email, @password)
    assert {:ok, fresh} = Accounts.authenticate(user.email, @new_password)
    assert {:ok, %{token: _}} = Accounts.issue_session(fresh, device)
  end
end
