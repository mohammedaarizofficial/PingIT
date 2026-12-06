defmodule PingitServer.Interpretation.Gemini do
  @moduledoc """
  Gemini provider (Google Gemini API, `generateContent`) behind `PingitServer.Interpretation.Provider`.

  Configuration lives under `config :pingit_server, :gemini`:

    * `:api_key`: from `GEMINI_API_KEY` (server only). Without it the provider returns
      `{:error, :not_configured}` and makes no request.
    * `:model`: the default is set in `config/config.exs` (`gemini-3.5-flash-lite`). Override it
      with `GEMINI_MODEL` at runtime (`config/runtime.exs`). Only `[a-z0-9.-]` is accepted, because
      the model name is placed in the URL.
    * `:base_url`, `:receive_timeout` (ms, default 15_000).
    * `:req_options`: extra `Req` options. Tests use this to route through `Req.Test`.

  Requests carry the key in the `x-goog-api-key` header. Retries are disabled: every failure is
  returned to the caller at once, so one user request costs at most one provider call.

  Error atoms (the caller maps all of them to one safe API response):

    * `:rate_limited`: HTTP 429 (quota or RESOURCE_EXHAUSTED).
    * `:unavailable`: HTTP 5xx (for example 503 UNAVAILABLE), other unexpected statuses, or a
      transport failure other than a timeout.
    * `:timeout`: no response within `:receive_timeout`.
    * `:unauthorized`: HTTP 401 or 403 (invalid or unauthorised key).
    * `:invalid_request`: HTTP 400 (the request body or model name was rejected).
    * `:malformed`: HTTP 200 with a body that is not the expected shape, or whose JSON text is not
      an object, or whose `finishReason` is not `STOP`.
    * `:not_configured`: missing key or an invalid model name. No request is made.

  Diagnostics: a failure logs the atom, the HTTP status and Google's status token (for example
  `PERMISSION_DENIED`), never the key, request headers, request text or response body.
  """
  @behaviour PingitServer.Interpretation.Provider

  require Logger

  @default_base_url "https://generativelanguage.googleapis.com/v1beta"
  @default_timeout 15_000

  @impl true
  def interpret(%{system: system, user: user, schema: schema}) do
    config = Application.get_env(:pingit_server, :gemini, [])

    with {:ok, api_key} <- api_key(config),
         {:ok, model} <- model(config) do
      body = %{
        systemInstruction: %{parts: [%{text: system}]},
        contents: [%{role: "user", parts: [%{text: user}]}],
        generationConfig: %{
          responseMimeType: "application/json",
          responseJsonSchema: schema,
          temperature: 0.2
        }
      }

      url = "#{Keyword.get(config, :base_url, @default_base_url)}/models/#{model}:generateContent"

      options =
        [
          headers: [{"x-goog-api-key", api_key}],
          json: body,
          decode_body: false,
          retry: false,
          receive_timeout: Keyword.get(config, :receive_timeout, @default_timeout)
        ] ++ Keyword.get(config, :req_options, [])

      url |> Req.post(options) |> handle_response()
    end
  end

  defp api_key(config) do
    case Keyword.get(config, :api_key) do
      key when is_binary(key) and key != "" -> {:ok, key}
      _ -> log_and_return(:not_configured, nil, nil)
    end
  end

  defp model(config) do
    model = Keyword.get(config, :model)

    if is_binary(model) and Regex.match?(~r/\A[a-z0-9.\-]+\z/, model),
      do: {:ok, model},
      else: log_and_return(:not_configured, nil, nil)
  end

  defp handle_response({:ok, %Req.Response{status: 200, body: body}}), do: parse(body)

  defp handle_response({:ok, %Req.Response{status: status, body: body}}) do
    error = classify_status(status)
    log_and_return(error, status, google_status(body))
  end

  defp handle_response({:error, %Req.TransportError{reason: :timeout}}),
    do: log_and_return(:timeout, nil, nil)

  defp handle_response({:error, %Req.TransportError{reason: reason}}),
    do: log_and_return(:unavailable, nil, transport_token(reason))

  defp handle_response({:error, _reason}), do: log_and_return(:unavailable, nil, nil)

  defp classify_status(429), do: :rate_limited
  defp classify_status(status) when status in [401, 403], do: :unauthorized
  defp classify_status(400), do: :invalid_request
  defp classify_status(_status), do: :unavailable

  # Logs only the atom, the HTTP status and a fixed Google status token. Never the key, headers,
  # request text or response body.
  defp log_and_return(error, status, token) do
    level = if error in [:unauthorized, :not_configured], do: :error, else: :warning

    Logger.log(
      level,
      "gemini provider failed: error=#{error} http_status=#{status || "none"} google_status=#{token || "none"}"
    )

    {:error, error}
  end

  defp google_status(body) do
    with {:ok, %{"error" => %{"status" => token}}} when is_binary(token) <- decode(body),
         true <- Regex.match?(~r/\A[A-Z_]{1,40}\z/, token) do
      token
    else
      _ -> nil
    end
  end

  defp transport_token(reason) when is_atom(reason), do: Atom.to_string(reason)
  defp transport_token(_reason), do: nil

  defp decode(body) when is_binary(body), do: Jason.decode(body)
  defp decode(body) when is_map(body), do: {:ok, body}
  defp decode(_body), do: :error

  defp parse(body) do
    case decode(body) do
      {:ok, decoded} -> extract(decoded)
      _ -> log_and_return(:malformed, 200, nil)
    end
  end

  # The JSON text is in candidates[0].content.parts[0].text. Any finish reason other than STOP
  # (for example SAFETY or MAX_TOKENS) means the output cannot be trusted.
  defp extract(%{"candidates" => [candidate | _]}) do
    finish = Map.get(candidate, "finishReason")

    with true <- finish in [nil, "STOP"],
         [%{"text" => text} | _] <- get_in(candidate, ["content", "parts"]) || [],
         {:ok, %{} = object} <- Jason.decode(text) do
      {:ok, object}
    else
      _ -> log_and_return(:malformed, 200, finish)
    end
  end

  defp extract(_decoded), do: log_and_return(:malformed, 200, nil)
end
