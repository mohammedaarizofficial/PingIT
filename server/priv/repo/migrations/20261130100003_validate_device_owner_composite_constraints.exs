defmodule PingitServer.Repo.Migrations.ValidateDeviceOwnerCompositeConstraints do
  use Ecto.Migration

  # M1-F S6 (migration C of 3): validate the composite device-ownership constraints, then remove
  # the old single-column foreign keys.
  #
  # Runs in a transaction. Each step is all-or-nothing:
  #   1. VALIDATE CONSTRAINT checks every existing row. If any row violates the rule, the
  #      statement fails and the whole migration rolls back. Nothing is repaired automatically.
  #   2. The old single-column constraints are dropped only after both validations succeed.
  #
  # Existing-data check to run immediately before this migration on each target (must return
  # zero; this migration does not run it):
  #   SELECT count(*) FROM users u JOIN devices d ON d.id = u.reminder_device_id WHERE d.user_id <> u.id;
  #   SELECT count(*) FROM user_tokens t JOIN devices d ON d.id = t.device_id WHERE d.user_id <> t.user_id;
  #
  # The constraint names are explicit and must not be guessed. Constraint names for the old
  # single-column keys follow Ecto's default `<table>_<column>_fkey` naming, which this migration
  # relies on. The DROP statements fail loudly (no IF EXISTS) if the name differs.

  def up do
    execute("ALTER TABLE users VALIDATE CONSTRAINT users_reminder_device_owner_fkey")
    execute("ALTER TABLE user_tokens VALIDATE CONSTRAINT user_tokens_device_owner_fkey")

    execute("ALTER TABLE users DROP CONSTRAINT users_reminder_device_id_fkey")
    execute("ALTER TABLE user_tokens DROP CONSTRAINT user_tokens_device_id_fkey")
  end

  # Restoring single-column keys would weaken the ownership guarantee. Automatic rollback is
  # deliberately unsupported, so this migration refuses to run down.
  def down do
    raise """
    Automatic rollback of this migration is deliberately unsupported. It would drop the composite
    device-ownership constraints and restore single-column keys that do not check ownership.
    Any reversal requires a separately reviewed and explicitly authorized manual migration or
    recovery plan.
    """
  end
end
