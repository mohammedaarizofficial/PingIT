defmodule PingitServer.Repo.Migrations.AddUsersReminderDevice do
  use Ecto.Migration

  # users.reminder_device_id (module-1-authentication.md section 10, item 4).
  # Added after devices exists. Deleting the device clears the designation.
  def change do
    alter table(:users) do
      add :reminder_device_id, references(:devices, type: :uuid, on_delete: :nilify_all)
    end
  end
end
