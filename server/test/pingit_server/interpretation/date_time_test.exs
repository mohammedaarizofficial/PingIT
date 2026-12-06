defmodule PingitServer.Interpretation.DateTimeTest do
  # A time reminder is ready only with a complete date and time. Missing or past parts become a
  # focused clarification. Mocked provider only: no network, no cost.
  use ExUnit.Case, async: true

  alias PingitServer.Accounts.User
  alias PingitServer.Interpretation
  alias PingitServer.Interpretation.{Contract, FakeProvider, Result}

  @now ~U[2026-12-03 09:00:00Z]

  defp output(overrides) do
    Map.merge(
      %{
        "status" => "ready",
        "task" => "Talk to my teacher",
        "trigger_type" => "time",
        "scheduled_at" => "2026-12-04T10:00:00+01:00",
        "place_categories" => [],
        "radius_m" => nil,
        "clarification_question" => nil,
        "missing" => []
      },
      overrides
    )
  end

  defp clarification(overrides) do
    output(
      Map.merge(
        %{
          "status" => "needs_clarification",
          "task" => "Talk to my teacher",
          "scheduled_at" => nil,
          "clarification_question" => "Which day should I remind you?",
          "missing" => ["date"]
        },
        overrides
      )
    )
  end

  defp user, do: %User{id: Ecto.UUID.generate(), timezone: "Europe/Berlin"}

  describe "missing date or time is a clarification" do
    test "time only (no date) asks for the date" do
      assert {:ok, %Result{status: "needs_clarification", missing: ["date"], scheduled_at: nil}} =
               Contract.validate(clarification(%{"missing" => ["date"]}), @now)
    end

    test "date only (no time) asks for the time" do
      assert {:ok, %Result{status: "needs_clarification", missing: ["time"], scheduled_at: nil}} =
               Contract.validate(
                 clarification(%{
                   "missing" => ["time"],
                   "clarification_question" => "What time?"
                 }),
                 @now
               )
    end

    test "neither date nor time asks for both" do
      assert {:ok, %Result{missing: ["date", "time"]}} =
               Contract.validate(clarification(%{"missing" => ["date", "time"]}), @now)
    end

    test "a clarification with no scheduled_at must name what is missing" do
      assert Contract.validate(clarification(%{"missing" => []}), @now) == {:error, :invalid}
    end

    test "a clarification must not name a part that is already complete" do
      complete =
        clarification(%{"scheduled_at" => "2026-12-04T10:00:00+01:00", "missing" => ["date"]})

      assert Contract.validate(complete, @now) == {:error, :invalid}
    end

    test "only date and time are valid missing parts" do
      assert Contract.validate(clarification(%{"missing" => ["colour"]}), @now) ==
               {:error, :invalid}
    end

    test "a location clarification names no time part" do
      location =
        clarification(%{
          "trigger_type" => "location",
          "place_categories" => ["pharmacy"],
          "missing" => ["time"]
        })

      assert Contract.validate(location, @now) == {:error, :invalid}
    end
  end

  describe "ready time reminders are complete" do
    test "date and time with an offset are ready, returned as UTC" do
      assert {:ok, %Result{status: "ready", scheduled_at: ~U[2026-12-04 09:00:00Z], missing: []}} =
               Contract.validate(output(%{}), @now)
    end

    test "a non-empty missing list is never ready" do
      assert Contract.validate(output(%{"missing" => ["time"]}), @now) == {:error, :invalid}
    end

    test "a ready time without scheduled_at is rejected" do
      assert Contract.validate(output(%{"scheduled_at" => nil}), @now) == {:error, :invalid}
    end

    test "a date without a time is not a complete scheduled_at" do
      assert Contract.validate(output(%{"scheduled_at" => "2026-12-04"}), @now) ==
               {:error, :invalid}
    end

    test "a timestamp without an offset is rejected, never read as UTC" do
      assert Contract.validate(output(%{"scheduled_at" => "2026-12-04T10:00:00"}), @now) ==
               {:error, :invalid}
    end
  end

  describe "time that has already passed" do
    test "is reported as past_time, not as a generic failure" do
      assert Contract.validate(output(%{"scheduled_at" => "2026-12-03T08:00:00Z"}), @now) ==
               {:error, :past_time}
    end

    test "is still invalid when another field is also wrong" do
      assert Contract.validate(
               output(%{"scheduled_at" => "2026-12-03T08:00:00Z", "task" => nil}),
               @now
             ) ==
               {:error, :invalid}
    end

    test "past_time_result asks for a future date and time" do
      result = Contract.past_time_result()
      assert result.status == "needs_clarification"
      assert result.missing == ["date", "time"]
      assert result.scheduled_at == nil
      assert result.clarification_question =~ "future date and time"
    end
  end

  describe "offsets and durations" do
    test "a time in another offset is converted to the same instant in UTC" do
      assert {:ok, %Result{scheduled_at: ~U[2026-12-04 00:00:00Z]}} =
               Contract.validate(output(%{"scheduled_at" => "2026-12-04T09:00:00+09:00"}), @now)
    end

    test "a relative duration resolved by the model is kept as the same instant" do
      start = DateTime.utc_now() |> DateTime.truncate(:second)
      in_two_hours = DateTime.add(start, 7200, :second)
      offset_value = Calendar.strftime(in_two_hours, "%Y-%m-%dT%H:%M:%S") <> "+00:00"

      assert {:ok, %Result{scheduled_at: at}} =
               Contract.validate(output(%{"scheduled_at" => offset_value}), start)

      assert DateTime.compare(at, in_two_hours) == :eq
    end
  end

  describe "through the service (mocked provider)" do
    test "a time-only request returns a date clarification with the time kept in the request" do
      FakeProvider.put_response(
        {:ok,
         clarification(%{
           "missing" => ["date"],
           "clarification_question" => "Which day should I remind you at 5 PM?"
         })}
      )

      assert {:ok,
              %Result{status: "needs_clarification", missing: ["date"], clarification_question: q}} =
               Interpretation.interpret(user(), %{
                 "text" => "Remind me to talk to my teacher. Answer: At 5 PM.",
                 "timezone" => "Europe/Berlin"
               })

      assert q =~ "5 PM"
    end

    test "the combined text keeps the original instruction and the earlier answer when a date is added" do
      FakeProvider.put_response({:ok, output(%{})})

      combined = "Original: Remind me to talk to my teacher. Answer: At 5 PM. Answer: Tomorrow."

      # Fixed reference time, so the 2026-12-04 date is in the future regardless of when this runs.
      assert {:ok, %Result{status: "ready"}} =
               Interpretation.interpret(
                 user(),
                 %{"text" => combined, "timezone" => "Europe/Berlin"},
                 now: @now
               )

      assert_received {:interpretation_request, request}
      assert %{"request_text" => ^combined} = Jason.decode!(request.user)
    end

    test "a past time through the service becomes a focused clarification, not an error" do
      FakeProvider.put_response({:ok, output(%{"scheduled_at" => "2020-01-01T10:00:00+01:00"})})

      assert {:ok, %Result{status: "needs_clarification", missing: ["date", "time"]} = result} =
               Interpretation.interpret(user(), %{
                 "text" => "Today at 5 AM",
                 "timezone" => "Europe/Berlin"
               })

      assert result.clarification_question =~ "already passed"
    end

    test "a duration request returns a ready result at the model's future instant" do
      start = DateTime.utc_now() |> DateTime.truncate(:second)
      in_two_hours = DateTime.add(start, 7200, :second)
      value = Calendar.strftime(in_two_hours, "%Y-%m-%dT%H:%M:%S") <> "+00:00"
      FakeProvider.put_response({:ok, output(%{"scheduled_at" => value})})

      assert {:ok, %Result{status: "ready", scheduled_at: at}} =
               Interpretation.interpret(%User{timezone: "Europe/Berlin"}, %{
                 "text" => "In 2 hours, call the bank",
                 "timezone" => "Europe/Berlin"
               })

      assert DateTime.diff(at, in_two_hours) in -2..2
    end

    test "a Tokyo request keeps its offset converted to UTC" do
      FakeProvider.put_response({:ok, output(%{"scheduled_at" => "2099-12-04T10:00:00+09:00"})})

      assert {:ok, %Result{status: "ready", scheduled_at: ~U[2099-12-04 01:00:00Z]}} =
               Interpretation.interpret(%User{timezone: "Asia/Tokyo"}, %{
                 "text" => "Call the bank tomorrow at 10",
                 "timezone" => "Asia/Tokyo"
               })
    end

    test "location reminders still work" do
      FakeProvider.put_response(
        {:ok,
         %{
           "status" => "ready",
           "task" => "Buy milk",
           "trigger_type" => "location",
           "scheduled_at" => nil,
           "place_categories" => ["grocery_store"],
           "radius_m" => nil,
           "clarification_question" => nil,
           "missing" => []
         }}
      )

      assert {:ok, %Result{status: "ready", trigger_type: "location", radius_m: 200}} =
               Interpretation.interpret(user(), %{
                 "text" => "Buy milk",
                 "timezone" => "Europe/Berlin"
               })
    end
  end
end
