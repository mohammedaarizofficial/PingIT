defmodule PingitServer.Interpretation.FakeProvider do
  @moduledoc """
  Test double for `PingitServer.Interpretation.Provider`. It makes no network call. A test sets
  the next outcome with `put_response/1` in its own process, so async tests do not interfere.
  Set as the provider in `config/test.exs`.
  """
  @behaviour PingitServer.Interpretation.Provider

  @key :fake_interpretation_response

  @doc "Sets what the next `interpret/1` call in this process returns."
  def put_response(response), do: Process.put(@key, response)

  @impl true
  def interpret(request) do
    send(self(), {:interpretation_request, request})
    Process.get(@key, {:error, :unavailable})
  end
end
