defmodule PingitServer.Infra.RateLimiterTest do
  # Unit tests with an injected clock. No database is used. Not async: the lifecycle
  # tests kill processes and one test inspects the global Logger.
  use ExUnit.Case, async: false

  import ExUnit.CaptureLog

  alias PingitServer.Infra.RateLimiter

  # 5 tokens per 10 seconds: one token per 2000 ms.
  @cap 5
  @period 10_000

  setup do
    {:ok, clock} = Agent.start_link(fn -> 1_000 end)
    name = :"limiter_#{System.unique_integer([:positive])}"

    {:ok, pid} =
      start_supervised(
        {RateLimiter,
         name: name, clock: fn -> Agent.get(clock, & &1) end, sweep_interval_ms: 3_600_000}
      )

    %{name: name, clock: clock, pid: pid}
  end

  defp advance(clock, ms), do: Agent.update(clock, &(&1 + ms))
  defp spec(key, cap \\ @cap, period \\ @period), do: {key, cap, period}
  defp take(name, specs), do: RateLimiter.check_and_consume(name, specs)

  describe "token bucket" do
    test "starts with full capacity, consumes and exhausts", %{name: name} do
      for _ <- 1..@cap, do: assert(:ok = take(name, [spec(:a)]))
      assert {:error, :rate_limited, _} = take(name, [spec(:a)])
    end

    test "buckets are independent", %{name: name} do
      for _ <- 1..@cap, do: :ok = take(name, [spec(:a)])
      assert :ok = take(name, [spec(:b)])
    end

    test "refills continuously and partially", %{name: name, clock: clock} do
      for _ <- 1..@cap, do: :ok = take(name, [spec(:a)])

      advance(clock, 1_999)
      assert {:error, :rate_limited, 1} = take(name, [spec(:a)])

      # Window boundary: exactly one token at 2000 ms.
      advance(clock, 1)
      assert :ok = take(name, [spec(:a)])
      assert {:error, :rate_limited, 2} = take(name, [spec(:a)])

      # Two and a half tokens worth of time yields exactly two tokens.
      advance(clock, 5_000)
      assert :ok = take(name, [spec(:a)])
      assert :ok = take(name, [spec(:a)])
      assert {:error, :rate_limited, _} = take(name, [spec(:a)])
    end

    test "refill never exceeds capacity", %{name: name, clock: clock} do
      :ok = take(name, [spec(:a)])
      advance(clock, 10 * @period)
      for _ <- 1..@cap, do: assert(:ok = take(name, [spec(:a)]))
      assert {:error, :rate_limited, _} = take(name, [spec(:a)])
    end

    test "retry-after is whole seconds, rounded up, at least 1", %{name: name, clock: clock} do
      for _ <- 1..@cap, do: :ok = take(name, [spec(:a)])
      assert {:error, :rate_limited, 2} = take(name, [spec(:a)])

      advance(clock, 1_500)
      # 500 ms remain -> 1 second, never 0.
      assert {:error, :rate_limited, 1} = take(name, [spec(:a)])
    end

    test "retry-after for a long period", %{name: name} do
      # 1 token per hour.
      assert :ok = take(name, [spec(:slow, 1, 3_600_000)])
      assert {:error, :rate_limited, 3600} = take(name, [spec(:slow, 1, 3_600_000)])
    end

    test "is deterministic for the same clock sequence", %{name: name, clock: clock} do
      results =
        for _ <- 1..8 do
          advance(clock, 700)
          take(name, [spec(:d)])
        end

      # 5 initial + 4900 ms of refill (2.45 tokens) cover 7 attempts; the 8th is short by 0.55 token.
      assert results == List.duplicate(:ok, 7) ++ [{:error, :rate_limited, 2}]

      results2 =
        for _ <- 1..12 do
          take(name, [spec(:e)])
        end

      assert Enum.count(results2, &(&1 == :ok)) == @cap
    end
  end

  describe "multi-bucket atomicity" do
    test "consumes both buckets when both have tokens", %{name: name} do
      assert :ok = take(name, [spec(:ip), spec(:email, 2, @period)])

      rows =
        Map.new(RateLimiter.dump(name), fn {k, units, _, cap, per} -> {k, {units, cap, per}} end)

      assert rows[:ip] == {(@cap - 1) * @period, @cap, @period}
      assert rows[:email] == {1 * @period, 2, @period}
    end

    test "consumes neither when the first is exhausted", %{name: name} do
      for _ <- 1..@cap, do: :ok = take(name, [spec(:ip)])
      assert {:error, :rate_limited, _} = take(name, [spec(:ip), spec(:email)])
      assert Enum.map(RateLimiter.dump(name), &elem(&1, 0)) == [:ip]
      # email is still full.
      for _ <- 1..@cap, do: assert(:ok = take(name, [spec(:email)]))
    end

    test "consumes neither when the second is exhausted", %{name: name} do
      for _ <- 1..@cap, do: :ok = take(name, [spec(:email)])
      assert {:error, :rate_limited, _} = take(name, [spec(:ip), spec(:email)])
      assert Enum.map(RateLimiter.dump(name), &elem(&1, 0)) == [:email]
      for _ <- 1..@cap, do: assert(:ok = take(name, [spec(:ip)]))
    end

    test "retry-after is the maximum across exhausted buckets", %{name: name} do
      # :fast refills a token in 1 s, :slow in 30 s.
      :ok = take(name, [spec(:fast, 1, 1_000)])
      :ok = take(name, [spec(:slow, 1, 30_000)])

      assert {:error, :rate_limited, 30} =
               take(name, [spec(:fast, 1, 1_000), spec(:slow, 1, 30_000)])

      assert {:error, :rate_limited, 30} =
               take(name, [spec(:slow, 1, 30_000), spec(:fast, 1, 1_000)])
    end

    test "concurrent callers cannot exceed capacity", %{name: name} do
      results =
        1..200
        |> Task.async_stream(fn _ -> take(name, [spec(:race, 7, 3_600_000)]) end,
          max_concurrency: 50
        )
        |> Enum.map(fn {:ok, r} -> r end)

      assert Enum.count(results, &(&1 == :ok)) == 7
      assert Enum.count(results, &match?({:error, :rate_limited, _}, &1)) == 193
    end

    test "concurrent two-bucket callers never over-consume either bucket", %{name: name} do
      results =
        1..100
        |> Task.async_stream(
          fn _ -> take(name, [spec(:cip, 10, 3_600_000), spec(:cem, 4, 3_600_000)]) end,
          max_concurrency: 25
        )
        |> Enum.map(fn {:ok, r} -> r end)

      assert Enum.count(results, &(&1 == :ok)) == 4
      rows = Map.new(RateLimiter.dump(name), fn {k, units, _, _, per} -> {k, div(units, per)} end)
      assert rows == %{cip: 6, cem: 0}
    end
  end

  describe "lifecycle" do
    test "sweep removes only fully refilled buckets", %{name: name, clock: clock} do
      for _ <- 1..@cap, do: :ok = take(name, [spec(:active)])
      :ok = take(name, [spec(:idle)])
      assert RateLimiter.size(name) == 2

      # idle needs 2000 ms to refill; active needs 10000 ms.
      advance(clock, 2_000)
      assert RateLimiter.sweep(name) == 1
      assert [{:active, _, _, _, _}] = RateLimiter.dump(name)

      # Active bucket state is intact: still exhausted apart from one refilled token.
      assert :ok = take(name, [spec(:active)])
      assert {:error, :rate_limited, _} = take(name, [spec(:active)])

      advance(clock, 10_000)
      assert RateLimiter.sweep(name) == 1
      assert RateLimiter.size(name) == 0
    end

    test "many distinct keys do not accumulate after expiry", %{name: name, clock: clock} do
      for i <- 1..500, do: :ok = take(name, [spec({:k, i})])
      assert RateLimiter.size(name) == 500

      advance(clock, 2_000)
      assert RateLimiter.sweep(name) == 500
      assert RateLimiter.size(name) == 0
    end

    test "periodic sweep runs on its interval" do
      {:ok, clock} = Agent.start_link(fn -> 0 end)
      name = :"limiter_periodic_#{System.unique_integer([:positive])}"

      start_supervised!(
        {RateLimiter, name: name, clock: fn -> Agent.get(clock, & &1) end, sweep_interval_ms: 20},
        id: :periodic
      )

      :ok = take(name, [spec(:p)])
      assert RateLimiter.size(name) == 1
      Agent.update(clock, &(&1 + @period))

      assert wait_until(fn -> RateLimiter.size(name) == 0 end)
    end

    test "crash and restart resets state and continues serving", %{name: name, pid: pid} do
      for _ <- 1..@cap, do: :ok = take(name, [spec(:a)])
      assert {:error, :rate_limited, _} = take(name, [spec(:a)])

      ref = Process.monitor(pid)
      Process.exit(pid, :kill)
      assert_receive {:DOWN, ^ref, :process, ^pid, :killed}

      assert wait_until(fn ->
               case Process.whereis(name) do
                 nil -> false
                 new -> new != pid
               end
             end)

      assert RateLimiter.size(name) == 0
      assert :ok = take(name, [spec(:a)])
    end

    test "returns :unavailable when not running" do
      assert {:error, :unavailable} =
               RateLimiter.check_and_consume(:no_such_limiter, [spec(:a)])
    end

    test "returns :unavailable when the call fails inside the server", %{name: name} do
      capture_log(fn ->
        assert {:error, :unavailable} = take(name, [:malformed])
      end)
    end

    test "table is protected" do
      {:ok, pid} = RateLimiter.start_link(name: :protected_check)
      table = :sys.get_state(pid).table
      assert :ets.info(table, :protection) == :protected
      assert_raise ArgumentError, fn -> :ets.insert(table, {:x, 1, 1, 1, 1}) end
      GenServer.stop(pid)
    end
  end

  defp wait_until(fun, attempts \\ 100) do
    cond do
      fun.() ->
        true

      attempts == 0 ->
        false

      true ->
        Process.sleep(20)
        wait_until(fun, attempts - 1)
    end
  end
end
