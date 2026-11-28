defmodule PingitServerWeb.FallbackController do
  @moduledoc """
  Maps context results to the generic JSON error envelope.

  Changeset errors are rendered as field messages only: never submitted values and
  never changeset or struct internals.
  """
  use PingitServerWeb, :controller

  alias PingitServerWeb.ErrorJSON

  def call(conn, {:error, reason}) when reason in [:unauthorized, :invalid_credentials] do
    send_error(conn, 401, %{})
  end

  def call(conn, {:error, :device_unavailable}), do: send_error(conn, 422, %{})

  def call(conn, {:error, %Ecto.Changeset{} = changeset}) do
    send_error(conn, 422, changeset_details(changeset))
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
