defmodule PingitServer.Interpretation do
  @moduledoc """
  AI interpretation of a natural-language reminder request (Milestone 1).

  `interpret/2` turns the user's text into a validated `PingitServer.Interpretation.Result`. It
  never creates, updates or persists a reminder. Provider output is never trusted: it passes
  through `PingitServer.Interpretation.Contract` before anything is returned.

  Failures are safe and generic. Provider-side problems (timeout, authentication, rate limit,
  malformed output, invalid output) all map to `{:error, :interpretation_unavailable}`. No fallback
  reminder is ever created. Only the reason atom is logged, never the text or the provider body.
  """

  require Logger

  import Ecto.Changeset

  alias PingitServer.Accounts.{TimeZone, User}
  alias PingitServer.Interpretation.{Contract, Prompt}

  @max_text_graphemes 500
  @allowed_keys ~w(text timezone)
  # Interpretation text may contain line breaks and tabs (clarification requests are
  # "Original: ...\nAnswer: ..."). Every other C0 control character and DEL is still rejected,
  # including NUL. The shared Accounts.Input check is unchanged and still used by other fields.
  @unsafe_text_control ~r/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/

  @doc """
  Interprets `params` (`"text"` and optional `"timezone"`) for `user`. The user's stored timezone is
  used when `"timezone"` is absent.

  Returns `{:ok, result}`, `{:error, changeset}` for invalid input, or
  `{:error, :interpretation_unavailable}`.

  Options: `:now`, a `DateTime` used as the reference instant. Defaults to the real clock. Passed
  only by tests that need a fixed reference time; production callers omit it.
  """
  @spec interpret(User.t(), map(), keyword()) ::
          {:ok, PingitServer.Interpretation.Result.t()}
          | {:error, Ecto.Changeset.t() | :interpretation_unavailable}
  def interpret(%User{} = user, params, opts \\ []) when is_map(params) and is_list(opts) do
    with {:ok, input} <- parse_input(user, params),
         {:ok, now} <- local_now(input.timezone, Keyword.get(opts, :now)),
         request = Prompt.build(input, now),
         {:ok, raw} <- call_provider(request) do
      case Contract.validate(raw, now) do
        {:ok, result} ->
          {:ok, result}

        # A time that has already passed is a clarification, never a reminder and never a failure.
        {:error, :past_time} ->
          {:ok, Contract.past_time_result()}

        {:error, :invalid} ->
          Logger.warning("interpretation output rejected by contract validation")
          {:error, :interpretation_unavailable}
      end
    end
  end

  @doc "Version label of the prompt in use, for logs and later evaluation."
  def prompt_version, do: Prompt.version()

  # -- Input -----------------------------------------------------------------------------

  defp parse_input(user, params) do
    types = %{text: :string, timezone: :string}

    changeset =
      {%{}, types}
      |> cast(params, Map.keys(types))
      |> check_keys(params)
      |> update_change(:text, &(&1 |> String.trim() |> normalize_line_breaks()))
      |> validate_required([:text])
      |> validate_length(:text, max: @max_text_graphemes, count: :graphemes)
      |> validate_change(:text, fn :text, value ->
        if Regex.match?(@unsafe_text_control, value),
          do: [text: "contains characters that are not allowed"],
          else: []
      end)
      |> ensure_timezone(user)

    if changeset.valid? do
      {:ok, %{text: get_field(changeset, :text), timezone: get_field(changeset, :timezone)}}
    else
      {:error, %{changeset | action: :validate}}
    end
  end

  # CRLF and lone CR become LF, so the provider always sees one line-break form. Only line-break
  # characters change; words, spacing and length are untouched. Runs after trimming.
  defp normalize_line_breaks(text) do
    text |> String.replace("\r\n", "\n") |> String.replace("\r", "\n")
  end

  defp check_keys(changeset, params) do
    unknown = params |> Map.keys() |> Enum.map(&to_string/1) |> Kernel.--(@allowed_keys)

    if unknown == [],
      do: changeset,
      else: add_error(changeset, :fields, "contains fields that are not allowed")
  end

  defp ensure_timezone(changeset, user) do
    case get_field(changeset, :timezone) || user.timezone do
      nil ->
        add_error(changeset, :timezone, "can't be blank")

      zone ->
        if TimeZone.valid?(zone) do
          put_change(changeset, :timezone, zone)
        else
          add_error(changeset, :timezone, "is not a valid IANA time zone")
        end
    end
  end

  defp local_now(timezone, nil), do: local_now(timezone, DateTime.utc_now())

  defp local_now(timezone, %DateTime{} = instant) do
    case DateTime.shift_zone(instant, timezone) do
      {:ok, now} -> {:ok, now}
      {:error, _reason} -> {:error, :interpretation_unavailable}
    end
  end

  # -- Provider --------------------------------------------------------------------------

  defp call_provider(request) do
    case provider().interpret(request) do
      {:ok, %{} = raw} ->
        {:ok, raw}

      {:ok, _other} ->
        Logger.warning("interpretation provider returned a non-object")
        {:error, :interpretation_unavailable}

      {:error, reason} ->
        Logger.warning("interpretation provider failed: #{reason}")
        {:error, :interpretation_unavailable}
    end
  end

  defp provider do
    Application.get_env(
      :pingit_server,
      :interpretation_provider,
      PingitServer.Interpretation.Gemini
    )
  end
end
