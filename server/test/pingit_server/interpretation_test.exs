defmodule PingitServer.InterpretationTest do
  # The interpretation service with the fake provider. No network, no database, no cost.
  use ExUnit.Case, async: true

  alias PingitServer.Accounts.User
  alias PingitServer.Interpretation
  alias PingitServer.Interpretation.{FakeProvider, Result}

  defp user(timezone \\ "Europe/Berlin"), do: %User{id: Ecto.UUID.generate(), timezone: timezone}

  defp ready_location do
    %{
      "status" => "ready",
      "task" => "Buy milk",
      "trigger_type" => "location",
      "scheduled_at" => nil,
      "place_categories" => ["grocery_store"],
      "radius_m" => nil,
      "clarification_question" => nil
    }
  end

  defp request_sent do
    assert_received {:interpretation_request, request}
    request
  end

  describe "successful interpretation" do
    test "a location request returns the validated result and sends the prompt as data" do
      FakeProvider.put_response({:ok, ready_location()})

      assert {:ok, %Result{status: "ready", place_categories: ["grocery_store"], radius_m: 200}} =
               Interpretation.interpret(user(), %{
                 "text" => "Buy milk",
                 "timezone" => "Europe/Berlin"
               })

      request = request_sent()
      assert request.system =~ "JSON only"

      assert %{"request_text" => "Buy milk", "timezone" => "Europe/Berlin"} =
               Jason.decode!(request.user)

      assert "electronics_store" in Jason.decode!(request.user)["allowed_place_categories"]
      assert request.schema["required"] != []
    end

    test "relative dates use the supplied timezone, not UTC" do
      FakeProvider.put_response({:ok, ready_location()})

      Interpretation.interpret(user(), %{"text" => "Buy milk", "timezone" => "Asia/Tokyo"})

      local = Jason.decode!(request_sent().user)["local_datetime"]
      assert String.ends_with?(local, "+09:00")
    end

    test "without a supplied timezone, the user's stored timezone is used" do
      FakeProvider.put_response({:ok, ready_location()})

      assert {:ok, _} =
               Interpretation.interpret(user("America/New_York"), %{"text" => "Buy milk"})

      assert Jason.decode!(request_sent().user)["timezone"] == "America/New_York"
    end

    test "a clarification is a successful result, not an error" do
      FakeProvider.put_response(
        {:ok,
         %{
           "status" => "needs_clarification",
           "missing" => ["time"],
           "task" => "Call the bank",
           "trigger_type" => "time",
           "scheduled_at" => nil,
           "place_categories" => [],
           "radius_m" => nil,
           "clarification_question" => "What time should I remind you to call the bank?"
         }}
      )

      assert {:ok, %Result{status: "needs_clarification"} = result} =
               Interpretation.interpret(user(), %{"text" => "Remind me to call the bank"})

      assert result.clarification_question =~ "What time"
    end
  end

  describe "input validation (no provider call)" do
    test "blank text is rejected before any provider call" do
      assert {:error, %Ecto.Changeset{valid?: false}} =
               Interpretation.interpret(user(), %{"text" => "   "})

      refute_received {:interpretation_request, _}
    end

    test "text over 500 graphemes is rejected" do
      assert {:error, %Ecto.Changeset{valid?: false}} =
               Interpretation.interpret(user(), %{"text" => String.duplicate("a", 501)})
    end

    test "control characters in the text are rejected" do
      assert {:error, %Ecto.Changeset{valid?: false}} =
               Interpretation.interpret(user(), %{"text" => "Buy\u0000milk"})
    end

    test "NUL and ESC are rejected before any provider call" do
      for text <- ["Buy\u0000milk", "Buy\u001Bmilk", "Buy\u007Fmilk"] do
        assert {:error, %Ecto.Changeset{valid?: false} = changeset} =
                 Interpretation.interpret(user(), %{"text" => text})

        assert {"contains characters that are not allowed", _} = changeset.errors[:text]
      end

      refute_received {:interpretation_request, _}
    end

    test "a 501-grapheme text is still rejected, and a 500-grapheme text is accepted" do
      assert {:error, %Ecto.Changeset{valid?: false}} =
               Interpretation.interpret(user(), %{"text" => String.duplicate("a", 501)})

      FakeProvider.put_response({:ok, ready_location()})

      assert {:ok, _} = Interpretation.interpret(user(), %{"text" => String.duplicate("a", 500)})
    end

    test "a newline-separated clarification passes validation and reaches the provider unchanged" do
      text = "Original: Call Amaan tomorrow at 10 am\nAnswer: 10 AM"
      FakeProvider.put_response({:ok, ready_location()})

      assert {:ok, _} = Interpretation.interpret(user(), %{"text" => text})

      assert Jason.decode!(request_sent().user)["request_text"] == text
    end

    test "several Answer lines are kept in order, one per line" do
      text = "Original: Call the bank\nAnswer: Tomorrow\nAnswer: 10 AM"
      FakeProvider.put_response({:ok, ready_location()})

      assert {:ok, _} = Interpretation.interpret(user(), %{"text" => text})

      assert Jason.decode!(request_sent().user)["request_text"] == text
    end

    test "CRLF and lone CR are normalised to LF before the provider call" do
      FakeProvider.put_response({:ok, ready_location()})

      assert {:ok, _} =
               Interpretation.interpret(user(), %{
                 "text" => "Original: Call\r\nAnswer: 10 AM\rDone"
               })

      assert Jason.decode!(request_sent().user)["request_text"] ==
               "Original: Call\nAnswer: 10 AM\nDone"
    end

    test "tabs are allowed and passed through unchanged" do
      FakeProvider.put_response({:ok, ready_location()})

      assert {:ok, _} = Interpretation.interpret(user(), %{"text" => "Call\tAmaan"})

      assert Jason.decode!(request_sent().user)["request_text"] == "Call\tAmaan"
    end

    test "surrounding whitespace and line breaks are trimmed" do
      FakeProvider.put_response({:ok, ready_location()})

      assert {:ok, _} = Interpretation.interpret(user(), %{"text" => "\n  Buy milk\r\n"})

      assert Jason.decode!(request_sent().user)["request_text"] == "Buy milk"
    end

    test "an invalid IANA timezone is rejected" do
      assert {:error, %Ecto.Changeset{valid?: false} = cs} =
               Interpretation.interpret(user(), %{
                 "text" => "Buy milk",
                 "timezone" => "Mars/Olympus"
               })

      assert {"is not a valid IANA time zone", _} = cs.errors[:timezone]
    end

    test "no timezone anywhere is rejected" do
      assert {:error, %Ecto.Changeset{valid?: false}} =
               Interpretation.interpret(user(nil), %{"text" => "Buy milk"})
    end

    test "an unknown field such as user_id is rejected" do
      assert {:error, %Ecto.Changeset{valid?: false} = cs} =
               Interpretation.interpret(user(), %{"text" => "Buy milk", "user_id" => "x"})

      assert {"contains fields that are not allowed", _} = cs.errors[:fields]
      refute_received {:interpretation_request, _}
    end
  end

  describe "provider failures never produce a reminder" do
    for {reason, label} <- [
          {:timeout, "timeout"},
          {:unauthorized, "authentication failure"},
          {:rate_limited, "rate limit"},
          {:unavailable, "provider error"},
          {:malformed, "malformed JSON"},
          {:invalid_request, "invalid request"},
          {:not_configured, "missing key"}
        ] do
      test "#{label} maps to one generic unavailable error" do
        FakeProvider.put_response({:error, unquote(reason)})

        assert Interpretation.interpret(user(), %{"text" => "Buy milk"}) ==
                 {:error, :interpretation_unavailable}
      end
    end

    test "a non-object provider result is unavailable" do
      FakeProvider.put_response({:ok, ["ready"]})

      assert Interpretation.interpret(user(), %{"text" => "Buy milk"}) ==
               {:error, :interpretation_unavailable}
    end
  end

  describe "invalid model output is rejected by backend validation" do
    test "an unsupported category from the model is rejected, not passed on" do
      FakeProvider.put_response({:ok, %{ready_location() | "place_categories" => ["casino"]}})

      assert Interpretation.interpret(user(), %{"text" => "Visit the casino"}) ==
               {:error, :interpretation_unavailable}
    end

    test "a past or offset-less time from the model is rejected" do
      FakeProvider.put_response(
        {:ok,
         %{
           ready_location()
           | "trigger_type" => "time",
             "scheduled_at" => "2020-01-01T10:00:00",
             "place_categories" => []
         }}
      )

      assert Interpretation.interpret(user(), %{"text" => "Call the bank"}) ==
               {:error, :interpretation_unavailable}
    end

    test "an extra model field is rejected" do
      FakeProvider.put_response({:ok, Map.put(ready_location(), "reminder_id", "abc")})

      assert Interpretation.interpret(user(), %{"text" => "Buy milk"}) ==
               {:error, :interpretation_unavailable}
    end
  end
end
