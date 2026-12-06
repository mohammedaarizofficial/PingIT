defmodule PingitServer.Repo.Migrations.AddOwnershipReferences do
  use Ecto.Migration

  # Device ownership MVP, migration 3 of 5. ADDITIVE: two nullable columns, their indexes, and
  # three constraints added NOT VALID. NOT VALID means new writes are checked immediately, while
  # historical rows are checked only by migration 5. Nothing is repaired here.
  #
  # New columns:
  #   user_tokens.ownership_id   (session tokens reference the ownership they were issued under)
  #   users.reminder_ownership_id (the reminder designation references the user's ownership)
  #
  # Legacy columns and legacy composite keys (user_tokens_device_owner_fkey and
  # users_reminder_device_owner_fkey) are kept.
  #
  # Reversal is not supported, because it would drop references that the application now writes.
  def up do
    alter table(:user_tokens) do
      add :ownership_id, :uuid
    end

    alter table(:users) do
      add :reminder_ownership_id, :uuid
    end

    create index(:user_tokens, [:ownership_id])
    create index(:users, [:reminder_ownership_id])

    execute("""
    ALTER TABLE user_tokens
      ADD CONSTRAINT user_tokens_ownership_fkey
      FOREIGN KEY (ownership_id, user_id, device_id)
      REFERENCES device_ownerships (id, user_id, device_id)
      ON DELETE CASCADE
      NOT VALID
    """)

    execute("""
    ALTER TABLE users
      ADD CONSTRAINT users_reminder_ownership_fkey
      FOREIGN KEY (id, reminder_ownership_id)
      REFERENCES device_ownerships (user_id, id)
      ON DELETE SET NULL (reminder_ownership_id)
      NOT VALID
    """)

    execute("""
    ALTER TABLE user_tokens
      ADD CONSTRAINT user_tokens_session_ownership_check
      CHECK (context <> 'session' OR (ownership_id IS NOT NULL AND device_id IS NOT NULL))
      NOT VALID
    """)
  end

  def down do
    raise """
    Automatic rollback of the ownership reference columns is deliberately unsupported. Dropping
    them would remove the session and designation links to ownership history.
    """
  end
end
