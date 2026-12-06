defmodule PingitServer.Repo.Migrations.RelaxLiveDeviceMetadataCheck do
  use Ecto.Migration

  # M7a-1b: stops the live-device metadata check from requiring devices.user_id.
  #
  # Ownership is held by device_ownerships (Option A). Under R2 the application no longer writes
  # devices.user_id for a new identity, so a live device legitimately has user_id NULL. The M7a-1
  # check (devices_live_metadata_check) would reject that insert.
  #
  # The replacement condition is:
  #   revoked_at IS NOT NULL
  #   OR (app_version IS NOT NULL AND os_version IS NOT NULL AND model IS NOT NULL
  #       AND updated_at IS NOT NULL)
  #
  # This is weaker than the old check and only drops `user_id IS NOT NULL` from the live branch.
  # Every row that satisfied the old check satisfies the new one, so validation cannot fail on
  # existing data.
  #
  # R1 compatibility: an R1 instance that still writes a non-null user_id satisfies the new check
  # unchanged. Nothing about user_id is removed here: the column, devices_user_id_fkey (ON DELETE
  # CASCADE) and devices_user_id_index all stay.
  #
  # Transactional. Migrations run in a single DDL transaction (no @disable_ddl_transaction), so
  # the drop and the re-add commit together. If any step fails, PostgreSQL rolls back the DROP,
  # and the old constraint remains. The table is never left without the check.
  #
  # The final tombstone CHECK is deliberately NOT added here. It belongs to M7a-2.
  def up do
    execute("ALTER TABLE devices DROP CONSTRAINT devices_live_metadata_check")

    execute("""
    ALTER TABLE devices
      ADD CONSTRAINT devices_live_metadata_check
      CHECK (
        revoked_at IS NOT NULL
        OR (
          app_version IS NOT NULL
          AND os_version IS NOT NULL
          AND model IS NOT NULL
          AND updated_at IS NOT NULL
        )
      )
      NOT VALID
    """)

    execute("ALTER TABLE devices VALIDATE CONSTRAINT devices_live_metadata_check")
  end

  # Restores the M7a-1 check (live devices require user_id). That is only valid if no live device
  # has user_id NULL. Once R2 has created live devices, that is always the case, so the rollback
  # refuses rather than failing half way or changing data.
  #
  # The table is locked before the count, so no concurrent write can add a NULL-user live device
  # between the check and the re-added constraint. The refusal names only a count, never ids.
  #
  # Refusal is the intended outcome after R2 has run, because R2 identities have user_id NULL.
  # Recovering from it needs a separately reviewed plan, for example restoring a backup taken
  # before R2. device_ownerships cannot repair it, because it does not populate devices.user_id.
  # It must not be fixed by inventing devices.user_id values.
  def down do
    execute("LOCK TABLE devices IN ACCESS EXCLUSIVE MODE")

    %{rows: [[live_without_user]]} =
      repo().query!("SELECT count(*) FROM devices WHERE revoked_at IS NULL AND user_id IS NULL")

    if live_without_user > 0 do
      raise """
      M7a-1b rollback refused: #{live_without_user} live device(s) have user_id NULL. Restoring the
      M7a-1 check (live devices require user_id) would fail. Nothing was changed. Data is not
      repaired by this migration.
      """
    end

    execute("ALTER TABLE devices DROP CONSTRAINT devices_live_metadata_check")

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
  end
end
