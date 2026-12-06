defmodule PingitServer.Repo.Migrations.BackfillOwnershipReferences do
  use Ecto.Migration

  # Device ownership MVP, migration 4 of 5. Fills the new references for existing rows:
  #   * each session token gets the ownership row for its (user_id, device_id). Before this
  #     migration each device has exactly one ownership, so the match is unique;
  #   * each reminder designation gets the ACTIVE ownership of its (user, device).
  #
  # This is a data step. It refuses to proceed, and rolls back, if any session token or
  # designation has no matching ownership (for example a designation pointing at a revoked
  # device). Those rows are not repaired. They need a decision first.
  #
  # Reversal is not supported.
  def up do
    %{rows: [[unmapped_sessions]]} =
      repo().query!("""
      SELECT count(*) FROM user_tokens t
      WHERE t.context = 'session'
        AND NOT EXISTS (
          SELECT 1 FROM device_ownerships o
          WHERE o.device_id = t.device_id AND o.user_id = t.user_id
        )
      """)

    if unmapped_sessions > 0 do
      raise "#{unmapped_sessions} session tokens have no matching ownership; refusing to backfill"
    end

    %{rows: [[unmapped_designations]]} =
      repo().query!("""
      SELECT count(*) FROM users u
      WHERE u.reminder_device_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM device_ownerships o
          WHERE o.device_id = u.reminder_device_id AND o.user_id = u.id AND o.released_at IS NULL
        )
      """)

    if unmapped_designations > 0 do
      raise "#{unmapped_designations} designations have no active ownership; refusing to backfill"
    end

    execute("""
    UPDATE user_tokens t
    SET ownership_id = o.id
    FROM device_ownerships o
    WHERE t.context = 'session'
      AND t.ownership_id IS NULL
      AND o.device_id = t.device_id
      AND o.user_id = t.user_id
    """)

    execute("""
    UPDATE users u
    SET reminder_ownership_id = o.id
    FROM device_ownerships o
    WHERE u.reminder_device_id IS NOT NULL
      AND u.reminder_ownership_id IS NULL
      AND o.device_id = u.reminder_device_id
      AND o.user_id = u.id
      AND o.released_at IS NULL
    """)
  end

  def down do
    raise """
    Automatic rollback of the ownership backfill is deliberately unsupported. Clearing these
    references would sever session and designation links to ownership history.
    """
  end
end
