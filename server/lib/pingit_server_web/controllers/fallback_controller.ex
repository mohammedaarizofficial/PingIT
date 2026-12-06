defmodule PingitServerWeb.FallbackController do
  @moduledoc """
  Maps context results to the generic JSON error envelope.

  Changeset errors are rendered as field messages only: never submitted values and
  never changeset or struct internals. Reset-token errors are one generic message, so an
  invalid, expired, reused or revoked token cannot be told apart (M1-F S4).
  """
  use PingitServerWeb, :controller

  alias PingitServerWeb.ErrorJSON

  def call(conn, {:error, reason}) when reason in [:unauthorized, :invalid_credentials] do
    send_error(conn, 401, %{})
  end

  def call(conn, {:error, :device_unavailable}), do: send_error(conn, 422, %{})

  # AI interpretation: every provider-side failure (timeout, auth, rate limit, malformed or
  # invalid output) is one generic, retryable service condition. No fallback reminder is created.
  def call(conn, {:error, :interpretation_unavailable}), do: send_error(conn, 503, %{})

  # Device management (M1-F S7): foreign, missing, revoked and malformed ids share one body.
  def call(conn, {:error, :not_found}), do: send_error(conn, 404, %{})

  # Reminders: a stale lock_version, or an action the reminder's state does not allow (409).
  def call(conn, {:error, reason}) when reason in [:stale, :conflict] do
    send_error(conn, 409, %{})
  end

  # Password reset: one generic message for every unusable token (M1-F S4, approved D6).
  def call(conn, {:error, :invalid_token}) do
    send_error(conn, 422, %{token: ["is invalid or has expired"]})
  end

  # Password reset: the password policy failed. Only field messages are rendered.
  def call(conn, {:error, :invalid_password, %Ecto.Changeset{} = changeset}) do
    send_error(conn, 422, changeset_details(changeset))
  end

  def call(conn, {:error, %Ecto.Changeset{} = changeset}) do
    send_error(conn, 422, changeset_details(changeset))
  end

  # Global service conditions: no mail provider configured, or the enqueue failed. They do not
  # depend on any account and carry no detail.
  def call(conn, {:error, reason}) when reason in [:mailer_unavailable, :enqueue_failed] do
    send_error(conn, 503, %{})
  end

  defp send_error(conn, status, details) do
    conn
    |> put_status(status)
    |> json(ErrorJSON.render("#{status}.json", %{details: details}))
  end

  defp changeset_details(changeset) do
    Ecto.Changeset.traverse_errors(changeset, fn {message, opts} ->
      Enum.reduce(opts, message, fn
        {key, value}, acc when is_integer(value) or is_binary(value) ->
          String.replace(acc, "%{#{key}}", to_string(value))

        _other, acc ->
          acc
      end)
    end)
  end
end
