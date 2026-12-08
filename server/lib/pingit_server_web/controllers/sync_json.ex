defmodule PingitServerWeb.SyncJSON do
  @moduledoc """
  Sync page representation (API_SPEC.md section 6). A live reminder is the public reminder
  representation plus `change_seq`. A tombstone has exactly `id`, `deleted`, `deleted_at`,
  `lock_version` and `change_seq`, and never carries task or notes.
  """

  alias PingitServerWeb.ReminderJSON

  def index(%{page: %{rows: rows, cursor: cursor, has_more: has_more} = page}) do
    %{
      reminders: Enum.map(rows, &item/1),
      cursor: cursor,
      has_more: has_more,
      full_resync_required: Map.get(page, :full_resync_required, false)
    }
  end

  defp item(%{deleted_at: nil} = reminder) do
    reminder |> ReminderJSON.data() |> Map.put(:change_seq, reminder.change_seq)
  end

  defp item(reminder) do
    %{
      id: reminder.id,
      deleted: true,
      deleted_at: reminder.deleted_at,
      lock_version: reminder.lock_version,
      change_seq: reminder.change_seq
    }
  end
end
