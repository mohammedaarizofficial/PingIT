defmodule PingitServer.Interpretation.Result do
  @moduledoc """
  A validated interpretation. Built only by `PingitServer.Interpretation.Contract`, never from raw
  model output. Nothing here is persisted: the milestone returns interpretations to the caller only.

    * `status: "ready"`: `task`, `trigger_type` and the trigger fields are set. `radius_m` is
      set for location reminders (default 200) and nil for time reminders.
    * `status: "needs_clarification"`: `clarification_question` is set. Other fields are set only
      when they were determined with confidence.
  """

  @enforce_keys [:status]
  defstruct [
    :status,
    :task,
    :trigger_type,
    :scheduled_at,
    :radius_m,
    :clarification_question,
    place_categories: [],
    missing: []
  ]

  @type t :: %__MODULE__{
          status: String.t(),
          task: String.t() | nil,
          trigger_type: String.t() | nil,
          scheduled_at: DateTime.t() | nil,
          place_categories: [String.t()],
          radius_m: pos_integer() | nil,
          clarification_question: String.t() | nil,
          missing: [String.t()]
        }
end
