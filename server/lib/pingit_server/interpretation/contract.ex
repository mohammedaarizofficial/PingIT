defmodule PingitServer.Interpretation.Contract do
  @moduledoc """
  The interpretation contract. Every provider's output passes through `validate/2`, so Gemini (or
  any later provider) cannot write fields the contract does not name, use a status it does not
  define, or pick a category outside the reminder allowlist.

  Validation is strict where it matters:

    * unknown keys are rejected;
    * `status` is `ready` or `needs_clarification`;
    * a ready time reminder has a complete `scheduled_at`: a date and a time, an explicit UTC
      offset, in the future at `now`. Its `missing` list is empty;
    * a clarification for a time reminder without `scheduled_at` names what is missing: `date`,
      `time`, or both. A clarification never names a part that is already complete;
    * a time that has already passed is not an error: it becomes a focused clarification
      (`past_time_result/0`);
    * `place_categories` values come from `PingitServer.Reminders.Reminder.place_categories/0`;
    * `radius_m` is within the reminder limits, and defaults to 200 for ready location reminders;
    * text is control-free and within length limits.

  Any other failure returns `{:error, :invalid}`. The reason is not returned, so it cannot leak
  model output to callers. The JSON schema sent to the provider is `json_schema/0`. It only guides
  the model, and this module still enforces every rule.
  """

  import Ecto.Changeset

  alias PingitServer.Accounts.Input
  alias PingitServer.Interpretation.Result
  alias PingitServer.Reminders.Reminder

  @keys ~w(status task trigger_type scheduled_at place_categories radius_m clarification_question missing)
  @statuses ~w(ready needs_clarification)
  @trigger_types ~w(time location)
  @missing_parts ~w(date time)
  @max_task_graphemes 100
  @max_question_graphemes 200

  @types %{
    status: :string,
    task: :string,
    trigger_type: :string,
    scheduled_at: :string,
    place_categories: {:array, :string},
    radius_m: :integer,
    clarification_question: :string,
    missing: {:array, :string}
  }

  @past_time_question "That time has already passed. Which future date and time should I use?"

  @doc "The keys every interpretation may contain."
  def keys, do: @keys

  @doc """
  Validates decoded model output against the contract. `now` is the current instant, used to
  reject past times. Returns `{:ok, %Result{}}`, `{:error, :past_time}` when the only problem is a
  time that has already passed, or `{:error, :invalid}`.
  """
  @spec validate(term(), DateTime.t()) :: {:ok, Result.t()} | {:error, :past_time | :invalid}
  def validate(raw, %DateTime{} = now) when is_map(raw) do
    if Map.drop(raw, @keys) == %{} do
      raw |> build_changeset(now) |> to_result()
    else
      {:error, :invalid}
    end
  end

  def validate(_raw, _now), do: {:error, :invalid}

  @doc """
  The clarification returned when the model's time is already in the past. It is a backend
  result, not a model output, so its wording is fixed and asks for a future date and time.
  """
  @spec past_time_result() :: Result.t()
  def past_time_result do
    %Result{
      status: "needs_clarification",
      trigger_type: "time",
      missing: ["date", "time"],
      clarification_question: @past_time_question
    }
  end

  @doc "JSON Schema (structured output) sent to the provider. Enforced again by `validate/2`."
  def json_schema do
    %{
      "type" => "object",
      "properties" => %{
        "status" => %{"type" => "string", "enum" => @statuses},
        "task" => %{"type" => ["string", "null"], "maxLength" => @max_task_graphemes},
        "trigger_type" => %{"type" => ["string", "null"], "enum" => @trigger_types ++ [nil]},
        "scheduled_at" => %{
          "type" => ["string", "null"],
          "description" =>
            "ISO 8601 date-time with an explicit UTC offset, e.g. 2026-12-04T10:00:00+01:00. Both a date and a time, or null."
        },
        "place_categories" => %{
          "type" => "array",
          "items" => %{"type" => "string", "enum" => Reminder.place_categories()}
        },
        "radius_m" => %{"type" => ["integer", "null"], "minimum" => 50, "maximum" => 5000},
        "clarification_question" => %{
          "type" => ["string", "null"],
          "maxLength" => @max_question_graphemes
        },
        "missing" => %{
          "type" => "array",
          "items" => %{"type" => "string", "enum" => @missing_parts},
          "description" =>
            "For needs_clarification: exactly the parts still missing or ambiguous (date, time, or both). Empty for ready."
        }
      },
      "required" => @keys,
      "additionalProperties" => false
    }
  end

  # -- Changeset -------------------------------------------------------------------------

  defp build_changeset(raw, now) do
    {%{}, @types}
    |> cast(raw, Map.keys(@types))
    |> update_change(:task, &String.trim/1)
    |> update_change(:clarification_question, &String.trim/1)
    |> validate_required([:status])
    |> validate_inclusion(:status, @statuses)
    |> validate_by_status(now)
  end

  defp validate_by_status(changeset, now) do
    if changeset.valid? do
      case get_field(changeset, :status) do
        "ready" -> validate_ready(changeset, now)
        "needs_clarification" -> validate_needs_clarification(changeset, now)
      end
    else
      changeset
    end
  end

  defp validate_ready(changeset, now) do
    changeset
    |> validate_required([:task, :trigger_type])
    |> validate_text_field(:task, @max_task_graphemes)
    |> validate_inclusion(:trigger_type, @trigger_types)
    |> clear(:clarification_question)
    |> validate_missing_parts()
    |> reject_missing_when_ready()
    |> validate_trigger(now, required?: true)
  end

  defp validate_needs_clarification(changeset, now) do
    changeset
    |> validate_required([:clarification_question])
    |> validate_text_field(:clarification_question, @max_question_graphemes)
    |> validate_text_field(:task, @max_task_graphemes)
    |> validate_inclusion(:trigger_type, @trigger_types)
    |> clear(:radius_m)
    |> validate_missing_parts()
    |> validate_trigger(now, required?: false)
    |> validate_missing_consistency()
  end

  # A ready reminder has nothing missing. The completeness of scheduled_at (a date, a time and an
  # offset) is enforced by validate_scheduled_at/2.
  defp reject_missing_when_ready(changeset) do
    if get_field(changeset, :missing) in [nil, []],
      do: changeset,
      else: add_error(changeset, :missing, "must be empty for a ready interpretation")
  end

  defp validate_missing_parts(changeset) do
    validate_change(changeset, :missing, fn :missing, parts ->
      if Enum.all?(parts, &(&1 in @missing_parts)),
        do: [],
        else: [missing: "contains an unsupported part"]
    end)
  end

  # A clarification for a time reminder with no scheduled_at must name what is missing. It must not
  # name anything when the time is already complete, and location clarifications name nothing.
  defp validate_missing_consistency(changeset) do
    missing = get_field(changeset, :missing) || []
    scheduled = get_field(changeset, :scheduled_at)
    trigger = get_field(changeset, :trigger_type)

    if message = missing_error(scheduled, trigger, missing),
      do: add_error(changeset, :missing, message),
      else: changeset
  end

  defp missing_error(scheduled, _trigger, [_ | _]) when scheduled != nil,
    do: "must be empty when scheduled_at is set"

  defp missing_error(nil, "time", []), do: "must name the missing date or time"
  defp missing_error(_scheduled, "location", [_ | _]), do: "must be empty for a location reminder"
  defp missing_error(_scheduled, _trigger, _missing), do: nil

  # Ready time reminders need scheduled_at and no places. Ready location reminders need places
  # and no scheduled_at. In a clarification, any of the trigger fields may be absent, but a
  # time, if present, must be valid and must not be combined with places.
  defp validate_trigger(changeset, now, required?: required?) do
    case get_field(changeset, :trigger_type) do
      "time" ->
        changeset
        |> then(&if(required?, do: validate_required(&1, [:scheduled_at]), else: &1))
        |> validate_scheduled_at(now)
        |> clear(:radius_m)
        |> reject_non_empty(:place_categories)

      "location" ->
        changeset
        |> reject_present(:scheduled_at)
        |> validate_place_categories(required?: required?)
        |> then(&if(required?, do: validate_radius(&1), else: clear(&1, :radius_m)))

      _none ->
        changeset
        |> then(&if(required?, do: add_error(&1, :trigger_type, "can't be blank"), else: &1))
        |> reject_present(:scheduled_at)
        |> reject_non_empty(:place_categories)
        |> clear(:radius_m)
    end
  end

  defp validate_text_field(changeset, field, max) do
    changeset
    |> validate_length(field, max: max, count: :graphemes)
    |> validate_change(field, fn ^field, value ->
      if Input.control_free?(value),
        do: [],
        else: [{field, "contains characters that are not allowed"}]
    end)
  end

  defp validate_scheduled_at(changeset, now) do
    validate_change(changeset, :scheduled_at, fn :scheduled_at, value ->
      scheduled_at_errors(value, now)
    end)
  end

  defp scheduled_at_errors(value, now) do
    with true <- Reminder.explicit_offset?(value) || :no_offset,
         {:ok, at, _offset} <- DateTime.from_iso8601(value),
         :gt <- DateTime.compare(at, now) do
      []
    else
      :no_offset -> [scheduled_at: "must include an explicit UTC offset"]
      {:error, _reason} -> [scheduled_at: "is invalid"]
      _not_future -> [scheduled_at: "must be in the future"]
    end
  end

  defp validate_place_categories(changeset, required?: required?) do
    categories = get_field(changeset, :place_categories) || []

    cond do
      required? and categories == [] ->
        add_error(changeset, :place_categories, "can't be blank")

      Enum.all?(categories, &(&1 in Reminder.place_categories())) ->
        changeset

      true ->
        add_error(changeset, :place_categories, "contains an unsupported category")
    end
  end

  defp validate_radius(changeset) do
    %{min_radius_m: min, max_radius_m: max} = Reminder.limits()

    case get_field(changeset, :radius_m) do
      nil ->
        put_change(changeset, :radius_m, Reminder.limits().default_radius_m)

      radius when radius >= min and radius <= max ->
        changeset

      _ ->
        add_error(changeset, :radius_m, "is out of range")
    end
  end

  # A field the contract leaves unused for this shape is cleared, not rejected: an unneeded
  # value from the model is harmless, and the result never carries it.
  defp clear(changeset, field), do: put_change(changeset, field, nil)

  defp reject_present(changeset, field) do
    if is_nil(get_field(changeset, field)),
      do: changeset,
      else: add_error(changeset, field, "must be null for this interpretation")
  end

  defp reject_non_empty(changeset, field) do
    if get_field(changeset, field) in [nil, []],
      do: changeset,
      else: add_error(changeset, field, "must be empty for this interpretation")
  end

  # -- Result ----------------------------------------------------------------------------

  defp to_result(%Ecto.Changeset{valid?: true} = changeset) do
    {:ok,
     %Result{
       status: get_field(changeset, :status),
       task: get_field(changeset, :task),
       trigger_type: get_field(changeset, :trigger_type),
       scheduled_at: parse_scheduled_at(get_field(changeset, :scheduled_at)),
       place_categories: Enum.uniq(get_field(changeset, :place_categories) || []),
       radius_m: get_field(changeset, :radius_m),
       clarification_question: get_field(changeset, :clarification_question),
       missing: Enum.uniq(get_field(changeset, :missing) || [])
     }}
  end

  # The only problem is a time that has already passed: a clarification, not a failure.
  defp to_result(%Ecto.Changeset{errors: errors}) do
    if errors != [] and
         Enum.all?(errors, &match?({:scheduled_at, {"must be in the future", _}}, &1)),
       do: {:error, :past_time},
       else: {:error, :invalid}
  end

  defp parse_scheduled_at(nil), do: nil

  defp parse_scheduled_at(value) do
    {:ok, at, _offset} = DateTime.from_iso8601(value)
    at
  end
end
