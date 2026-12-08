defmodule PingitServer.RemindersSyncTest do
  # Change tracking and the sync page (API_SPEC.md section 6, Module 2 focused MVP).
  # Covers the lock_version and change_seq rules for each mutation, validation and stale-version
  # failures, cursor-zero and incremental pages, pagination, cursor validation and owner isolation.
  use PingitServer.DataCase, async: true

  import PingitServerWeb.AuthHelpers

  alias PingitServer.Reminders
  alias PingitServer.Reminders.{ChangeFeed, Reminder}

  defp future_iso(seconds \\ 3600) do
    DateTime.utc_now() |> DateTime.add(seconds, :second) |> DateTime.to_iso8601()
  end

  defp time_params(overrides) do
    Map.merge(
      %{"task" => "Call the bank", "trigger_type" => "time", "scheduled_at" => future_iso()},
      overrides
    )
  end

  defp create!(user, overrides \\ %{}) do
    {:ok, reminder} = Reminders.create(user, time_params(overrides))
    reminder
  end

  describe "change counters" do
    test "a created reminder starts at lock_version 1 and receives a change_seq" do
      user = create_user()
      reminder = create!(user)

      assert reminder.lock_version == 1
      assert is_integer(reminder.change_seq)
    end

    test "an actual PATCH increments lock_version once and allocates a new change_seq" do
      user = create_user()
      reminder = create!(user)

      {:ok, updated} =
        Reminders.update(user, reminder.id, %{"lock_version" => 1, "task" => "Changed"})

      assert updated.lock_version == 2
      assert updated.change_seq > reminder.change_seq
    end

    test "an unchanged PATCH changes neither lock_version nor change_seq" do
      user = create_user()
      reminder = create!(user)

      {:ok, same} =
        Reminders.update(user, reminder.id, %{"lock_version" => 1, "task" => reminder.task})

      assert same.lock_version == 1
      assert same.change_seq == reminder.change_seq
    end

    test "completing and then completing again increments once" do
      user = create_user()
      reminder = create!(user)

      {:ok, done} = Reminders.complete(user, reminder.id)
      assert done.lock_version == 2
      assert done.change_seq > reminder.change_seq

      {:ok, again} = Reminders.complete(user, reminder.id)
      assert again.lock_version == 2
      assert again.change_seq == done.change_seq
    end

    test "an identical snooze changes neither counter, a new snooze changes both once" do
      user = create_user()
      reminder = create!(user)
      until = future_iso(7200)

      {:ok, snoozed} =
        Reminders.snooze(user, reminder.id, %{"snooze_until" => until, "lock_version" => 1})

      assert snoozed.lock_version == 2
      assert snoozed.change_seq > reminder.change_seq

      {:ok, same} =
        Reminders.snooze(user, reminder.id, %{"snooze_until" => until, "lock_version" => 2})

      assert same.lock_version == 2
      assert same.change_seq == snoozed.change_seq
    end

    test "soft delete increments both counters once and produces a tombstone with a new change_seq" do
      user = create_user()
      reminder = create!(user)

      {:ok, deleted} = Reminders.delete(user, reminder.id, %{"lock_version" => 1})

      assert deleted.deleted_at != nil
      assert deleted.lock_version == 2
      assert deleted.change_seq > reminder.change_seq
    end

    test "a stale PATCH is refused even when the submitted values are unchanged" do
      user = create_user()
      reminder = create!(user)
      {:ok, _} = Reminders.update(user, reminder.id, %{"lock_version" => 1, "task" => "Changed"})

      assert {:error, :stale} =
               Reminders.update(user, reminder.id, %{"lock_version" => 1, "task" => "Changed"})

      stored = Repo.get!(Reminder, reminder.id)
      assert stored.lock_version == 2
    end

    test "a validation failure leaves the row, lock_version and change_seq unchanged" do
      user = create_user()
      reminder = create!(user)

      assert {:error, %Ecto.Changeset{}} =
               Reminders.update(user, reminder.id, %{"lock_version" => 1, "task" => ""})

      stored = Repo.get!(Reminder, reminder.id)
      assert stored.task == reminder.task
      assert stored.lock_version == 1
      assert stored.change_seq == reminder.change_seq
    end
  end

  describe "sync page" do
    test "cursor zero returns live reminders only, in change_seq order" do
      user = create_user()
      first = create!(user, %{"task" => "one"})
      second = create!(user, %{"task" => "two"})
      {:ok, _} = Reminders.delete(user, second.id, %{"lock_version" => 1})

      {:ok, page} = Reminders.sync(user, %{"cursor" => "0"})

      assert Enum.map(page.rows, & &1.id) == [first.id]
      assert page.has_more == false
      assert page.cursor == first.change_seq
    end

    test "an incremental page includes tombstones after the cursor, in sequence order" do
      user = create_user()
      first = create!(user, %{"task" => "one"})
      second = create!(user, %{"task" => "two"})
      {:ok, _} = Reminders.delete(user, second.id, %{"lock_version" => 1})

      {:ok, page} = Reminders.sync(user, %{"cursor" => Integer.to_string(first.change_seq)})

      assert [tombstone] = page.rows
      assert tombstone.id == second.id
      assert tombstone.deleted_at != nil
      assert page.cursor == tombstone.change_seq
    end

    test "pagination advances the cursor to the last returned row and reports has_more" do
      user = create_user()
      created = for n <- 1..5, do: create!(user, %{"task" => "task #{n}"})

      {:ok, page1} = Reminders.sync(user, %{"cursor" => "0", "limit" => "2"})
      assert length(page1.rows) == 2
      assert page1.has_more == true
      assert page1.cursor == List.last(page1.rows).change_seq

      {:ok, page2} =
        Reminders.sync(user, %{"cursor" => Integer.to_string(page1.cursor), "limit" => "2"})

      assert length(page2.rows) == 2
      assert page2.has_more == true

      {:ok, page3} =
        Reminders.sync(user, %{"cursor" => Integer.to_string(page2.cursor), "limit" => "2"})

      assert Enum.map(page3.rows, & &1.id) == [List.last(created).id]
      assert page3.has_more == false
      assert page3.cursor == List.last(page3.rows).change_seq
    end

    test "an empty page keeps the request cursor" do
      user = create_user()
      reminder = create!(user)

      {:ok, page} = Reminders.sync(user, %{"cursor" => Integer.to_string(reminder.change_seq)})

      assert page.rows == []
      assert page.cursor == reminder.change_seq
      assert page.has_more == false
    end

    test "invalid cursor and limit values are refused with field errors" do
      user = create_user()

      assert {:error, %Ecto.Changeset{} = c1} = Reminders.sync(user, %{"cursor" => "-1"})
      assert Keyword.has_key?(c1.errors, :cursor)

      assert {:error, %Ecto.Changeset{} = c2} = Reminders.sync(user, %{"cursor" => "abc"})
      assert Keyword.has_key?(c2.errors, :cursor)

      assert {:error, %Ecto.Changeset{} = c3} = Reminders.sync(user, %{"limit" => "0"})
      assert Keyword.has_key?(c3.errors, :limit)

      assert {:error, %Ecto.Changeset{} = c4} = Reminders.sync(user, %{"limit" => "501"})
      assert Keyword.has_key?(c4.errors, :limit)
    end

    test "a cursor beyond the sequence head returns the full-resync envelope" do
      user = create_user()
      _mine = create!(user)
      beyond = ChangeFeed.head() + 1_000_000

      assert {:ok, page} = Reminders.sync(user, %{"cursor" => Integer.to_string(beyond)})

      assert page == %{rows: [], cursor: 0, has_more: false, full_resync_required: true}
    end

    test "a valid cursor returns the normal envelope with full_resync_required false" do
      user = create_user()
      reminder = create!(user)

      assert {:ok, page} = Reminders.sync(user, %{"cursor" => "0"})

      assert page.full_resync_required == false
      assert page.has_more == false
      assert Enum.map(page.rows, & &1.id) == [reminder.id]
    end

    test "the full-resync response writes nothing and reads no other owner's rows" do
      owner = create_user()
      other = create_user()
      _mine = create!(owner, %{"task" => "mine"})
      _theirs = create!(other, %{"task" => "theirs"})

      before =
        Repo.all(
          from r in Reminder, order_by: r.id, select: {r.id, r.task, r.lock_version, r.change_seq}
        )

      beyond = ChangeFeed.head() + 1_000_000

      assert {:ok, %{rows: [], full_resync_required: true}} =
               Reminders.sync(owner, %{"cursor" => Integer.to_string(beyond)})

      assert Repo.all(
               from r in Reminder,
                 order_by: r.id,
                 select: {r.id, r.task, r.lock_version, r.change_seq}
             ) ==
               before
    end

    test "a full-resync response never includes another user's rows" do
      owner = create_user()
      _mine = create!(owner)
      stranger = create_user()
      beyond = ChangeFeed.head() + 1_000_000

      assert {:ok, %{rows: [], full_resync_required: true}} =
               Reminders.sync(stranger, %{"cursor" => Integer.to_string(beyond)})
    end

    test "sync never returns another owner's reminders" do
      owner = create_user()
      other = create_user()
      mine = create!(owner, %{"task" => "mine"})
      _theirs = create!(other, %{"task" => "theirs"})

      {:ok, page} = Reminders.sync(owner, %{"cursor" => "0"})

      assert Enum.map(page.rows, & &1.id) == [mine.id]
    end
  end
end
