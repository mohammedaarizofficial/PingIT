defmodule PingitServer.Accounts.ResetTest do
  # M1-F S2: password-reset context (sandboxed). Concurrency is covered in
  # reset_concurrency_test.exs (tag :concurrency).
  use PingitServer.DataCase, async: true

  alias PingitServer.Accounts
  alias PingitServer.Accounts.{Password, Token, User, UserToken}
  alias PingitServer.Devices

  @password "correct horse battery"
  @new_password "a brand new passphrase"

  defp register!(email) do
    {:ok, :accepted} =
      Accounts.register_user(%{
        email: email,
        password: @password,
        display_name: "Reset Tester",
        timezone: "Etc/UTC",
        locale: "en"
      })

    Repo.get_by!(User, email: email)
  end

  defp session_for!(user) do
    device_attrs = %{
      "id" => Ecto.UUID.generate(),
      "platform" => "ios",
      "app_version" => "1.0",
      "os_version" => "17.0",
      "model" => "iPhone"
    }

    {:ok, device} = Devices.claim_for_user(user, device_attrs)
    {:ok, %{token: token}} = Accounts.issue_session(user, device)
    token
  end

  defp reset_tokens(user) do
    Repo.all(from t in UserToken, where: t.user_id == ^user.id and t.context == "reset_password")
  end

  defp active_reset_count(user) do
    Repo.aggregate(
      from(t in UserToken,
        where: t.user_id == ^user.id and t.context == "reset_password" and is_nil(t.revoked_at)
      ),
      :count
    )
  end

  describe "create_password_reset_token/2" do
    test "returns a 43-character URL-safe token that decodes to 32 bytes, with a one-hour expiry" do
      user = register!("create@example.test")

      assert {:ok, %{token: token, expires_at: expires_at}} =
               Accounts.create_password_reset_token(user.id, user.email)

      assert byte_size(token) == 43
      assert {:ok, raw} = Token.decode(token)
      assert byte_size(raw) == 32
      assert DateTime.diff(expires_at, DateTime.utc_now(), :second) in 3590..3600
    end

    test "persists only the SHA-256 hash, never the raw token or the encoded form" do
      user = register!("hashonly@example.test")
      {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)
      {:ok, raw} = Token.decode(token)

      [row] = reset_tokens(user)
      assert row.token_hash == Token.hash(raw)
      refute row.token_hash == raw
      refute row.sent_to == token
      assert row.context == "reset_password"
      assert row.device_id == nil
      assert row.sent_to == user.email

      refute Repo.exists?(from t in UserToken, where: t.token_hash == ^raw)
    end

    test "returns user_not_found for an unknown user" do
      assert {:error, :user_not_found} =
               Accounts.create_password_reset_token(Ecto.UUID.generate(), "nobody@example.test")
    end

    test "a new request revokes earlier unused reset tokens, leaving one active" do
      user = register!("replace@example.test")
      {:ok, %{token: first}} = Accounts.create_password_reset_token(user.id, user.email)
      {:ok, %{token: second}} = Accounts.create_password_reset_token(user.id, user.email)

      assert active_reset_count(user) == 1
      assert {:error, :invalid_token} = Accounts.reset_password(first, @new_password)
      assert {:ok, _user} = Accounts.reset_password(second, @new_password)
    end

    test "the database rejects a second unrevoked reset token for one user (partial unique index)" do
      user = register!("dbindex@example.test")
      {:ok, _} = Accounts.create_password_reset_token(user.id, user.email)

      assert_raise Ecto.ConstraintError, fn ->
        Repo.transaction(fn ->
          %UserToken{}
          |> UserToken.server_changeset(%{
            user_id: user.id,
            context: "reset_password",
            token_hash: Token.hash(Token.generate()),
            sent_to: user.email,
            expires_at: DateTime.add(DateTime.utc_now(), 3600, :second)
          })
          |> Repo.insert!()
        end)
      end

      assert active_reset_count(user) == 1
    end

    test "other users' reset tokens are not revoked" do
      user = register!("scope-a@example.test")
      other = register!("scope-b@example.test")
      {:ok, %{token: other_token}} = Accounts.create_password_reset_token(other.id, other.email)

      {:ok, _} = Accounts.create_password_reset_token(user.id, user.email)

      assert {:ok, _} = Accounts.reset_password(other_token, @new_password)
    end
  end

  describe "reset_password/2" do
    test "updates the password with Argon2id and the new password verifies" do
      user = register!("argon@example.test")
      {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)

      assert {:ok, returned} = Accounts.reset_password(token, @new_password)
      assert returned.hashed_password == nil

      stored = Repo.get!(User, user.id)
      assert String.starts_with?(stored.hashed_password, "$argon2id$")
      assert Password.verify(@new_password, stored.hashed_password)
      refute Password.verify(@password, stored.hashed_password)
    end

    test "consumes the token: a second use is rejected" do
      user = register!("reuse@example.test")
      {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)

      assert {:ok, _} = Accounts.reset_password(token, @new_password)
      assert {:error, :invalid_token} = Accounts.reset_password(token, "yet another passphrase")
    end

    test "revokes every session of the user" do
      user = register!("sessions@example.test")
      session_a = session_for!(user)
      session_b = session_for!(user)
      {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)

      assert {:ok, _} = Accounts.reset_password(token, @new_password)

      assert {:error, :unauthorized} = Accounts.verify_session(session_a)
      assert {:error, :unauthorized} = Accounts.verify_session(session_b)
    end

    test "leaves other users' sessions unchanged" do
      user = register!("sessions-a@example.test")
      other = register!("sessions-b@example.test")
      other_session = session_for!(other)
      {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)

      assert {:ok, _} = Accounts.reset_password(token, @new_password)

      assert {:ok, %{user: found}} = Accounts.verify_session(other_session)
      assert found.id == other.id
    end

    test "revokes all remaining unused reset tokens of the user after success" do
      user = register!("remaining@example.test")
      {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)

      assert {:ok, _} = Accounts.reset_password(token, @new_password)

      assert active_reset_count(user) == 0
    end

    test "an invalid, malformed or unknown token returns the same generic error" do
      user = register!("generic@example.test")
      {:ok, _} = Accounts.create_password_reset_token(user.id, user.email)

      for bad <- ["", "not-a-token", String.duplicate("A", 43), nil, 123] do
        assert {:error, :invalid_token} = Accounts.reset_password(bad, @new_password)
      end
    end

    test "an expired token is rejected and not consumed" do
      user = register!("expired@example.test")
      {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)

      Repo.update_all(
        from(t in UserToken, where: t.user_id == ^user.id and t.context == "reset_password"),
        set: [expires_at: DateTime.add(DateTime.utc_now(), -60, :second)]
      )

      assert {:error, :invalid_token} = Accounts.reset_password(token, @new_password)
      assert Password.verify(@password, Repo.get!(User, user.id).hashed_password)
    end

    # The sandbox runs each test in one transaction, so PostgreSQL now() is frozen for the
    # whole test. That makes the expiry boundary deterministic with no sleeps.
    defp set_expiry_offset!(user, seconds) do
      Repo.query!(
        "UPDATE user_tokens SET expires_at = (now() AT TIME ZONE 'UTC') + make_interval(secs => $2) " <>
          "WHERE user_id = $1 AND context = 'reset_password'",
        [Ecto.UUID.dump!(user.id), seconds]
      )
    end

    test "creation computes expires_at as exactly database now + 1 hour" do
      user = register!("clock@example.test")

      {:ok, %{token: token, expires_at: expires_at}} =
        Accounts.create_password_reset_token(user.id, user.email)

      %{rows: [[db_now]]} = Repo.query!("SELECT now() AT TIME ZONE 'UTC'")
      db_now = DateTime.from_naive!(db_now, "Etc/UTC")

      assert DateTime.diff(expires_at, db_now, :microsecond) == 3_600_000_000
      assert [%{expires_at: ^expires_at}] = reset_tokens(user)
      assert {:ok, _} = Accounts.reset_password(token, @new_password)
    end

    test "a token one second before expiry is accepted" do
      user = register!("justbefore@example.test")
      {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)
      set_expiry_offset!(user, 1.0)

      assert {:ok, _} = Accounts.reset_password(token, @new_password)
    end

    test "a token expiring exactly now is rejected (expires_at must be strictly later)" do
      user = register!("atexpiry@example.test")
      {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)
      set_expiry_offset!(user, 0.0)

      assert {:error, :invalid_token} = Accounts.reset_password(token, @new_password)
      assert Password.verify(@password, Repo.get!(User, user.id).hashed_password)
    end

    test "a token one second past expiry is rejected and not consumed" do
      user = register!("pastexpiry@example.test")
      {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)
      set_expiry_offset!(user, -1.0)

      assert {:error, :invalid_token} = Accounts.reset_password(token, @new_password)
      assert [%{revoked_at: nil}] = reset_tokens(user)
    end

    test "password policy is checked before the token: a short password never discloses token validity" do
      user = register!("order@example.test")
      {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)

      assert {:error, :invalid_password, changeset} = Accounts.reset_password("garbage", "short")
      assert changeset.errors[:password]

      assert {:error, :invalid_password, _} = Accounts.reset_password("not-a-token", "short")

      # The failed password attempt did not consume the token.
      assert {:ok, _} = Accounts.reset_password(token, @new_password)
    end

    test "a rejected token leaves the password and all sessions unchanged" do
      user = register!("rollback@example.test")
      session = session_for!(user)

      assert {:error, :invalid_token} =
               Accounts.reset_password(Token.encode(Token.generate()), @new_password)

      assert Password.verify(@password, Repo.get!(User, user.id).hashed_password)
      assert {:ok, _} = Accounts.verify_session(session)
    end
  end
end
