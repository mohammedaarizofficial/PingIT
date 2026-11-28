defmodule PingitServerWeb.ApiSpec.Export do
  @moduledoc """
  Deterministic JSON rendering of `PingitServerWeb.ApiSpec` and the location of the
  committed export (`shared/openapi/openapi.json` at the repository root).

  Output: object keys sorted recursively, pretty-printed, trailing newline. Array order
  is the order defined in the spec module.
  """

  @stale_message "shared/openapi/openapi.json is out of date. Regenerate it with: mix openapi.export"

  @doc "Path of the committed export. Resolved from the `server/` project directory."
  def path, do: Path.expand("../shared/openapi/openapi.json", File.cwd!())

  def stale_message, do: @stale_message

  @doc "The spec as a deterministic JSON string with a trailing newline."
  def render(spec \\ PingitServerWeb.ApiSpec.spec()) do
    spec
    |> Jason.encode!()
    |> Jason.decode!(objects: :ordered_objects)
    |> sort()
    |> Jason.encode!(pretty: true)
    |> Kernel.<>("\n")
  end

  @doc """
  Compares `generated` with the committed file content (`File.read/1` result). Line
  endings in the committed file are normalised first, so a CRLF checkout does not cause
  a false drift report.
  """
  def check(generated \\ render(), committed \\ File.read(path())) do
    case committed do
      {:ok, content} ->
        if String.replace(content, "\r\n", "\n") == generated,
          do: :ok,
          else: {:error, @stale_message}

      {:error, _} ->
        {:error, @stale_message}
    end
  end

  defp sort(%Jason.OrderedObject{values: values}) do
    %Jason.OrderedObject{
      values: values |> Enum.map(fn {k, v} -> {k, sort(v)} end) |> Enum.sort_by(&elem(&1, 0))
    }
  end

  defp sort(list) when is_list(list), do: Enum.map(list, &sort/1)
  defp sort(other), do: other
end
