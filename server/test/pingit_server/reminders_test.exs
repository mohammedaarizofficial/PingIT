defmodule PingitServer.RemindersTest do
  # MVP reminder domain: validation, ownership isolation, lock_version, state transitions and
  # soft deletion, exercised through PingitServer.Reminders.
  use PingitServer.DataCase, async: true

  import PingitServerWeb.AuthHelpers

  alias PingitServer.Reminders
  alias PingitServer.Reminders.Reminder

  defp future_iso(seconds \\ 3600) do
    DateTime.utc_now() |> DateTime.add(seconds, :second) |> DateTime.to_iso8601()
  end

  defp time_params(overrides \\ %{}) do
    Map.merge(
      %{"task" => "Call the bank", "trigger_type" => "time", "scheduled_at" => future_iso()},
      overrides
    )
  end

  defp location_params(overrides \\ %{}) do
    Map.merge(
      %{
        "task" => "Buy milk",
        "trigger_type" => "location",
        "place_categories" => ["grocery_store"]
      },
      overrides
    )
  end

  defp create!(user, params) do
    {:ok, reminder} = Reminders.create(user, params)
    reminder
  end

  defp error_fields(result) do
    assert {:error, %Ecto.Changeset{} = changeset} = result
    changeset.errors |> Keyword.keys() |> Enum.uniq()
  end

  describe "create/2" do
    test "creates an active time reminder with the documented defaults" do
      user = create_session().user
      reminder = create!(user, time_params(%{"notes" => "Ask about the fee"}))

      assert reminder.user_id == user.id
      assert reminder.status == "active"
      assert reminder.lock_version == 1
      assert reminder.radius_m == 200
      assert reminder.place_categories == []
      assert reminder.snooze_until == nil
      assert reminder.deleted_at == nil
      assert reminder.notes == "Ask about the fee"
    end

    test "creates a location reminder that stores only its criteria" do
      user = create_session().user
      reminder = create!(user, location_params(%{"radius_m" => 500}))

      assert reminder.trigger_type == "location"
      assert reminder.place_categories == ["grocery_store"]
      assert reminder.radius_m == 500
      assert reminder.scheduled_at == nil
    end

    test "requires task and trigger_type" do
      user = create_session().user

      assert :task in error_fields(
               Reminders.create(user, %{"trigger_type" => "time", "scheduled_at" => future_iso()})
             )

      assert :trigger_type in error_fields(Reminders.create(user, %{"task" => "x"}))
    end

    test "enforces grapheme limits: 100 for task and 500 for notes" do
      user = create_session().user

      assert {:ok, _} =
               Reminders.create(user, time_params(%{"task" => String.duplicate("a", 100)}))

      assert :task in error_fields(
               Reminders.create(user, time_params(%{"task" => String.duplicate("a", 101)}))
             )

      assert {:ok, _} =
               Reminders.create(user, time_params(%{"notes" => String.duplicate("n", 500)}))

      assert :notes in error_fields(
               Reminders.create(user, time_params(%{"notes" => String.duplicate("n", 501)}))
             )
    end

    test "rejects control characters in task and notes" do
      user = create_session().user
      assert :task in error_fields(Reminders.create(user, time_params(%{"task" => "bad\u0007task"})))

      assert :notes in error_fields(
               Reminders.create(user, time_params(%{"notes" => "bad\u0000note"}))
             )
    end

    test "rejects an unsupported trigger type" do
      user = create_session().user

      assert :trigger_type in error_fields(
               Reminders.create(user, time_params(%{"trigger_type" => "none"}))
             )
    end

    test "a time reminder needs a future scheduled_at and no place categories" do
      user = create_session().user

      assert :scheduled_at in error_fields(
               Reminders.create(user, %{"task" => "x", "trigger_type" => "time"})
             )

      assert :scheduled_at in error_fields(
               Reminders.create(user, time_params(%{"scheduled_at" => future_iso(-60)}))
             )

      assert :place_categories in error_fields(
               Reminders.create(user, time_params(%{"place_categories" => ["pharmacy"]}))
             )
    end

    test "a location reminder needs place categories and no scheduled_at" do
      user = create_session().user

      assert :place_categories in error_fields(
               Reminders.create(user, %{"task" => "x", "trigger_type" => "location"})
             )

      assert :place_categories in error_fields(
               Reminders.create(user, location_params(%{"place_categories" => []}))
             )

      assert :scheduled_at in error_fields(
               Reminders.create(user, location_params(%{"scheduled_at" => future_iso()}))
             )

      assert :place_categories in error_fields(
               Reminders.create(user, location_params(%{"place_categories" => ["casino"]}))
             )
    end

    test "radius defaults to 200 and must be between 50 and 5000 metres" do
      user = create_session().user

      assert :radius_m in error_fields(Reminders.create(user, location_params(%{"radius_m" => 49})))

      assert :radius_m in error_fields(
               Reminders.create(user, location_params(%{"radius_m" => 5001}))
             )

      assert {:ok, %Reminder{radius_m: 50}} =
               Reminders.create(user, location_params(%{"radius_m" => 50}))
    end

    test "refuses server-controlled and unknown fields" do
      user = create_session().user

      for key <- ~w(user_id status lock_version completed_at deleted_at snooze_until id nickname) do
        assert :fields in error_fields(Reminders.create(user, time_params(%{key => "x"}))),
               "expected a fields error for #{key}"
      end
    end
  end

  describe "ownership isolation" do
    test "list, get, update, complete, snooze and delete never reach another user's reminder" do
      owner = create_session().user
      other = create_session().user
      reminder = create!(owner, time_params())

      assert Reminders.list(other) == {:ok, []}
      assert Reminders.get(other, reminder.id) == nil

      assert Reminders.update(other, reminder.id, %{"task" => "x", "lock_version" => 1}) ==
               {:error, :not_found}

      assert Reminders.complete(other, reminder.id) == {:error, :not_found}

      assert Reminders.snooze(other, reminder.id, %{
               "snooze_until" => future_iso(),
               "lock_version" => 1
             }) == {:error, :not_found}

      assert Reminders.delete(other, reminder.id, %{"lock_version" => "1"}) ==
               {:error, :not_found}

      unchanged = Repo.get!(Reminder, reminder.id)
      assert unchanged.task == "Call the bank"
      assert unchanged.status == "active"
      assert unchanged.deleted_at == nil
    end

    test "missing and malformed ids return nil or not_found" do
      user = create_session().user
      assert Reminders.get(user, Ecto.UUID.generate()) == nil
      assert Reminders.get(user, "not-a-uuid") == nil
      assert Reminders.complete(user, "not-a-uuid") == {:error, :not_found}
    end
  end

  describe "list/2" do
    test "returns only the caller's non-deleted reminders, filtered by status when asked" do
      user = create_session().user
      active = create!(user, time_params())
      done = create!(user, time_params())
      deleted = create!(user, time_params())
      other = create!(create_session().user, time_params())
      {:ok, _} = Reminders.complete(user, done.id)
      {:ok, _} = Reminders.delete(user, deleted.id, %{"lock_version" => 1})

      {:ok, all} = Reminders.list(user)
      ids = Enum.map(all, & &1.id)

      assert Enum.sort(ids) == Enum.sort([active.id, done.id])
      refute other.id in ids
      refute deleted.id in ids

      assert {:ok, [%Reminder{id: id}]} = Reminders.list(user, "completed")
      assert id == done.id
      assert {:error, %Ecto.Changeset{}} = Reminders.list(user, "archived")
    end
  end

  describe "update/3" do
    test "changes the fields and increments lock_version" do
      user = create_session().user
      reminder = create!(user, time_params())

      assert {:ok, updated} =
               Reminders.update(user, reminder.id, %{
                 "task" => "Call the savings bank",
                 "lock_version" => 1
               })

      assert updated.task == "Call the savings bank"
      assert updated.lock_version == 2
    end

    test "a stale or missing lock_version is refused and changes nothing" do
      user = create_session().user
      reminder = create!(user, time_params())
      {:ok, _} = Reminders.update(user, reminder.id, %{"task" => "First", "lock_version" => 1})

      assert Reminders.update(user, reminder.id, %{"task" => "Stale", "lock_version" => 1}) ==
               {:error, :stale}

      assert :lock_version in error_fields(
               Reminders.update(user, reminder.id, %{"task" => "Missing"})
             )

      assert Repo.get!(Reminder, reminder.id).task == "First"
    end

    test "a completed reminder cannot be edited" do
      user = create_session().user
      reminder = create!(user, time_params())
      {:ok, _} = Reminders.complete(user, reminder.id)

      assert Reminders.update(user, reminder.id, %{"task" => "x", "lock_version" => 2}) ==
               {:error, :conflict}
    end

    test "status may only move to active or cancelled" do
      user = create_session().user
      reminder = create!(user, time_params())

      assert :status in error_fields(
               Reminders.update(user, reminder.id, %{"status" => "completed", "lock_version" => 1})
             )

      assert {:ok, %Reminder{status: "cancelled"}} =
               Reminders.update(user, reminder.id, %{"status" => "cancelled", "lock_version" => 1})
    end

    test "re-validates the trigger rules when the trigger changes" do
      user = create_session().user
      reminder = create!(user, time_params())

      # Switching to location without clearing scheduled_at is refused.
      assert :scheduled_at in error_fields(
               Reminders.update(user, reminder.id, %{
                 "trigger_type" => "location",
                 "place_categories" => ["pharmacy"],
                 "lock_version" => 1
               })
             )

      assert {:ok, %Reminder{trigger_type: "location", scheduled_at: nil}} =
               Reminders.update(user, reminder.id, %{
                 "trigger_type" => "location",
                 "place_categories" => ["pharmacy"],
                 "scheduled_at" => nil,
                 "lock_version" => 1
               })
    end

    test "refuses unknown fields" do
      user = create_session().user
      reminder = create!(user, time_params())

      assert :fields in error_fields(
               Reminders.update(user, reminder.id, %{
                 "user_id" => Ecto.UUID.generate(),
                 "lock_version" => 1
               })
             )
    end
  end

  describe "complete/2" do
    test "completes an active reminder and records completed_at" do
      user = create_session().user
      reminder = create!(user, time_params())

      assert {:ok, done} = Reminders.complete(user, reminder.id)
      assert done.status == "completed"
      assert %DateTime{} = done.completed_at
      assert done.lock_version == 2
    end

    test "completing an already completed reminder changes nothing" do
      user = create_session().user
      reminder = create!(user, time_params())
      {:ok, first} = Reminders.complete(user, reminder.id)
      {:ok, again} = Reminders.complete(user, reminder.id)

      assert again.lock_version == first.lock_version
      assert again.completed_at == first.completed_at
    end

    test "a cancelled reminder cannot be completed" do
      user = create_session().user
      reminder = create!(user, time_params())

      {:ok, _} =
        Reminders.update(user, reminder.id, %{"status" => "cancelled", "lock_version" => 1})

      assert Reminders.complete(user, reminder.id) == {:error, :conflict}
    end
  end

  describe "snooze/3" do
    test "sets snooze_until on an active reminder when the lock_version matches" do
      user = create_session().user
      reminder = create!(user, time_params())
      until = future_iso(1800)

      assert {:ok, snoozed} =
               Reminders.snooze(user, reminder.id, %{"snooze_until" => until, "lock_version" => 1})

      assert %DateTime{} = snoozed.snooze_until
      assert snoozed.lock_version == 2
    end

    test "rejects a past time, a stale version and a non-active reminder" do
      user = create_session().user
      reminder = create!(user, time_params())

      assert :snooze_until in error_fields(
               Reminders.snooze(user, reminder.id, %{
                 "snooze_until" => future_iso(-60),
                 "lock_version" => 1
               })
             )

      assert Reminders.snooze(user, reminder.id, %{
               "snooze_until" => future_iso(),
               "lock_version" => 9
             }) == {:error, :stale}

      {:ok, _} = Reminders.complete(user, reminder.id)

      assert Reminders.snooze(user, reminder.id, %{
               "snooze_until" => future_iso(),
               "lock_version" => 2
             }) == {:error, :conflict}
    end

    test "a missing snooze_until is refused" do
      user = create_session().user
      reminder = create!(user, time_params())

      assert :snooze_until in error_fields(
               Reminders.snooze(user, reminder.id, %{"lock_version" => 1})
             )
    end
  end

  # Fixed far-future instant, so the offset tests do not depend on the clock.
  @instant ~U[2099-12-02 10:00:00Z]

  defp same_instant?(actual, expected), do: DateTime.compare(actual, expected) == :eq

  describe "timestamp offsets" do

    test "accepts a UTC Z timestamp" do
      user = create_session().user

      assert {:ok, reminder} =
               Reminders.create(user, time_params(%{"scheduled_at" => "2099-12-02T10:00:00Z"}))

      assert same_instant?(reminder.scheduled_at, @instant)
    end

    test "accepts +04:00 and converts to the same UTC instant" do
      user = create_session().user

      assert {:ok, reminder} =
               Reminders.create(user, time_params(%{"scheduled_at" => "2099-12-02T14:00:00+04:00"}))

      assert same_instant?(reminder.scheduled_at, @instant)
    end

    test "accepts another offset (-05:30) and converts to the same UTC instant" do
      user = create_session().user

      assert {:ok, reminder} =
               Reminders.create(user, time_params(%{"scheduled_at" => "2099-12-02T04:30:00-05:30"}))

      assert same_instant?(reminder.scheduled_at, @instant)
    end

    test "rejects a timestamp without an offset" do
      user = create_session().user

      assert :scheduled_at in error_fields(
               Reminders.create(user, time_params(%{"scheduled_at" => "2099-12-02T10:00:00"}))
             )
    end

    test "rejects a minute-only timestamp without an offset" do
      user = create_session().user

      assert :scheduled_at in error_fields(
               Reminders.create(user, time_params(%{"scheduled_at" => "2099-12-02T10:00"}))
             )
    end

    test "rejects an update that sets scheduled_at without an offset, and changes nothing" do
      user = create_session().user
      reminder = create!(user, time_params(%{"scheduled_at" => "2099-12-02T10:00:00Z"}))

      assert :scheduled_at in error_fields(
               Reminders.update(user, reminder.id, %{"scheduled_at" => "2099-12-03T09:00", "lock_version" => 1})
             )

      assert same_instant?(Repo.get!(Reminder, reminder.id).scheduled_at, @instant)
    end

    test "rejects a snooze timestamp without an offset, and accepts one with Z" do
      user = create_session().user
      reminder = create!(user, time_params())

      assert :snooze_until in error_fields(
               Reminders.snooze(user, reminder.id, %{"snooze_until" => "2099-12-02T10:00:00", "lock_version" => 1})
             )

      assert Repo.get!(Reminder, reminder.id).snooze_until == nil

      assert {:ok, snoozed} =
               Reminders.snooze(user, reminder.id, %{"snooze_until" => "2099-12-02T10:00:00Z", "lock_version" => 1})

      assert same_instant?(snoozed.snooze_until, @instant)
    end
  end

  describe "delete/3" do
    test "soft-deletes the reminder: the row stays, and later reads do not find it" do
      user = create_session().user
      reminder = create!(user, time_params())

      assert {:ok, deleted} = Reminders.delete(user, reminder.id, %{"lock_version" => 1})
      assert %DateTime{} = deleted.deleted_at

      assert %Reminder{deleted_at: %DateTime{}} = Repo.get!(Reminder, reminder.id)
      assert Reminders.get(user, reminder.id) == nil
      assert Reminders.delete(user, reminder.id, %{"lock_version" => 2}) == {:error, :not_found}
    end

    test "a stale or missing lock_version is refused and nothing is deleted" do
      user = create_session().user
      reminder = create!(user, time_params())

      assert Reminders.delete(user, reminder.id, %{"lock_version" => 7}) == {:error, :stale}
      assert :lock_version in error_fields(Reminders.delete(user, reminder.id, %{}))
      assert Repo.get!(Reminder, reminder.id).deleted_at == nil
    end
  end
end
