defmodule PingitServer.Repo.Migrations.AddDeviceOwnerCompositeConstraintsNotValid do
  use Ecto.Migration

  # M1-F S6 (migration B of 3): composite foreign keys that make reminder devices and session
  # tokens reference a device owned by the same user.
  #
  # Added as NOT VALID: existing rows are not checked here, but the constraint applies to every
  # later insert and update. Migration C validates them, and only then removes the old
  # single-column constraints. The old constraints stay in place until then.
  #
  # Requires migration A (devices_user_id_id_index) to have completed. Requires PostgreSQL 15
  # or later for the column-list form ON DELETE SET NULL (reminder_device_id). On older
  # versions the statement fails and the transaction rolls back.
  #
  # This migration does not repair data. If existing rows violate the constraints, migration C
  # fails at validation and stops.

  def up do
    execute("""
    ALTER TABLE users
      ADD CONSTRAINT users_reminder_device_owner_fkey
      FOREIGN KEY (id, reminder_device_id)
      REFERENCES devices (user_id, id)
      ON DELETE SET NULL (reminder_device_id)
      NOT VALID
    """)

    execute("""
    ALTER TABLE user_tokens
      ADD CONSTRAINT user_tokens_device_owner_fkey
      FOREIGN KEY (user_id, device_id)
      REFERENCES devices (user_id, id)
      ON DELETE CASCADE
      NOT VALID
    """)
  end

  # Removing the composite constraints would silently remove the ownership guarantee. Automatic
  # rollback is deliberately unsupported, so this migration refuses to run down.
  def down do
    raise """
    Automatic rollback of the composite device-ownership constraints is deliberately unsupported.
    Removing them would remove the database guarantee that a reminder device and a session token
    belong to the same user. Any reversal requires a separately reviewed and explicitly authorized
    manual migration or recovery plan.
    """
  end
end
