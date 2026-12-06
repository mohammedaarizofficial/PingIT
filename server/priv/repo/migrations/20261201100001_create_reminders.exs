defmodule PingitServer.Repo.Migrations.CreateReminders do
  use Ecto.Migration

  # MVP reminder domain. Every reminder belongs to one user. Deletion is soft (deleted_at), so
  # a deleted reminder is never physically removed. Trigger rules are enforced by the
  # application and backed here by check constraints.
  #
  # A location reminder stores its intent (place categories and a radius), not places. Places
  # are discovered on the device later, so nothing here binds a reminder to a place.
  def change do
    create table(:reminders, primary_key: false) do
      add :id, :uuid, primary_key: true
      add :user_id, references(:users, type: :uuid, on_delete: :delete_all), null: false
      add :task, :text, null: false
      add :notes, :text
      add :trigger_type, :text, null: false
      add :scheduled_at, :utc_datetime_usec
      add :place_categories, {:array, :text}, null: false, default: []
      add :radius_m, :integer, null: false, default: 200
      add :status, :text, null: false, default: "active"
      add :snooze_until, :utc_datetime_usec
      add :completed_at, :utc_datetime_usec
      add :lock_version, :integer, null: false, default: 1
      add :deleted_at, :utc_datetime_usec

      timestamps(type: :utc_datetime_usec)
    end

    create index(:reminders, [:user_id, :inserted_at])

    create constraint(:reminders, :reminders_trigger_type_check,
             check: "trigger_type IN ('time', 'location')"
           )

    create constraint(:reminders, :reminders_status_check,
             check: "status IN ('active', 'completed', 'cancelled')"
           )

    create constraint(:reminders, :reminders_radius_check, check: "radius_m BETWEEN 50 AND 5000")

    create constraint(:reminders, :reminders_lock_version_check, check: "lock_version >= 1")

    create constraint(:reminders, :reminders_time_trigger_check,
             check:
               "trigger_type <> 'time' OR (scheduled_at IS NOT NULL AND cardinality(place_categories) = 0)"
           )

    create constraint(:reminders, :reminders_location_trigger_check,
             check:
               "trigger_type <> 'location' OR (scheduled_at IS NULL AND cardinality(place_categories) > 0)"
           )
  end
end
