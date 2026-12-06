defmodule PingitServerWeb.ErrorJSON do
  @moduledoc """
  JSON error envelope (API_SPEC.md section 1):

      {"error": {"code": "...", "message": "...", "details": {}}}

  Messages are fixed and generic. They never echo request data, account state,
  exception text or stack traces. `details` is empty unless a caller passes field
  messages (see `PingitServerWeb.FallbackController`).

  Invoked by the endpoint for errors raised before or outside controllers (see
  `render_errors` in config/config.exs) and by plugs and controllers directly.
  """

  @messages %{
    "bad_request" => "The request is invalid.",
    "unauthorized" => "Authentication failed.",
    "not_found" => "The requested resource was not found.",
    "validation_failed" => "The request could not be processed.",
    "rate_limited" => "Too many requests. Try again later.",
    "service_unavailable" => "The service is temporarily unavailable.",
    "conflict" =>
      "The resource has changed or cannot be changed in its current state. Refresh and retry.",
    "internal_error" => "An internal error occurred."
  }

  def render(template, assigns) do
    code = code_for(template)
    details = if is_map(assigns), do: Map.get(assigns, :details, %{}), else: %{}

    %{error: %{code: code, message: Map.fetch!(@messages, code), details: details}}
  end

  # Statuses without a dedicated code map to the nearest generic one.
  defp code_for(template) do
    case Integer.parse(template) do
      {401, _} -> "unauthorized"
      {404, _} -> "not_found"
      {409, _} -> "conflict"
      {422, _} -> "validation_failed"
      {429, _} -> "rate_limited"
      {503, _} -> "service_unavailable"
      {status, _} when status in 400..499 -> "bad_request"
      _ -> "internal_error"
    end
  end
end
