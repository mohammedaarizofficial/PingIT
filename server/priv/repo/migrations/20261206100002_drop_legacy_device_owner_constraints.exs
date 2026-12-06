defmodule PingitServer.Repo.Migrations.DropLegacyDeviceOwnerConstraints do
  use Ecto.Migration

  # Device ownership MVP, M6. Removes the legacy composite keys that bound a device to the
  # account that first claimed it (devices.user_id). After this migration a released device can be
  # claimed by another account. Integrity is then carried by the ownership model:
  #
  #   * user_tokens_ownership_fkey (ownership_id, user_id, device_id) -> device_ownerships ties every
  #     session to its user and device;
  #   * users_reminder_pairing_fkey (reminder_device_id, reminder_ownership_id) -> device_ownerships
  #     ties the designated device to the ownership row;
  #   * users_reminder_ownership_fkey (id, reminder_ownership_id) -> device_ownerships(user_id, id)
  #     ties the designation to the user (replaces the ON DELETE SET NULL version, which conflicted
  #     with the paired check by clearing only one side of the pair).
  #
  # Dropped:
  #   * users_reminder_device_owner_fkey  (id, reminder_device_id) -> devices(user_id, id)
  #   * user_tokens_device_owner_fkey     (user_id, device_id)     -> devices(user_id, id)
  #   * users_reminder_ownership_fkey     (ON DELETE SET NULL version), replaced as above
  #
  # Kept (not part of M6): devices.user_id, devices_user_id_id_index, users.reminder_device_id,
  # and all device metadata constraints. Those belong to M7.
  #
  # Preconditions. The migration locks the affected tables and then refuses to run if it finds any
  # inconsistent ownership, token or designation data. It does not repair anything. The error
  # names only counts, never identifiers or values.
  #
  # Rollback (down) is only valid while no cross-account ownership state exists. See down/0.
  def up do
    lock_tables!()

    refuse_unless_zero!(
      count("""
      SELECT count(*) FROM user_tokens t
      WHERE t.context = 'session'
        AND NOT EXISTS (
          SELECT 1 FROM device_ownerships o
          WHERE o.id = t.ownership_id AND o.user_id = t.user_id AND o.device_id = t.device_id
        )
      """),
      "session token(s) without a matching ownership of the same user and device"
    )

    refuse_unless_zero!(
      count("""
      SELECT count(*) FROM user_tokens t
      JOIN device_ownerships o ON o.id = t.ownership_id
      WHERE o.user_id <> t.user_id
      """),
      "token(s) whose user differs from their ownership's user"
    )

    refuse_unless_zero!(
      count("""
      SELECT count(*) FROM device_ownerships o
      JOIN devices d ON d.id = o.device_id
      WHERE o.released_at IS NULL AND d.revoked_at IS NOT NULL
      """),
      "active ownership row(s) on a revoked device (revocation must release the ownership)"
    )

    refuse_unless_zero!(
      count("""
      SELECT count(*) FROM users u
      WHERE (u.reminder_device_id IS NULL) <> (u.reminder_ownership_id IS NULL)
         OR (
           u.reminder_ownership_id IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM device_ownerships o
             WHERE o.id = u.reminder_ownership_id
               AND o.user_id = u.id
               AND o.device_id = u.reminder_device_id
               AND o.released_at IS NULL
           )
         )
      """),
      "reminder designation(s) that do not match an active ownership of the same user and device"
    )

    execute("ALTER TABLE users DROP CONSTRAINT users_reminder_device_owner_fkey")
    execute("ALTER TABLE user_tokens DROP CONSTRAINT user_tokens_device_owner_fkey")
    execute("ALTER TABLE users DROP CONSTRAINT users_reminder_ownership_fkey")

    execute("""
    ALTER TABLE users
      ADD CONSTRAINT users_reminder_ownership_fkey
      FOREIGN KEY (id, reminder_ownership_id)
      REFERENCES device_ownerships (user_id, id)
      NOT VALID
    """)

    execute("ALTER TABLE users VALIDATE CONSTRAINT users_reminder_ownership_fkey")
  end

  # Restores the legacy keys only when no cross-account state exists. Any device that has ever been
  # held by a second account, and any session or designation that refers to it, makes this refuse.
  # The data is never rewritten to make the restore possible.
  def down do
    lock_tables!()

    refuse_unless_zero!(
      count("""
      SELECT count(*) FROM device_ownerships o
      JOIN devices d ON d.id = o.device_id
      WHERE o.user_id <> d.user_id
      """),
      "ownership row(s) held by an account other than the device's legacy owner " <>
        "(cross-account reuse has happened; restore from backup or fix forward)"
    )

    refuse_unless_zero!(
      count("""
      SELECT count(*) FROM user_tokens t
      JOIN devices d ON d.id = t.device_id
      WHERE d.user_id <> t.user_id
      """),
      "session or token row(s) whose user is not the device's legacy owner"
    )

    refuse_unless_zero!(
      count("""
      SELECT count(*) FROM users u
      JOIN devices d ON d.id = u.reminder_device_id
      WHERE d.user_id <> u.id
      """),
      "reminder designation(s) on a device whose legacy owner is another account"
    )

    execute("ALTER TABLE users DROP CONSTRAINT users_reminder_ownership_fkey")

    # Restoring the original ON DELETE SET NULL (reminder_ownership_id) form reintroduces a known
    # conflict. Deleting a referenced ownership row sets only reminder_ownership_id to NULL, which
    # leaves reminder_device_id set. users_reminder_pairing_check (both or neither) then rejects the
    # row, and users_reminder_pairing_fkey (NO ACTION) rejects the delete as well. The M6 up/0
    # replaced this FK with NO ACTION for that reason. The application never deletes an ownership
    # row that a designation references, because release clears the designation first, so the
    # conflict is latent. It is restored here only to return the schema to its exact prior state.
    execute("""
    ALTER TABLE users
      ADD CONSTRAINT users_reminder_ownership_fkey
      FOREIGN KEY (id, reminder_ownership_id)
      REFERENCES device_ownerships (user_id, id)
      ON DELETE SET NULL (reminder_ownership_id)
      NOT VALID
    """)

    execute("ALTER TABLE users VALIDATE CONSTRAINT users_reminder_ownership_fkey")

    execute("""
    ALTER TABLE users
      ADD CONSTRAINT users_reminder_device_owner_fkey
      FOREIGN KEY (id, reminder_device_id)
      REFERENCES devices (user_id, id)
      ON DELETE SET NULL (reminder_device_id)
      NOT VALID
    """)

    execute("ALTER TABLE users VALIDATE CONSTRAINT users_reminder_device_owner_fkey")

    execute("""
    ALTER TABLE user_tokens
      ADD CONSTRAINT user_tokens_device_owner_fkey
      FOREIGN KEY (user_id, device_id)
      REFERENCES devices (user_id, id)
      ON DELETE CASCADE
      NOT VALID
    """)

    execute("ALTER TABLE user_tokens VALIDATE CONSTRAINT user_tokens_device_owner_fkey")
  end

  # Takes ACCESS EXCLUSIVE locks so that no write can change the data between the checks and the
  # constraint changes. Run this migration only inside the stop-the-world window.
  defp lock_tables! do
    execute("LOCK TABLE users, user_tokens, device_ownerships, devices IN ACCESS EXCLUSIVE MODE")
  end

  defp count(sql) do
    %{rows: [[n]]} = repo().query!(sql)
    n
  end

  defp refuse_unless_zero!(0, _description), do: :ok

  defp refuse_unless_zero!(n, description) do
    raise """
    M6 refused: #{n} #{description}. Nothing was changed. This migration does not repair data.
    Investigate and correct the affected rows under separate authorization, then run it again.
    """
  end
end
