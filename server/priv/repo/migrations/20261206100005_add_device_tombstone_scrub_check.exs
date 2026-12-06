defmodule PingitServer.Repo.Migrations.AddDeviceTombstoneScrubCheck do
  use Ecto.Migration

  # M7a-2: re-scrubs every revoked device, then adds the final tombstone CHECK
  # (DATABASE_SCHEMA.md, "Device identity and account ownership").
  #
  # DEPLOYMENT GATE. Do NOT apply this migration while any R1 application instance is still
  # running. R1 may still write revoked devices with account metadata populated. The backfill
  # below clears those rows, and the constraint then protects every later write. Every R1
  # instance must be fully stopped first, so that no R1 write can land during the migration. This
  # migration is not safe to apply during a mixed-version rollout.
  #
  # Steps, in order, inside the migration's transaction:
  #   1. LOCK TABLE devices IN ACCESS EXCLUSIVE MODE. Blocks all reads and writes on devices for the
  #      rest of the transaction, so no write can land between the backfill and the validation.
  #      This is the stop-the-world window.
  #   2. Backfill: scrub every revoked row (revoked_at IS NOT NULL). Live rows are not touched.
  #      Ownership history (device_ownerships) and session tokens are not touched.
  #   3. Add devices_tombstone_scrub_check NOT VALID. Writes are checked from this point on.
  #   4. VALIDATE CONSTRAINT. It runs after the backfill, so existing revoked rows now pass.
  #
  # Failure behaviour. Everything runs in one transaction, so if any step fails (for example a
  # validation failure, or a lock that cannot be taken), PostgreSQL rolls back the backfill, the
  # constraint and the lock. Nothing is partially scrubbed, and nothing is repaired silently.
  # Unrelated ownership, session or designation data is never modified here.
  #
  # Existing constraints are not weakened. devices_live_metadata_check (M7a-1b) remains in force,
  # so together the two checks enforce live-device metadata and complete revoked-device scrubbing.
  #
  # Not in this migration: dropping devices.user_id or devices_user_id_fkey, removing
  # users.reminder_device_id, account deletion or orphan cleanup. Those belong to M7b.
  #
  # Rollback is deliberately unsupported; see down/0.

  def up do
    execute("LOCK TABLE devices IN ACCESS EXCLUSIVE MODE")

    execute("""
    UPDATE devices
    SET user_id = NULL,
        app_version = NULL,
        os_version = NULL,
        model = NULL,
        push_token = NULL,
        capabilities = '{}'::jsonb,
        last_seen_at = NULL,
        last_planner_run_at = NULL,
        planned_region_count = 0,
        updated_at = NULL
    WHERE revoked_at IS NOT NULL
    """)

    execute("""
    ALTER TABLE devices
      ADD CONSTRAINT devices_tombstone_scrub_check
      CHECK (
        revoked_at IS NULL
        OR (
          user_id IS NULL
          AND app_version IS NULL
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
  end

  # Not supported. The backfill permanently removes account metadata from revoked devices. Restoring
  # the previous state would need either invented metadata values, or deleting the tombstones, which
  # removes the permanent revocation block. Both are unsafe.
  #
  # Dropping devices_tombstone_scrub_check on its own would also be unsafe. It is the guarantee that
  # future writes cannot create incomplete revocations. Recovery is therefore a separately reviewed
  # restore from a backup taken before the migration. It is not an automatic rollback.
  def down do
    raise """
    Automatic rollback of M7a-2 (devices_tombstone_scrub_check and the tombstone backfill) is
    deliberately unsupported. The backfill removed account metadata from revoked devices, which
    cannot be restored without inventing values or deleting tombstones. Dropping the constraint
    would remove the guarantee against incomplete revocations. Recover only by restoring from a
    backup taken before this migration, under a separately reviewed plan.
    """
  end
end
