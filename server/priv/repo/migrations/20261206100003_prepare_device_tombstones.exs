defmodule PingitServer.Repo.Migrations.PrepareDeviceTombstones do
  use Ecto.Migration

  # M7a-1: prepares devices for account-independent identity and revoked-device tombstones
  # (DATABASE_SCHEMA.md, "Device identity and account ownership", M7 obligations 4 and 1).
  #
  # Steps, in order. Each runs inside this migration's transaction, so all succeed or none do.
  #   1. Relax NOT NULL on devices.user_id, app_version, os_version, model and updated_at.
  #      This must come first: the scrub in step 2 writes NULL into these columns.
  #      platform, revoked_at, inserted_at and id stay NOT NULL.
  #   2. Scrub revoked devices only (revoked_at IS NOT NULL). Account-specific metadata and
  #      ownership pointers are cleared; device id, platform, revoked_at and inserted_at are kept.
  #      Rows are not deleted, so the permanent revocation block survives.
  #   3. Add devices_live_metadata_check NOT VALID. New and updated rows are checked at once.
  #   4. VALIDATE it. Revoked rows now satisfy the first branch after step 2, and live rows
  #      satisfied the old NOT NULL rules, so validation is expected to pass. If it does not,
  #      the whole migration rolls back and nothing is repaired silently.
  #   5. Drop the obsolete unique index devices_user_id_id_index. M6 removed the only foreign key
  #      that referenced it. devices_user_id_index and devices.user_id itself are kept.
  #
  # Deliberately NOT in this migration: dropping devices.user_id, the tombstone CHECK, account
  # deletion, claim or revocation changes, and orphan cleanup (later M7 stages).
  #
  # Existing constraints and indexes are not changed, except for removing devices_user_id_id_index.

  def up do
    execute("""
    ALTER TABLE devices
      ALTER COLUMN user_id DROP NOT NULL,
      ALTER COLUMN app_version DROP NOT NULL,
      ALTER COLUMN os_version DROP NOT NULL,
      ALTER COLUMN model DROP NOT NULL,
      ALTER COLUMN updated_at DROP NOT NULL
    """)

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
      ADD CONSTRAINT devices_live_metadata_check
      CHECK (
        revoked_at IS NOT NULL
        OR (
          user_id IS NOT NULL
          AND app_version IS NOT NULL
          AND os_version IS NOT NULL
          AND model IS NOT NULL
          AND updated_at IS NOT NULL
        )
      )
      NOT VALID
    """)

    execute("ALTER TABLE devices VALIDATE CONSTRAINT devices_live_metadata_check")

    drop_if_exists index(:devices, [:user_id, :id], name: :devices_user_id_id_index)
  end

  # Not supported. Restoring NOT NULL on these columns would fail for every scrubbed tombstone, so
  # a rollback would need either to delete the tombstones (which removes the permanent revocation
  # block) or to invent placeholder metadata (fabricated data). Both are unsafe. Any reversal needs
  # a separately reviewed recovery plan, such as restoring from a backup taken before the
  # stop-the-world window.
  def down do
    raise """
    Automatic rollback of the device tombstone preparation is deliberately unsupported.
    Restoring NOT NULL on devices.user_id, app_version, os_version, model and updated_at fails for
    scrubbed revoked devices. Repairing that would delete tombstones (losing the revocation block)
    or fabricate metadata. Use a separately reviewed recovery plan (for example, a backup taken
    before the migration).
    """
  end
end
