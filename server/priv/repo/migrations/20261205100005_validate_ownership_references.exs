defmodule PingitServer.Repo.Migrations.ValidateOwnershipReferences do
  use Ecto.Migration

  # Device ownership MVP, migration 5 of 5. Validates the three constraints added NOT VALID by
  # migration 3. Validation checks every existing row, so it fails, and rolls back, if the
  # backfill in migration 4 left anything unmapped. The legacy composite keys are NOT removed
  # here: their removal is a separate, explicitly authorised go/no-go step.
  #
  # Reversal is not supported.
  def up do
    execute("ALTER TABLE user_tokens VALIDATE CONSTRAINT user_tokens_ownership_fkey")
    execute("ALTER TABLE users VALIDATE CONSTRAINT users_reminder_ownership_fkey")
    execute("ALTER TABLE user_tokens VALIDATE CONSTRAINT user_tokens_session_ownership_check")
  end

  def down do
    raise "Automatic rollback of constraint validation is deliberately unsupported."
  end
end
