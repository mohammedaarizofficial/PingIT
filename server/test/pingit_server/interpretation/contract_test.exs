defmodule PingitServer.Interpretation.ContractTest do
  # Backend validation of model output. Model output is untrusted: every rule here is enforced
  # independently of the provider.
  use ExUnit.Case, async: true

  alias PingitServer.Interpretation.{Contract, Result}

  @now ~U[2026-12-03 09:00:00Z]
  @future "2026-12-04T10:00:00+01:00"

  defp base(overrides) do
    Map.merge(
      %{
        "status" => "ready",
        "task" => "Buy milk",
        "trigger_type" => "location",
        "scheduled_at" => nil,
        "place_categories" => ["grocery_store"],
        "radius_m" => nil,
        "clarification_question" => nil
      },
      overrides
    )
  end

  defp time_ready(overrides \\ %{}) do
    base(
      Map.merge(
        %{"trigger_type" => "time", "scheduled_at" => @future, "place_categories" => []},
        overrides
      )
    )
  end

  defp clarification(overrides) do
    base(
      Map.merge(
        %{
          "status" => "needs_clarification",
          "missing" => ["time"],
          "task" => "Call the bank",
          "trigger_type" => "time",
          "scheduled_at" => nil,
          "place_categories" => [],
          "radius_m" => nil,
          "clarification_question" => "What time should I remind you?"
        },
        overrides
      )
    )
  end

  defp valid?(raw), do: match?({:ok, %Result{}}, Contract.validate(raw, @now))
  defp invalid?(raw), do: Contract.validate(raw, @now) == {:error, :invalid}

  describe "ready location reminders" do
    test "a grocery reminder gets the default 200 m radius and no time" do
      assert {:ok, %Result{} = r} = Contract.validate(base(%{}), @now)
      assert r.status == "ready"
      assert r.trigger_type == "location"
      assert r.place_categories == ["grocery_store"]
      assert r.radius_m == 200
      assert r.scheduled_at == nil
      assert r.clarification_question == nil
    end

    test "the expanded allowlist is accepted: electronics_store and pet_store" do
      assert valid?(
               base(%{
                 "task" => "Buy a phone charger",
                 "place_categories" => ["electronics_store"]
               })
             )

      assert valid?(base(%{"task" => "Buy cat food", "place_categories" => ["pet_store"]}))
    end

    test "a category outside the allowlist is rejected" do
      assert invalid?(base(%{"place_categories" => ["gym"]}))
    end

    test "an explicit radius inside the limits is kept, outside is rejected" do
      assert {:ok, %Result{radius_m: 1000}} = Contract.validate(base(%{"radius_m" => 1000}), @now)
      assert invalid?(base(%{"radius_m" => 10}))
      assert invalid?(base(%{"radius_m" => 5001}))
    end

    test "an empty place list is rejected for a ready location reminder" do
      assert invalid?(base(%{"place_categories" => []}))
    end

    test "a scheduled time is rejected on a location reminder" do
      assert invalid?(base(%{"scheduled_at" => @future}))
    end
  end

  describe "ready time reminders" do
    test "a time with an explicit offset is returned as the same instant in UTC" do
      assert {:ok, %Result{} = r} = Contract.validate(time_ready(), @now)
      assert r.trigger_type == "time"
      assert r.scheduled_at == ~U[2026-12-04 09:00:00Z]
      assert r.radius_m == nil
      assert r.place_categories == []
    end

    test "a time without an explicit offset is rejected, never read as UTC" do
      assert invalid?(time_ready(%{"scheduled_at" => "2026-12-04T10:00:00"}))
    end

    test "a past time is a clarification signal, not a reminder" do
      assert Contract.validate(time_ready(%{"scheduled_at" => "2026-12-02T10:00:00Z"}), @now) ==
               {:error, :past_time}
    end

    test "an impossible date is rejected" do
      assert invalid?(time_ready(%{"scheduled_at" => "2026-02-30T10:00:00Z"}))
    end

    test "a non-timestamp string is rejected" do
      assert invalid?(time_ready(%{"scheduled_at" => "tomorrow at ten"}))
    end

    test "a missing time is rejected" do
      assert invalid?(time_ready(%{"scheduled_at" => nil}))
    end

    test "places on a time reminder are rejected" do
      assert invalid?(time_ready(%{"place_categories" => ["pharmacy"]}))
    end

    test "a stray radius from the model is cleared, not rejected" do
      assert {:ok, %Result{radius_m: nil}} =
               Contract.validate(time_ready(%{"radius_m" => 300}), @now)
    end
  end

  describe "needs_clarification" do
    test "a question with a partial result is accepted and carries no radius" do
      assert {:ok, %Result{} = r} = Contract.validate(clarification(%{"radius_m" => 300}), @now)
      assert r.status == "needs_clarification"
      assert r.clarification_question == "What time should I remind you?"
      assert r.radius_m == nil
    end

    test "a task may be null when the request did not contain one" do
      assert {:ok, %Result{task: nil}} =
               Contract.validate(clarification(%{"task" => nil, "trigger_type" => nil}), @now)
    end

    test "the question is required" do
      assert invalid?(clarification(%{"clarification_question" => nil}))
      assert invalid?(clarification(%{"clarification_question" => "   "}))
    end

    test "the question has a length limit and no control characters" do
      assert invalid?(clarification(%{"clarification_question" => String.duplicate("a", 201)}))
      assert invalid?(clarification(%{"clarification_question" => "Who?\u0000"}))
    end

    test "an unsupported category is rejected even in a clarification" do
      assert invalid?(
               clarification(%{"trigger_type" => "location", "place_categories" => ["gym"]})
             )
    end
  end

  describe "envelope and fields" do
    test "unknown keys are rejected, including owner and reminder fields" do
      assert invalid?(base(%{"user_id" => "00000000-0000-0000-0000-000000000000"}))
      assert invalid?(base(%{"status_changed" => true}))
    end

    test "an unknown status is rejected, including reminder statuses" do
      assert invalid?(base(%{"status" => "completed"}))
      assert invalid?(base(%{"status" => nil}))
    end

    test "a missing status is rejected" do
      assert invalid?(Map.delete(base(%{}), "status"))
    end

    test "a ready task is required" do
      assert invalid?(base(%{"task" => nil}))
      assert invalid?(base(%{"task" => "   "}))
    end

    test "a ready task has a 100-grapheme limit and no control characters" do
      assert valid?(base(%{"task" => String.duplicate("a", 100)}))
      assert invalid?(base(%{"task" => String.duplicate("a", 101)}))
      assert invalid?(base(%{"task" => "Buy\u0007milk"}))
    end

    test "a trigger type outside time and location is rejected" do
      assert invalid?(base(%{"trigger_type" => "none"}))
    end

    test "non-object output is rejected" do
      assert Contract.validate(["ready"], @now) == {:error, :invalid}
      assert Contract.validate("ready", @now) == {:error, :invalid}
      assert Contract.validate(nil, @now) == {:error, :invalid}
    end

    test "wrong JSON types are rejected" do
      assert invalid?(base(%{"radius_m" => "200 metres"}))
      assert invalid?(base(%{"place_categories" => "grocery_store"}))
      assert invalid?(base(%{"place_categories" => [1]}))
    end
  end

  test "the JSON schema lists exactly the contract keys and the shared allowlist" do
    schema = Contract.json_schema()
    assert Enum.sort(schema["required"]) == Enum.sort(Contract.keys())
    assert schema["additionalProperties"] == false

    assert schema["properties"]["place_categories"]["items"]["enum"] ==
             PingitServer.Reminders.Reminder.place_categories()
  end
end
