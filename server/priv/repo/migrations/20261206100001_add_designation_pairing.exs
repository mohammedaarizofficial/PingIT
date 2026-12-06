defmodule PingitServer.Repo.Migrations.AddDesignationPairing do
  use Ecto.Migration

  # Device ownership MVP, designation pairing. ADDITIVE: a unique target on device_ownerships,
  # one CHECK and one composite FK on users. The legacy composite key
  # users_reminder_device_owner_fkey (id, reminder_device_id) -> devices(user_id, id) is KEPT.
  # Its removal is part of the coordinated M6/M7 transition, not this migration.
  #
  # Invariants enforced here:
  #   * reminder_device_id and reminder_ownership_id are both set or both NULL
  #     (users_reminder_pairing_check);
  #   * when set, they name one ownership row: the designated device must be the device of the
  #     referenced ownership (users_reminder_pairing_fkey, (reminder_device_id,
  #     reminder_ownership_id) -> device_ownerships(device_id, id)).
  #
  # The FK uses the default NO ACTION. Ownership rows are only removed by deleting their user
  # (device_ownerships.user_id ON DELETE CASCADE), and the referencing users row is removed in the
  # same statement, so the check passes at statement end. Releasing an ownership (released_at)
  # does not touch this FK; the application clears both designation columns in the same
  # transaction (PingitServer.Devices.release_locked/4).
  #
  # Reversal is not supported: it would drop the pairing that the application now relies on.
  def up do
    create unique_index(:device_ownerships, [:device_id, :id],
             name: :device_ownerships_device_id_id_index
           )

    execute("""
    ALTER TABLE users
      ADD CONSTRAINT users_reminder_pairing_check
      CHECK ((reminder_device_id IS NULL) = (reminder_ownership_id IS NULL))
      NOT VALID
    """)

    execute("""
    ALTER TABLE users
      ADD CONSTRAINT users_reminder_pairing_fkey
      FOREIGN KEY (reminder_device_id, reminder_ownership_id)
      REFERENCES device_ownerships (device_id, id)
      NOT VALID
    """)

    execute("ALTER TABLE users VALIDATE CONSTRAINT users_reminder_pairing_check")
    execute("ALTER TABLE users VALIDATE CONSTRAINT users_reminder_pairing_fkey")
  end

  def down do
    raise """
    Automatic rollback of the designation pairing is deliberately unsupported. Removing it would
    allow a designation to name a device and an ownership that do not belong together.
    """
  end
end
