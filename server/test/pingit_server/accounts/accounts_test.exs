defmodule PingitServer.Accounts.AccountsTest do
  # Accounts context behaviour (module-1-authentication.md sections 5.1-5.3, 6, 7, 11, 12).
  # Test-only placeholder strings. They are not real credentials.
  use PingitServer.DataCase, async: true

  alias PingitServer.Accounts
  alias PingitServer.Accounts.{Password, Token, User, UserToken}
  alias PingitServer.Devices
  alias PingitServer.Devices.Device
  alias PingitServer.Repo

  @password "correct horse battery"

  defp unique_email, do: "user#{System.unique_integer([:positive])}@example.com"

  # Etc/UTC is the only zone the stdlib accepts without a tz database (see TimeZone).
  defp register_params(email, overrides \\ %{}) do
    Map.merge(
      %{
        "email" => email,
        "password" => @password,
        "display_name" => "Test User",
        "timezone" => "Etc/UTC",
        "locale" => "en"
      },
      overrides
    )
  end

  defp register_and_fetch(email \\ unique_email()) do
    assert {:ok, :accepted} = Accounts.register_user(register_params(email))
    {:ok, user} = Accounts.authenticate(email, @password)
    user
  end

  defp claim_device(user, id \\ Ecto.UUID.generate()) do
    {:ok, device} =
      Devices.claim_for_user(user, %{
        "id" => id,
        "platform" => "ios",
        "app_version" => "1.0.0",
        "os_version" => "17.0",
        "model" => "iPhone"
      })

    device
  end

  # A valid revoked tombstone. Setting revoked_at alone violates devices_tombstone_scrub_check, so
  # every scrubbed field is cleared in the same UPDATE (updated_at stays NULL, as the constraint requires).
  defp revoke_device!(%Device{id: device_id}) do
    now = DateTime.utc_now() |> DateTime.truncate(:microsecond)

    {1, _} =
      Repo.update_all(from(d in Device, where: d.id == ^device_id),
        set: [
          revoked_at: now,
          app_version: nil,
          os_version: nil,
          model: nil,
          push_token: nil,
          last_seen_at: nil,
          last_planner_run_at: nil,
          capabilities: %{},
          planned_region_count: 0,
          updated_at: nil
        ]
      )

    Repo.get!(Device, device_id)
  end

  describe "register_user/1" do
    test "creates an account and returns the neutral accepted result" do
      email = unique_email()

      assert Accounts.register_user(register_params(email)) == {:ok, :accepted}
      assert %User{} = Repo.get_by(User, email: email)
    end

    test "stores an Argon2id hash, never the password" do
      email = unique_email()
      assert {:ok, :accepted} = Accounts.register_user(register_params(email))

      user = Repo.get_by!(User, email: email)

      assert String.starts_with?(user.hashed_password, "$argon2id$")
      refute String.contains?(user.hashed_password, @password)
      assert Password.verify(@password, user.hashed_password)
    end

    test "a duplicate email returns the same result as a new one and creates no second row" do
      email = unique_email()

      assert Accounts.register_user(register_params(email)) == {:ok, :accepted}
      assert Accounts.register_user(register_params(email)) == {:ok, :accepted}

      assert Accounts.register_user(register_params(email)) ==
               Accounts.register_user(register_params(unique_email()))

      assert Repo.aggregate(from(u in User, where: u.email == ^email), :count) == 1
    end

    test "a duplicate that differs only in letter case is treated as a duplicate" do
      email = unique_email()
      assert {:ok, :accepted} = Accounts.register_user(register_params(email))

      assert Accounts.register_user(register_params(String.upcase(email))) == {:ok, :accepted}
      assert Repo.aggregate(from(u in User, where: u.email == ^email), :count) == 1
    end

    test "rejects a password shorter than 12 characters" do
      email = unique_email()

      assert {:error, changeset} =
               Accounts.register_user(register_params(email, %{"password" => "short"}))

      assert errors_on(changeset).password != []
      refute Repo.get_by(User, email: email)
    end

    test "rejects a password over 1024 bytes" do
      assert {:error, changeset} =
               Accounts.register_user(
                 register_params(unique_email(), %{"password" => String.duplicate("a", 1025)})
               )

      assert errors_on(changeset).password != []
    end

    test "returns an error for a missing email without revealing anything about accounts" do
      assert {:error, changeset} = Accounts.register_user(register_params(nil))
      assert errors_on(changeset).email != []
    end

    test "invalid input errors do not expose the password" do
      canary = "CANARY"

      assert {:error, changeset} =
               Accounts.register_user(register_params(unique_email(), %{"password" => canary}))

      refute inspect(changeset) =~ canary
      refute Enum.any?(Map.values(errors_on(changeset)), &(inspect(&1) =~ canary))
    end

    test "ignores server-owned and ownership fields supplied by the client" do
      email = unique_email()
      other = register_and_fetch()

      malicious = %{
        "hashed_password" => "attacker-chosen-value",
        "user_id" => other.id,
        "id" => Ecto.UUID.generate(),
        "reminder_device_id" => Ecto.UUID.generate(),
        "settings" => %{"quiet_hours" => true},
        "confirmed_at" => "2020-01-01T00:00:00Z",
        "inserted_at" => "2020-01-01T00:00:00Z"
      }

      assert {:ok, :accepted} = Accounts.register_user(register_params(email, malicious))

      user = Repo.get_by!(User, email: email)
      refute user.hashed_password == "attacker-chosen-value"
      assert Password.verify(@password, user.hashed_password)
      refute user.id == other.id
      assert user.settings == %{}
      assert user.confirmed_at == nil
      assert PingitServerWeb.AuthHelpers.reminder_device_id(user) == nil
    end

    test "normalises the email by trimming whitespace and lowercasing it" do
      assert {:ok, :accepted} =
               Accounts.register_user(register_params("  Mixed.Case@Example.COM  "))

      assert %User{email: "mixed.case@example.com"} =
               Repo.get_by!(User, email: "mixed.case@example.com")

      assert {:ok, %User{}} = Accounts.authenticate("MIXED.CASE@example.com", @password)
    end

    test "rejects a malformed email" do
      assert {:error, changeset} = Accounts.register_user(register_params("not-an-email"))
      assert errors_on(changeset).email != []
    end

    test "rejects a NUL byte in the email without raising" do
      assert {:error, changeset} =
               Accounts.register_user(register_params("a\u0000b@example.com"))

      assert errors_on(changeset).email != []
    end

    test "accepts an email of exactly 254 bytes and rejects 255 bytes" do
      at_limit = String.duplicate("a", 249) <> "@x.co"
      over_limit = String.duplicate("a", 250) <> "@x.co"

      assert byte_size(at_limit) == 254
      assert {:ok, :accepted} = Accounts.register_user(register_params(at_limit))

      assert byte_size(over_limit) == 255
      assert {:error, changeset} = Accounts.register_user(register_params(over_limit))
      assert errors_on(changeset).email != []
    end

    test "rejects an unsupported locale" do
      assert {:error, changeset} =
               Accounts.register_user(register_params(unique_email(), %{"locale" => "fr"}))

      assert errors_on(changeset).locale != []
    end

    test "rejects an invalid time zone and accepts Etc/UTC" do
      assert {:error, changeset} =
               Accounts.register_user(
                 register_params(unique_email(), %{"timezone" => "Not/AZone"})
               )

      assert errors_on(changeset).timezone != []

      assert {:ok, :accepted} = Accounts.register_user(register_params(unique_email()))
    end

    test "accepts full IANA zones from the tzdata database" do
      for zone <- ["Europe/London", "America/New_York", "Asia/Riyadh"] do
        assert {:ok, :accepted} =
                 Accounts.register_user(register_params(unique_email(), %{"timezone" => zone}))
      end
    end

    test "rejects a zone name that is not in the IANA database" do
      assert {:error, changeset} =
               Accounts.register_user(
                 register_params(unique_email(), %{"timezone" => "Mars/Olympus"})
               )

      assert errors_on(changeset).timezone != []
    end

    test "display_name accepts exactly 100 graphemes and rejects 101" do
      at_limit = String.duplicate("a", 100)
      over_limit = String.duplicate("a", 101)

      assert {:ok, :accepted} =
               Accounts.register_user(
                 register_params(unique_email(), %{"display_name" => at_limit})
               )

      assert {:error, changeset} =
               Accounts.register_user(
                 register_params(unique_email(), %{"display_name" => over_limit})
               )

      assert errors_on(changeset).display_name != []
    end

    test "display_name counts grapheme clusters, not bytes" do
      # 100 combining-mark graphemes are 200 code points: still within the limit.
      combined = String.duplicate("é", 100)

      assert {:ok, :accepted} =
               Accounts.register_user(
                 register_params(unique_email(), %{"display_name" => combined})
               )
    end

    test "rejects a NUL byte in display_name and in timezone without raising" do
      assert {:error, name_cs} =
               Accounts.register_user(
                 register_params(unique_email(), %{"display_name" => "Al\u0000ice"})
               )

      assert errors_on(name_cs).display_name != []

      assert {:error, zone_cs} =
               Accounts.register_user(
                 register_params(unique_email(), %{"timezone" => "Etc/UTC\u0000"})
               )

      assert errors_on(zone_cs).timezone != []
    end

    test "rejects a NUL byte in the password without raising" do
      assert {:error, changeset} =
               Accounts.register_user(
                 register_params(unique_email(), %{"password" => "correct\u0000horse battery"})
               )

      assert errors_on(changeset).password != []
    end

    test "non-map input is treated as empty params" do
      assert {:error, changeset} = Accounts.register_user("not a map")
      assert errors_on(changeset).email != []
    end
  end

  describe "authenticate/2" do
    test "returns the user for the correct password" do
      email = unique_email()
      registered = register_and_fetch(email)

      assert {:ok, %User{id: id}} = Accounts.authenticate(email, @password)
      assert id == registered.id
    end

    test "matches the email case-insensitively" do
      email = unique_email()
      register_and_fetch(email)

      assert {:ok, %User{}} = Accounts.authenticate(String.upcase(email), @password)
    end

    test "uses the same email normalisation as registration (trim and lowercase)" do
      email = unique_email()
      register_and_fetch(email)

      assert {:ok, %User{}} =
               Accounts.authenticate("  " <> String.upcase(email) <> "\t", @password)
    end

    test "a wrong password returns invalid_credentials" do
      email = unique_email()
      register_and_fetch(email)

      assert Accounts.authenticate(email, "wrong password here") == {:error, :invalid_credentials}
    end

    test "an unknown email returns the same result as a wrong password" do
      email = unique_email()
      register_and_fetch(email)

      assert Accounts.authenticate(unique_email(), @password) ==
               Accounts.authenticate(email, "wrong password here")
    end

    test "an oversized password returns the same result" do
      email = unique_email()
      register_and_fetch(email)

      assert Accounts.authenticate(email, String.duplicate("a", 1025)) ==
               {:error, :invalid_credentials}
    end

    test "NUL bytes in email or password return invalid_credentials without raising" do
      email = unique_email()
      register_and_fetch(email)

      assert Accounts.authenticate("a\u0000b@example.com", @password) ==
               {:error, :invalid_credentials}

      assert Accounts.authenticate(email, "correct\u0000horse battery") ==
               {:error, :invalid_credentials}
    end

    test "an over-length email returns invalid_credentials without a lookup" do
      assert Accounts.authenticate(String.duplicate("a", 300) <> "@x.co", @password) ==
               {:error, :invalid_credentials}
    end

    test "non-binary input returns invalid_credentials without raising" do
      assert Accounts.authenticate(nil, nil) == {:error, :invalid_credentials}
      assert Accounts.authenticate(123, "password") == {:error, :invalid_credentials}
      assert Accounts.authenticate("someone@example.com", %{}) == {:error, :invalid_credentials}
    end
  end

  describe "issue_session/2" do
    test "returns a raw token and expiry, and stores only the hash" do
      user = register_and_fetch()
      device = claim_device(user)

      assert {:ok, %{token: token, expires_at: expires_at}} = Accounts.issue_session(user, device)

      assert {:ok, raw} = Token.decode(token)
      assert %UserToken{token_hash: stored} = Repo.get_by!(UserToken, device_id: device.id)
      assert stored == Token.hash(raw)
      refute stored == raw
      assert DateTime.diff(expires_at, DateTime.utc_now(), :day) in 59..60
    end

    test "rejects a device owned by another user" do
      owner = register_and_fetch()
      stranger = register_and_fetch()
      device = claim_device(owner)

      assert Accounts.issue_session(stranger, device) == {:error, :device_unavailable}
    end

    test "rejects a revoked device, even if the caller holds a stale active struct" do
      user = register_and_fetch()
      device = claim_device(user)
      _revoked = revoke_device!(device)

      assert Accounts.issue_session(user, device) == {:error, :device_unavailable}
    end

    test "ownership is decided by device_ownerships, not by the device struct" do
      owner = register_and_fetch()
      stranger = register_and_fetch()
      device = claim_device(owner)

      assert Accounts.issue_session(stranger, device) == {:error, :device_unavailable}
      assert Repo.aggregate(from(t in UserToken, where: t.device_id == ^device.id), :count) == 0
    end

    test "a new login on the same device revokes that device's older session" do
      user = register_and_fetch()
      device = claim_device(user)

      {:ok, %{token: first}} = Accounts.issue_session(user, device)
      {:ok, %{token: second}} = Accounts.issue_session(user, device)

      assert {:error, :unauthorized} = Accounts.verify_session(first)
      assert {:ok, %{user: %User{}}} = Accounts.verify_session(second)
    end

    test "a login on one device leaves another device's session valid" do
      user = register_and_fetch()
      phone = claim_device(user)
      tablet = claim_device(user)

      {:ok, %{token: phone_token}} = Accounts.issue_session(user, phone)
      {:ok, %{token: _tablet_token}} = Accounts.issue_session(user, tablet)

      assert {:ok, %{user: %User{}}} = Accounts.verify_session(phone_token)
    end

    test "leaves exactly one active session per device after sequential logins" do
      user = register_and_fetch()
      device = claim_device(user)

      for _ <- 1..3, do: {:ok, _} = Accounts.issue_session(user, device)

      active =
        from(t in UserToken,
          where: t.device_id == ^device.id and is_nil(t.revoked_at) and t.context == "session"
        )

      assert Repo.aggregate(active, :count) == 1
    end
  end

  describe "verify_session/1" do
    test "accepts an active token and returns the user" do
      user = register_and_fetch()
      device = claim_device(user)
      {:ok, %{token: token}} = Accounts.issue_session(user, device)

      assert {:ok, %{user: %User{id: id}, token: %UserToken{}}} = Accounts.verify_session(token)
      assert id == user.id
    end

    test "rejects malformed, wrong-length and unknown tokens with one result" do
      user = register_and_fetch()
      device = claim_device(user)
      {:ok, %{token: token}} = Accounts.issue_session(user, device)

      for bad <- ["", "not-a-token", String.slice(token, 0, 42), token <> "A", nil, 42] do
        assert Accounts.verify_session(bad) == {:error, :unauthorized}
      end

      unknown = Token.encode(Token.generate())
      assert Accounts.verify_session(unknown) == {:error, :unauthorized}
    end

    test "rejects an expired token" do
      user = register_and_fetch()
      device = claim_device(user)
      {:ok, %{token: token}} = Accounts.issue_session(user, device)
      {:ok, raw} = Token.decode(token)

      past = DateTime.add(DateTime.utc_now(), -60, :second)

      from(t in UserToken, where: t.token_hash == ^Token.hash(raw))
      |> Repo.update_all(set: [expires_at: past])

      assert Accounts.verify_session(token) == {:error, :unauthorized}
    end

    test "rejects a token whose device has been revoked" do
      user = register_and_fetch()
      device = claim_device(user)
      {:ok, %{token: token}} = Accounts.issue_session(user, device)

      _revoked = revoke_device!(device)

      assert Accounts.verify_session(token) == {:error, :unauthorized}
    end

    test "rejects a token whose user has been deleted" do
      user = register_and_fetch()
      device = claim_device(user)
      {:ok, %{token: token}} = Accounts.issue_session(user, device)

      Repo.delete!(user)

      assert Accounts.verify_session(token) == {:error, :unauthorized}
    end

    test "rejects a token stored with an unexpected context" do
      user = register_and_fetch()
      device = claim_device(user)
      raw = Token.generate()

      %UserToken{}
      |> UserToken.server_changeset(%{
        user_id: user.id,
        device_id: device.id,
        context: "confirm",
        token_hash: Token.hash(raw),
        expires_at: DateTime.add(DateTime.utc_now(), 3600, :second)
      })
      |> Repo.insert!()

      assert Accounts.verify_session(Token.encode(raw)) == {:error, :unauthorized}
    end

    test "the first verification after issue does not renew the token" do
      user = register_and_fetch()
      device = claim_device(user)
      {:ok, %{token: token, expires_at: issued_expiry}} = Accounts.issue_session(user, device)

      assert {:ok, %{token: %UserToken{expires_at: verified_expiry}}} =
               Accounts.verify_session(token)

      assert verified_expiry == issued_expiry
    end

    test "renewal is throttled: a recently used token is not renewed" do
      user = register_and_fetch()
      device = claim_device(user)
      {:ok, %{token: token}} = Accounts.issue_session(user, device)
      {:ok, raw} = Token.decode(token)

      recent = DateTime.add(DateTime.utc_now(), -3600, :second) |> DateTime.truncate(:microsecond)

      marked =
        DateTime.add(DateTime.utc_now(), 86_400, :second) |> DateTime.truncate(:microsecond)

      from(t in UserToken, where: t.token_hash == ^Token.hash(raw))
      |> Repo.update_all(set: [last_used_at: recent, expires_at: marked])

      assert {:ok, %{token: %UserToken{expires_at: ^marked}}} = Accounts.verify_session(token)
    end

    test "renewal happens at most once per 24 hours" do
      user = register_and_fetch()
      device = claim_device(user)
      {:ok, %{token: token}} = Accounts.issue_session(user, device)
      {:ok, raw} = Token.decode(token)

      stale =
        DateTime.add(DateTime.utc_now(), -25 * 3600, :second) |> DateTime.truncate(:microsecond)

      short = DateTime.add(DateTime.utc_now(), 86_400, :second) |> DateTime.truncate(:microsecond)

      from(t in UserToken, where: t.token_hash == ^Token.hash(raw))
      |> Repo.update_all(set: [last_used_at: stale, expires_at: short])

      assert {:ok, %{token: %UserToken{expires_at: renewed}}} = Accounts.verify_session(token)
      assert DateTime.diff(renewed, DateTime.utc_now(), :day) in 59..60
    end
  end

  describe "revoke_session/1" do
    test "revokes the token, after which it is rejected" do
      user = register_and_fetch()
      device = claim_device(user)
      {:ok, %{token: token}} = Accounts.issue_session(user, device)

      assert Accounts.revoke_session(token) == {:ok, :revoked}
      assert Accounts.verify_session(token) == {:error, :unauthorized}
    end

    test "a second revoke of the same token is idempotent (already_ended)" do
      user = register_and_fetch()
      device = claim_device(user)
      {:ok, %{token: token}} = Accounts.issue_session(user, device)

      assert {:ok, :revoked} = Accounts.revoke_session(token)
      assert Accounts.revoke_session(token) == {:ok, :already_ended}
    end

    test "revoking one token leaves another device's session active" do
      user = register_and_fetch()
      phone = claim_device(user)
      tablet = claim_device(user)
      {:ok, %{token: phone_token}} = Accounts.issue_session(user, phone)
      {:ok, %{token: tablet_token}} = Accounts.issue_session(user, tablet)

      assert {:ok, :revoked} = Accounts.revoke_session(phone_token)
      assert {:ok, %{user: %User{}}} = Accounts.verify_session(tablet_token)
    end

    test "malformed input is unauthorized" do
      assert Accounts.revoke_session("nope") == {:error, :unauthorized}
      assert Accounts.revoke_session(nil) == {:error, :unauthorized}
    end
  end

  describe "revoked devices" do
    test "a revoked device cannot obtain a new session" do
      user = register_and_fetch()
      device = claim_device(user)
      _revoked = revoke_device!(device)

      assert Accounts.issue_session(user, device) == {:error, :device_unavailable}
    end
  end
end
