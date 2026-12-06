defmodule PingitServer.AccountsDevicesDatabaseTest do
  # Database invariants for users, devices and user_tokens
  # (docs/module-1-authentication.md sections 10 and 15). Schema-level checks use the
  # schema changesets; database-level checks use raw SQL so they do not depend on
  # the schema mapping.
  use PingitServer.DataCase, async: true

  alias PingitServer.Accounts.{User, UserToken}
  alias PingitServer.Devices.{Device, DeviceOwnership}

  # --- helpers ---------------------------------------------------------------

  defp unique_email(prefix \\ "user"),
    do: "#{prefix}#{System.unique_integer([:positive])}@example.com"

  defp user_attrs(overrides) do
    Map.merge(
      %{
        email: unique_email(),
        hashed_password: "placeholder-not-a-real-hash",
        display_name: "Test User",
        timezone: "Europe/London"
      },
      overrides
    )
  end

  defp insert_user!(overrides \\ %{}) do
    %User{} |> User.server_changeset(user_attrs(overrides)) |> Repo.insert!()
  end

  defp device_attrs(_user, overrides \\ %{}) do
    Map.merge(
      %{
        id: Ecto.UUID.generate(),
        platform: "ios",
        app_version: "1.0.0",
        os_version: "17.0",
        model: "iPhone"
      },
      overrides
    )
  end

  defp insert_device!(user, overrides \\ %{}) do
    %Device{} |> Device.server_changeset(device_attrs(user, overrides)) |> Repo.insert!()
  end

  defp future_expiry do
    DateTime.utc_now()
    |> DateTime.add(60 * 60 * 24 * 60, :second)
    |> DateTime.truncate(:microsecond)
  end

  defp token_attrs(user, overrides) do
    Map.merge(
      %{
        user_id: user.id,
        context: "session",
        token_hash: :crypto.strong_rand_bytes(32),
        expires_at: future_expiry()
      },
      overrides
    )
  end

  defp insert_token!(user, overrides \\ %{}) do
    %UserToken{} |> UserToken.server_changeset(token_attrs(user, overrides)) |> Repo.insert!()
  end

  # A session token must reference the device and the active ownership it was issued under
  # (user_tokens_session_ownership_check, user_tokens_ownership_fkey).
  defp insert_session_token!(user, device, overrides \\ %{}) do
    ownership =
      DeviceOwnership.claim_changeset(device.id, user.id, DateTime.utc_now()) |> Repo.insert!()

    insert_token!(
      user,
      Map.merge(
        %{context: "session", device_id: device.id, ownership_id: ownership.id},
        overrides
      )
    )
  end

  # Runs fun inside a savepoint so a database error does not poison the sandbox
  # transaction, then asserts the Postgres error code.
  defp assert_pg_error(code, fun) do
    error = assert_raise Postgrex.Error, fn -> Repo.transaction(fn -> fun.() end) end
    assert error.postgres.code == code
  end

  defp uuid_bin(id), do: Ecto.UUID.dump!(id)

  # --- citext and users -------------------------------------------------------

  test "the citext extension is installed" do
    assert %{rows: [[1]]} =
             Repo.query!("SELECT count(*) FROM pg_extension WHERE extname = 'citext'")
  end

  test "email uniqueness is case-insensitive" do
    insert_user!(%{email: "Mixed.Case@Example.com"})

    assert {:error, changeset} =
             %User{}
             |> User.server_changeset(user_attrs(%{email: "mixed.case@EXAMPLE.com"}))
             |> Repo.insert()

    assert errors_on(changeset).email == ["has already been taken"]
  end

  test "email uniqueness is enforced by the database when only the letter case differs" do
    insert_user!(%{email: "same@example.com"})

    assert_pg_error(:unique_violation, fn ->
      Repo.query!(
        "INSERT INTO users (id, email, hashed_password, display_name, timezone, inserted_at, updated_at) " <>
          "VALUES ($1, 'SAME@example.com', 'x', 'n', 'UTC', now(), now())",
        [uuid_bin(Ecto.UUID.generate())]
      )
    end)
  end

  test "distinct email addresses are accepted" do
    insert_user!(%{email: "first@example.com"})
    assert %User{} = insert_user!(%{email: "second@example.com"})
  end

  test "locale and settings have database defaults" do
    id = Ecto.UUID.generate()

    Repo.query!(
      "INSERT INTO users (id, email, hashed_password, display_name, timezone, inserted_at, updated_at) " <>
        "VALUES ($1, $2, 'x', 'n', 'UTC', now(), now())",
      [uuid_bin(id), unique_email("defaults")]
    )

    assert %{rows: [["en", "{}"]]} =
             Repo.query!("SELECT locale, settings::text FROM users WHERE id = $1", [uuid_bin(id)])
  end

  test "email, hashed_password and display_name are NOT NULL in the database" do
    assert_pg_error(:not_null_violation, fn ->
      Repo.query!(
        "INSERT INTO users (id, email, hashed_password, display_name, timezone, inserted_at, updated_at) " <>
          "VALUES ($1, 'a@example.com', NULL, 'n', 'UTC', now(), now())",
        [uuid_bin(Ecto.UUID.generate())]
      )
    end)

    assert_pg_error(:not_null_violation, fn ->
      Repo.query!(
        "INSERT INTO users (id, email, hashed_password, display_name, timezone, inserted_at, updated_at) " <>
          "VALUES ($1, 'b@example.com', 'x', NULL, 'UTC', now(), now())",
        [uuid_bin(Ecto.UUID.generate())]
      )
    end)
  end

  # --- devices ---------------------------------------------------------------

  test "device platform accepts ios and android" do
    user = insert_user!()
    assert %Device{platform: "ios"} = insert_device!(user, %{platform: "ios"})
    assert %Device{platform: "android"} = insert_device!(user, %{platform: "android"})
  end

  test "device platform rejects other values" do
    user = insert_user!()

    assert {:error, changeset} =
             %Device{}
             |> Device.server_changeset(device_attrs(user, %{platform: "windows"}))
             |> Repo.insert()

    assert errors_on(changeset).platform == ["is invalid"]
  end

  test "the database rejects an invalid platform even without the schema" do
    assert_pg_error(:check_violation, fn ->
      Repo.query!(
        "INSERT INTO devices (id, platform, app_version, os_version, model, inserted_at, updated_at) " <>
          "VALUES ($1, 'windows', '1', '1', 'm', now(), now())",
        [uuid_bin(Ecto.UUID.generate())]
      )
    end)
  end

  # M7a-1b (devices_live_metadata_check relaxed) and M7b (no owner column): a live device needs the four
  # metadata fields and nothing else. It has no devices.user_id.
  test "a live device with metadata is accepted without any owner column" do
    assert %{num_rows: 1} =
             Repo.query!(
               "INSERT INTO devices (id, platform, app_version, os_version, model, inserted_at, updated_at) " <>
                 "VALUES ($1, 'ios', '1', '1', 'm', now(), now())",
               [uuid_bin(Ecto.UUID.generate())]
             )
  end

  test "a live device still requires app_version, os_version, model and updated_at" do
    # Each fragment supplies app_version, os_version, model, updated_at, with one required value NULL.
    # inserted_at is always now().
    for values <- [
          "NULL, '1', 'm', now()",
          "'1', NULL, 'm', now()",
          "'1', '1', NULL, now()",
          "'1', '1', 'm', NULL"
        ] do
      assert_pg_error(:check_violation, fn ->
        Repo.query!(
          "INSERT INTO devices (id, platform, app_version, os_version, model, updated_at, inserted_at) " <>
            "VALUES ($1, 'ios', #{values}, now())",
          [uuid_bin(Ecto.UUID.generate())]
        )
      end)
    end
  end

  test "a revoked tombstone with every metadata field NULL is accepted" do
    assert %{num_rows: 1} =
             Repo.query!(
               "INSERT INTO devices (id, platform, app_version, os_version, model, revoked_at, updated_at, inserted_at) " <>
                 "VALUES ($1, 'ios', NULL, NULL, NULL, now(), NULL, now())",
               [uuid_bin(Ecto.UUID.generate())]
             )
  end

  # M7b: devices_tombstone_scrub_check is recreated without the user_id condition. Every other scrub
  # condition must still reject a revoked row that keeps a prohibited value.
  test "a revoked device is rejected when any scrubbed field is still populated" do
    for {column, value_sql} <- [
          {"app_version", "'1'"},
          {"os_version", "'1'"},
          {"model", "'m'"},
          {"push_token", "'tok'"},
          {"last_seen_at", "now()"},
          {"last_planner_run_at", "now()"},
          {"updated_at", "now()"},
          {"capabilities", "'{\"x\": 1}'::jsonb"},
          {"planned_region_count", "1"}
        ] do
      assert_pg_error(:check_violation, fn ->
        Repo.query!(
          "INSERT INTO devices (id, platform, revoked_at, inserted_at, #{column}) " <>
            "VALUES ($1, 'ios', now(), now(), #{value_sql})",
          [uuid_bin(Ecto.UUID.generate())]
        )
      end)
    end
  end

  test "the device id is client-supplied and required" do
    user = insert_user!()

    attrs = device_attrs(user) |> Map.delete(:id)
    assert {:error, changeset} = %Device{} |> Device.server_changeset(attrs) |> Repo.insert()
    assert errors_on(changeset).id == ["can't be blank"]
  end

  test "a duplicate device id is rejected by the primary key" do
    user = insert_user!()
    device = insert_device!(user)

    assert_raise Ecto.ConstraintError, fn ->
      %Device{} |> Device.server_changeset(device_attrs(user, %{id: device.id})) |> Repo.insert()
    end
  end

  test "push_token is unique when set, and several NULL push tokens are allowed" do
    user = insert_user!()
    insert_device!(user)
    insert_device!(user)

    insert_device!(user, %{push_token: "token-abc"})

    assert {:error, changeset} =
             %Device{}
             |> Device.server_changeset(device_attrs(user, %{push_token: "token-abc"}))
             |> Repo.insert()

    assert errors_on(changeset).push_token == ["has already been taken"]
  end

  test "capabilities and planned_region_count have database defaults" do
    id = Ecto.UUID.generate()

    Repo.query!(
      "INSERT INTO devices (id, platform, app_version, os_version, model, inserted_at, updated_at) " <>
        "VALUES ($1, 'ios', '1', '1', 'm', now(), now())",
      [uuid_bin(id)]
    )

    assert %{rows: [["{}", 0]]} =
             Repo.query!(
               "SELECT capabilities::text, planned_region_count FROM devices WHERE id = $1",
               [uuid_bin(id)]
             )
  end

  # --- user_tokens -----------------------------------------------------------

  test "token_hash is unique" do
    user = insert_user!()
    hash = :crypto.strong_rand_bytes(32)
    insert_token!(user, %{token_hash: hash, context: "reset_password"})

    assert {:error, changeset} =
             %UserToken{}
             |> UserToken.server_changeset(
               token_attrs(user, %{token_hash: hash, context: "reset_password"})
             )
             |> Repo.insert()

    assert errors_on(changeset).token_hash == ["has already been taken"]
  end

  test "token_hash must be exactly 32 bytes" do
    user = insert_user!()

    for size <- [31, 33] do
      assert {:error, changeset} =
               %UserToken{}
               |> UserToken.server_changeset(
                 token_attrs(user, %{
                   token_hash: :crypto.strong_rand_bytes(size),
                   context: "reset_password"
                 })
               )
               |> Repo.insert()

      assert errors_on(changeset).token_hash == ["is invalid"]
    end

    assert %UserToken{} =
             insert_token!(user, %{
               token_hash: :crypto.strong_rand_bytes(32),
               context: "reset_password"
             })
  end

  test "the database rejects a token_hash that is not 32 bytes" do
    user = insert_user!()

    for size <- [31, 33] do
      assert_pg_error(:check_violation, fn ->
        Repo.query!(
          "INSERT INTO user_tokens (id, user_id, context, token_hash, expires_at, inserted_at) " <>
            "VALUES ($1, $2, 'reset_password', $3, now(), now())",
          [uuid_bin(Ecto.UUID.generate()), uuid_bin(user.id), :crypto.strong_rand_bytes(size)]
        )
      end)
    end
  end

  test "context accepts session, reset_password and confirm only" do
    user = insert_user!()

    device = insert_device!(user)
    assert %UserToken{context: "session"} = insert_session_token!(user, device)

    for context <- ~w(reset_password confirm) do
      assert %UserToken{context: ^context} = insert_token!(user, %{context: context})
    end

    assert {:error, changeset} =
             %UserToken{}
             |> UserToken.server_changeset(token_attrs(user, %{context: "other"}))
             |> Repo.insert()

    assert errors_on(changeset).context == ["is invalid"]
  end

  test "the database rejects an unknown context even without the schema" do
    user = insert_user!()

    assert_pg_error(:check_violation, fn ->
      Repo.query!(
        "INSERT INTO user_tokens (id, user_id, context, token_hash, expires_at, inserted_at) " <>
          "VALUES ($1, $2, 'other', $3, now(), now())",
        [uuid_bin(Ecto.UUID.generate()), uuid_bin(user.id), :crypto.strong_rand_bytes(32)]
      )
    end)
  end

  test "inserted_at and expires_at are required by the database" do
    user = insert_user!()

    assert_pg_error(:not_null_violation, fn ->
      Repo.query!(
        "INSERT INTO user_tokens (id, user_id, context, token_hash) " <>
          "VALUES ($1, $2, 'reset_password', $3)",
        [uuid_bin(Ecto.UUID.generate()), uuid_bin(user.id), :crypto.strong_rand_bytes(32)]
      )
    end)

    assert_pg_error(:not_null_violation, fn ->
      Repo.query!(
        "INSERT INTO user_tokens (id, user_id, context, token_hash, inserted_at) " <>
          "VALUES ($1, $2, 'reset_password', $3, now())",
        [uuid_bin(Ecto.UUID.generate()), uuid_bin(user.id), :crypto.strong_rand_bytes(32)]
      )
    end)
  end

  test "device_id is optional on a non-session token" do
    user = insert_user!()
    assert %UserToken{device_id: nil} = insert_token!(user, %{context: "reset_password"})
  end

  test "a session token requires a device and an ownership" do
    user = insert_user!()

    assert_pg_error(:check_violation, fn ->
      Repo.query!(
        "INSERT INTO user_tokens (id, user_id, context, token_hash, expires_at, inserted_at) " <>
          "VALUES ($1, $2, 'session', $3, now(), now())",
        [uuid_bin(Ecto.UUID.generate()), uuid_bin(user.id), :crypto.strong_rand_bytes(32)]
      )
    end)
  end

  # --- foreign keys and cascades -----------------------------------------------

  # M7b: devices have no owner column, so deleting a user does not delete device identities. The user's
  # tokens and ownership rows are still removed, and other users are not affected. Identities with no
  # owner are retained until the approved cleanup service runs.
  test "deleting a user removes its tokens and leaves device identities and other users alone" do
    user_a = insert_user!()
    user_b = insert_user!()

    device_a = insert_device!(user_a)
    device_b = insert_device!(user_b)
    token_a = insert_session_token!(user_a, device_a)
    token_b = insert_session_token!(user_b, device_b)

    Repo.delete!(user_a)

    assert Repo.get(Device, device_a.id)
    refute Repo.get(UserToken, token_a.id)
    assert Repo.get(Device, device_b.id)
    assert Repo.get(UserToken, token_b.id)
  end

  test "a device with ownership history cannot be deleted; its tokens and the device stay" do
    user = insert_user!()
    device = insert_device!(user)
    bound = insert_session_token!(user, device)
    unbound = insert_token!(user, %{context: "reset_password"})

    # The ownership row restricts the device (device_ownerships.device_id is ON DELETE RESTRICT).
    # Ecto raises a ConstraintError here because no changeset maps this constraint.
    assert_raise Ecto.ConstraintError, fn -> Repo.transaction(fn -> Repo.delete!(device) end) end

    assert Repo.get(Device, device.id)
    assert Repo.get(UserToken, bound.id)
    assert Repo.get(UserToken, unbound.id)
  end

  # A designation is a pair: the device and its active ownership (designation pairing constraint).
  defp designate!(user, device) do
    ownership = claim_ownership!(user, device)

    user
    |> User.server_changeset(%{reminder_ownership_id: ownership.id})
    |> Repo.update!()
  end

  defp claim_ownership!(user, device) do
    DeviceOwnership.claim_changeset(device.id, user.id, DateTime.utc_now()) |> Repo.insert!()
  end

  test "a designated device with ownership cannot be deleted, so the designation cannot dangle" do
    user = insert_user!()
    device = insert_device!(user)
    designated = designate!(user, device)
    assert PingitServerWeb.AuthHelpers.reminder_device_id(designated) == device.id

    assert_raise Ecto.ConstraintError, fn -> Repo.transaction(fn -> Repo.delete!(device) end) end

    assert PingitServerWeb.AuthHelpers.reminder_device_id(user.id) == device.id
  end

  test "a user can designate one of their own devices as the reminder device" do
    user = insert_user!()
    device = insert_device!(user)

    assert PingitServerWeb.AuthHelpers.reminder_device_id(designate!(user, device)) == device.id
  end

  test "reminder_ownership_id must reference an existing ownership" do
    user = insert_user!()

    assert {:error, changeset} =
             user
             |> User.server_changeset(%{reminder_ownership_id: Ecto.UUID.generate()})
             |> Repo.update()

    assert errors_on(changeset).reminder_ownership_id == ["does not exist"]
  end

  test "a device changeset has no owner column: user_id is not cast and the identity needs none" do
    attrs = %{
      id: Ecto.UUID.generate(),
      user_id: Ecto.UUID.generate(),
      platform: "ios",
      app_version: "1.0.0",
      os_version: "17.0",
      model: "iPhone"
    }

    assert {:ok, device} = %Device{} |> Device.server_changeset(attrs) |> Repo.insert()
    refute Map.has_key?(device, :user_id)
  end
end
