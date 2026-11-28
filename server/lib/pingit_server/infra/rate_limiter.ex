defmodule PingitServer.Infra.RateLimiter do
  @moduledoc """
  In-memory token-bucket rate limiter (module-1-authentication.md section 16.1).

  ## Algorithm

  Each bucket holds up to `capacity` tokens and refills continuously at
  `capacity / period` tokens per millisecond (not a fixed window). Arithmetic is
  exact integer arithmetic: one token is `period_ms` units, so refill adds
  `elapsed_ms * capacity` units, capped at `capacity * period_ms`. A new bucket
  starts full.

  `check_and_consume/2` takes a list of `{key, capacity, period_ms}` specs and runs
  them in ONE serialized GenServer call. If every bucket has a token, one token is
  consumed from each. If any bucket is exhausted, NOTHING is consumed from any bucket.
  The rejection carries the retry-after value: the maximum wait over all exhausted
  buckets, in whole seconds, minimum 1. It never says which bucket rejected.

  ## State and memory

  The ETS table is `:protected` and unnamed. Only this process writes, and all
  limiter reads and writes go through the process. State is per node and is lost on
  restart (a restart resets every bucket).

  A periodic sweep (`sweep_interval_ms`) deletes only buckets that have fully
  refilled. A full bucket is equivalent to a missing one, so an active (partially
  drained) bucket is never removed. The table size is therefore bounded by the number
  of distinct keys touched within one refill time plus one sweep interval. There is no
  hard key cap: a flood of distinct keys grows the table until they refill and are
  swept, and the growth rate is bounded by the request rate. Keys are opaque terms;
  callers must not pass raw personal data.

  ## Limitations

  Client IP is `conn.remote_ip` only (see `PingitServerWeb.Plugs.RateLimit`). Behind
  NAT many users share a bucket. Behind a reverse proxy every request appears to come
  from the proxy, so IP buckets would be shared by all clients until trusted-proxy
  handling is designed. Limits are per node. A single GenServer serializes all checks,
  which is ample for auth endpoints but is not a general high-throughput limiter.

  ## Options

    * `:name` - registered name (default `PingitServer.Infra.RateLimiter`).
    * `:clock` - zero-arity function returning monotonic milliseconds (default
      `System.monotonic_time(:millisecond)`). Injected in tests.
    * `:sweep_interval_ms` - sweep period (default from application config, else 60_000).
  """
  use GenServer

  @call_timeout 1_000
  @default_sweep_ms 60_000

  @type spec :: {key :: term(), capacity :: pos_integer(), period_ms :: pos_integer()}

  def start_link(opts \\ []) do
    GenServer.start_link(__MODULE__, opts, name: Keyword.get(opts, :name, __MODULE__))
  end

  @doc """
  Atomically checks and consumes one token from every bucket in `specs`.

  Returns `:ok`, `{:error, :rate_limited, retry_after_seconds}`, or
  `{:error, :unavailable}` when the limiter is not running, times out or fails.
  Callers must fail closed on `:unavailable`.
  """
  @spec check_and_consume(GenServer.server(), [spec()]) ::
          :ok | {:error, :rate_limited, pos_integer()} | {:error, :unavailable}
  def check_and_consume(server \\ __MODULE__, specs) when is_list(specs) do
    GenServer.call(server, {:check_and_consume, specs}, @call_timeout)
  catch
    :exit, _reason -> {:error, :unavailable}
  end

  @doc "Runs a sweep immediately and returns the number of buckets removed."
  def sweep(server \\ __MODULE__), do: GenServer.call(server, :sweep, @call_timeout)

  @doc "Number of buckets currently stored."
  def size(server \\ __MODULE__), do: GenServer.call(server, :size, @call_timeout)

  @doc "Raw table rows `{key, units, last_ms, capacity, period_ms}`. For tests and diagnostics."
  def dump(server \\ __MODULE__), do: GenServer.call(server, :dump, @call_timeout)

  @impl true
  def init(opts) do
    config = Application.get_env(:pingit_server, __MODULE__, [])

    sweep_ms =
      Keyword.get(opts, :sweep_interval_ms) ||
        Keyword.get(config, :sweep_interval_ms, @default_sweep_ms)

    state = %{
      table: :ets.new(:rate_limiter, [:set, :protected]),
      clock: Keyword.get(opts, :clock, fn -> System.monotonic_time(:millisecond) end),
      sweep_ms: sweep_ms
    }

    schedule_sweep(state)
    {:ok, state}
  end

  @impl true
  def handle_call({:check_and_consume, specs}, _from, state) do
    now = state.clock.()

    evaluated =
      Enum.map(specs, fn {key, capacity, period_ms} ->
        {key, capacity, period_ms, refilled_units(state.table, key, capacity, period_ms, now)}
      end)

    # One token costs period_ms units.
    case Enum.filter(evaluated, fn {_, _, period_ms, units} -> units < period_ms end) do
      [] ->
        Enum.each(evaluated, fn {key, capacity, period_ms, units} ->
          :ets.insert(state.table, {key, units - period_ms, now, capacity, period_ms})
        end)

        {:reply, :ok, state}

      exhausted ->
        wait_ms =
          exhausted
          |> Enum.map(fn {_, capacity, period_ms, units} ->
            div(period_ms - units + capacity - 1, capacity)
          end)
          |> Enum.max()

        {:reply, {:error, :rate_limited, max(1, div(wait_ms + 999, 1000))}, state}
    end
  end

  def handle_call(:sweep, _from, state), do: {:reply, do_sweep(state), state}
  def handle_call(:size, _from, state), do: {:reply, :ets.info(state.table, :size), state}
  def handle_call(:dump, _from, state), do: {:reply, :ets.tab2list(state.table), state}

  @impl true
  def handle_info(:sweep, state) do
    do_sweep(state)
    schedule_sweep(state)
    {:noreply, state}
  end

  def handle_info(_other, state), do: {:noreply, state}

  defp refilled_units(table, key, capacity, period_ms, now) do
    full = capacity * period_ms

    case :ets.lookup(table, key) do
      [{^key, units, last, ^capacity, ^period_ms}] ->
        min(full, units + max(0, now - last) * capacity)

      _ ->
        full
    end
  end

  defp do_sweep(state) do
    now = state.clock.()

    Enum.reduce(:ets.tab2list(state.table), 0, fn {key, units, last, cap, per}, removed ->
      if units + max(0, now - last) * cap >= cap * per do
        :ets.delete(state.table, key)
        removed + 1
      else
        removed
      end
    end)
  end

  defp schedule_sweep(%{sweep_ms: ms}), do: Process.send_after(self(), :sweep, ms)
end
