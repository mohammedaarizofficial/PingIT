defmodule PingitServer.Repo.Migrations.RetireLegacyDeviceOwnership do
  use Ecto.Migration

  # M7b: retires the legacy ownership columns. device_ownerships is the only authoritative ownership
  # relationship after this migration (DATABASE_SCHEMA.md, "Device identity and account ownership").
  #
  # DEPLOYMENT GATE. Do NOT apply while any R1 instance is running. R1 still writes devices.user_id
  # and users.reminder_device_id, and it would fail after this migration. Every R1 instance must be
  # completely stopped first. Take and verify a backup before applying (docs/DATABASE_BACKUP_RESTORE.md).
  #
  # Retired (explicitly, so no dependency is dropped silently):
  #   * devices.user_id, its foreign key devices_user_id_fkey and its index devices_user_id_index.
  #     The values are non-authoritative first-claimer values. They are discarded, not archived or
  #     used to reconstruct ownership.
  #   * users.reminder_device_id, its index users_reminder_device_id_index, and the pairing
  #     constraints users_reminder_pairing_fkey and users_reminder_pairing_check that depended on it.
  #
  # Replaced, not removed:
  #   * devices_tombstone_scrub_check references devices.user_id. PostgreSQL would drop it silently
  #     with the column, so it is dropped explicitly and recreated, without the user_id condition,
  #     as NOT VALID then VALIDATE, before the column is removed. Every other scrub condition is kept.
  #   * The reminder designation is now the single column users.reminder_ownership_id. The device is
  #     derived from device_ownerships.device_id. The same-user guarantee is the existing foreign key
  #     users_reminder_ownership_fkey (id, reminder_ownership_id) -> device_ownerships(user_id, id),
  #     which is kept unchanged. No new constraint or trigger is added.
  #
  # Kept unchanged: devices_live_metadata_check, devices_platform_check, devices_pkey,
  # devices_push_token_index, users_reminder_ownership_fkey, users_reminder_ownership_index,
  # device_ownerships constraints, and user_tokens ownership constraints.
  #
  # Safety:
  #   * Transactional, with an ACCESS EXCLUSIVE lock on every table touched, following M6.
  #   * Refuses, without repairing anything, if a designation is inconsistent with its ownership.
  #   * No DROP ... CASCADE. A dependency that is not handled here makes the DROP fail, rolling back
  #     the whole migration.
  #
  # Rollback is deliberately unsupported; see down/0.

  def up do
    execute("LOCK TABLE devices, users, user_tokens, device_ownerships IN ACCESS EXCLUSIVE MODE")

    refuse_unless_zero!(
      count("""
      SELECT count(*) FROM users u
      JOIN device_ownerships o ON o.id = u.reminder_ownership_id
      WHERE o.released_at IS NOT NULL
      """),
      "reminder designation(s) that reference a released ownership"
    )

    refuse_unless_zero!(
      count("""
      SELECT count(*) FROM users u
      JOIN device_ownerships o ON o.id = u.reminder_ownership_id
      WHERE o.device_id IS DISTINCT FROM u.reminder_device_id
      """),
      "reminder designation(s) whose device differs from the device of their ownership"
    )

    refuse_unless_zero!(
      count("""
      SELECT count(*) FROM users
      WHERE (reminder_device_id IS NULL) <> (reminder_ownership_id IS NULL)
      """),
      "reminder designation(s) with only one of device and ownership set"
    )

    # INFORMATIONAL ONLY. These two counts are reported and never refuse the migration and never
    # change any row. Logged-out devices legitimately have no active ownership, and devices.user_id
    # is a non-authoritative first-claimer value, so both states are normal.
    report_informational(
      "live device(s) with no active ownership (expected after logout; not a refusal)",
      """
      SELECT count(*) FROM devices d
      WHERE d.revoked_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM device_ownerships o
          WHERE o.device_id = d.id AND o.released_at IS NULL
        )
      """
    )

    report_informational(
      "live device(s) whose legacy devices.user_id differs from the active owner (non-authoritative; not a refusal)",
      """
      SELECT count(*) FROM devices d
      JOIN device_ownerships o ON o.device_id = d.id AND o.released_at IS NULL
      WHERE d.revoked_at IS NULL
        AND d.user_id IS NOT NULL AND d.user_id <> o.user_id
      """
    )

    # Replace the tombstone check first. It references devices.user_id, which is removed below.
    execute("ALTER TABLE devices DROP CONSTRAINT devices_tombstone_scrub_check")

    execute("""
    ALTER TABLE devices
      ADD CONSTRAINT devices_tombstone_scrub_check
      CHECK (
        revoked_at IS NULL
        OR (
          app_version IS NULL
          AND os_version IS NULL
          AND model IS NULL
          AND push_token IS NULL
          AND last_seen_at IS NULL
          AND last_planner_run_at IS NULL
          AND updated_at IS NULL
          AND capabilities = '{}'::jsonb
          AND planned_region_count = 0
        )
      )
      NOT VALID
    """)

    execute("ALTER TABLE devices VALIDATE CONSTRAINT devices_tombstone_scrub_check")

    # Legacy device ownership.
    execute("ALTER TABLE devices DROP CONSTRAINT devices_user_id_fkey")
    execute("DROP INDEX devices_user_id_index")
    execute("ALTER TABLE devices DROP COLUMN user_id")

    # Legacy reminder device. The same-user guarantee remains with users_reminder_ownership_fkey.
    execute("ALTER TABLE users DROP CONSTRAINT users_reminder_pairing_fkey")
    execute("ALTER TABLE users DROP CONSTRAINT users_reminder_pairing_check")
    execute("DROP INDEX users_reminder_device_id_index")
    execute("ALTER TABLE users DROP COLUMN reminder_device_id")
  end

  # Not supported. The devices.user_id values were non-authoritative first-claimer values. R2 stopped
  # writing them, and the migration discards them. The reminder device is derivable from the ownership,
  # but restoring the stored column would reintroduce the second, independent designation that this
  # migration removes. Recovery is a separately reviewed restore from a backup taken before this
  # migration, never an automatic reversal.
  def down do
    raise """
    Automatic rollback of M7b (20261206100006) is deliberately unsupported. It discarded the legacy
    devices.user_id values, which cannot be reconstructed without ambiguity, and it removed the stored
    users.reminder_device_id column. Recover only by restoring a verified backup taken before this
    migration, under a separately reviewed plan.
    """
  end

  defp count(sql) do
    %{rows: [[n]]} = repo().query!(sql)
    n
  end

  # Reports one read-only count. It never raises, never refuses and never writes.
  defp report_informational(description, sql) do
    %{rows: [[n]]} = repo().query!(sql)
    IO.puts("M7b informational report (not a refusal): #{n} #{description}")
    n
  end

  defp refuse_unless_zero!(0, _description), do: :ok

  defp refuse_unless_zero!(n, description) do
    raise """
    M7b refused: #{n} #{description}. Nothing was changed. This migration does not repair data.
    Investigate and correct the affected rows under separate authorization, then run it again.
    """
  end
end
