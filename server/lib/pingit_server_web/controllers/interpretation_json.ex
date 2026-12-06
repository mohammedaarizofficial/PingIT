defmodule PingitServerWeb.InterpretationJSON do
  @moduledoc "Public representation of a validated interpretation (`{\"interpretation\": {...}}`)."

  alias PingitServer.Interpretation.Result

  def show(%{interpretation: %Result{} = result}), do: %{interpretation: data(result)}

  def data(%Result{} = result) do
    %{
      status: result.status,
      task: result.task,
      trigger_type: result.trigger_type,
      scheduled_at: result.scheduled_at && DateTime.to_iso8601(result.scheduled_at),
      place_categories: result.place_categories,
      radius_m: result.radius_m,
      clarification_question: result.clarification_question
    }
  end
end
