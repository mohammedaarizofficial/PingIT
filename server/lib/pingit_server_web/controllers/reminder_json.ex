defmodule PingitServerWeb.ReminderJSON do
  @moduledoc """
  Public reminder representation. Never includes `user_id` or `deleted_at`.
  """

  def index(%{reminders: reminders}), do: %{reminders: Enum.map(reminders, &data/1)}

  def show(%{reminder: reminder}), do: %{reminder: data(reminder)}

  def data(reminder) do
    %{
      id: reminder.id,
      task: reminder.task,
      notes: reminder.notes,
      trigger_type: reminder.trigger_type,
      scheduled_at: reminder.scheduled_at,
      place_categories: reminder.place_categories,
      radius_m: reminder.radius_m,
      status: reminder.status,
      snooze_until: reminder.snooze_until,
      completed_at: reminder.completed_at,
      lock_version: reminder.lock_version,
      inserted_at: reminder.inserted_at,
      updated_at: reminder.updated_at
    }
  end
end
