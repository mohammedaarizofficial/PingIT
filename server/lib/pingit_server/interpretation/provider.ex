defmodule PingitServer.Interpretation.Provider do
  @moduledoc """
  Behaviour for an AI interpretation provider (Gemini today; Ollama or another later).

  A provider sends one request and returns the decoded JSON object the model produced. It does
  not validate the object: `PingitServer.Interpretation.Contract` does that for every provider.
  Errors are atoms only, so no request text, key or response body reaches logs or callers.
  """

  @type request :: %{system: String.t(), user: String.t(), schema: map()}

  @type error ::
          :timeout
          | :unauthorized
          | :rate_limited
          | :unavailable
          | :invalid_request
          | :malformed
          | :not_configured

  @callback interpret(request()) :: {:ok, map()} | {:error, error()}
end
