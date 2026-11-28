defmodule PingitServer.Repo.Migrations.CreateUserTokens do
  use Ecto.Migration

  # user_tokens (module-1-authentication.md section 10, item 5; DATABASE_SCHEMA.md section 2).
  # Only SHA-256(token) is stored, in token_hash (32 bytes). Raw tokens are never stored.
  def change do
    create table(:user_tokens, primary_key: false) do
      add :id, :uuid, primary_key: true
      add :user_id, references(:users, type: :uuid, on_delete: :delete_all), null: false
      add :device_id, references(:devices, type: :uuid, on_delete: :delete_all)
      add :context, :text, null: false
      add :token_hash, :binary, null: false
      add :sent_to, :text
      add :expires_at, :utc_datetime_usec, null: false
      add :last_used_at, :utc_datetime_usec
      add :revoked_at, :utc_datetime_usec
      add :inserted_at, :utc_datetime_usec, null: false
    end

    create unique_index(:user_tokens, [:token_hash])
    create index(:user_tokens, [:user_id])
    create index(:user_tokens, [:device_id])
    create index(:user_tokens, [:user_id, :context])

    create constraint(:user_tokens, :user_tokens_context_check,
             check: "context IN ('session', 'reset_password', 'confirm')"
           )

    create constraint(:user_tokens, :user_tokens_token_hash_length_check,
             check: "octet_length(token_hash) = 32"
           )
  end
end
