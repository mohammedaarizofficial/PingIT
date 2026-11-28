defmodule PingitServer.Repo.Migrations.CreateUsers do
  use Ecto.Migration

  # users (module-1-authentication.md section 10, item 2; DATABASE_SCHEMA.md section 2).
  # reminder_device_id is added after devices exists (migration 20261128100005).
  def change do
    create table(:users, primary_key: false) do
      add :id, :uuid, primary_key: true
      add :email, :citext, null: false
      add :hashed_password, :text, null: false
      add :confirmed_at, :utc_datetime_usec
      add :display_name, :text, null: false
      add :timezone, :text, null: false
      add :locale, :text, null: false, default: "en"
      add :settings, :jsonb, null: false, default: "{}"

      timestamps(type: :utc_datetime_usec)
    end

    # citext makes this unique index case-insensitive. The index is the final guarantee.
    create unique_index(:users, [:email])
  end
end
