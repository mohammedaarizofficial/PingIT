defmodule PingitServer.Repo.Migrations.CreateDevices do
  use Ecto.Migration

  # devices (module-1-authentication.md section 10, item 3; DATABASE_SCHEMA.md section 2).
  # The id is client-supplied (no database default), per D-S1 / D-M2.
  def change do
    create table(:devices, primary_key: false) do
      add :id, :uuid, primary_key: true
      add :user_id, references(:users, type: :uuid, on_delete: :delete_all), null: false
      add :platform, :text, null: false
      add :app_version, :text, null: false
      add :os_version, :text, null: false
      add :model, :text, null: false
      add :push_token, :text
      add :capabilities, :jsonb, null: false, default: "{}"
      add :last_seen_at, :utc_datetime_usec
      add :last_planner_run_at, :utc_datetime_usec
      add :planned_region_count, :integer, null: false, default: 0
      add :revoked_at, :utc_datetime_usec

      timestamps(type: :utc_datetime_usec)
    end

    create index(:devices, [:user_id])
    create unique_index(:devices, [:push_token])
    create constraint(:devices, :devices_platform_check, check: "platform IN ('ios', 'android')")
  end
end
