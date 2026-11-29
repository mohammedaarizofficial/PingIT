defmodule PingitServer.TestDatabase do
  @moduledoc """
  Exact allowlist of databases the concurrency tests may modify (TRUNCATE, DDL).

  The decision is a pure function so it can be tested without a database.
  """

  @fixed ["pingit_test", "pingit_concurrency_test"]
  @test_name ~r/\A[a-z0-9_]+_test\z/
  @partition ~r/\A[0-9]*\z/

  @doc """
  True when `database` is an allowed test database.

  `configured` is the value of `POSTGRES_TEST_DB` (or nil) and `partition` the value of
  `MIX_TEST_PARTITION`; config builds the database as `configured <> partition`.
  Allowed names are `pingit_test` and `pingit_concurrency_test`, plus `configured` only
  when it matches `^[a-z0-9_]+_test$`, each followed by the partition suffix. Matching is
  exact, never by substring.
  """
  @spec allowed_test_database?(term(), term(), term()) :: boolean()
  def allowed_test_database?(database, configured, partition \\ "")

  def allowed_test_database?(database, configured, partition)
      when is_binary(database) and database != "" do
    if valid_partition?(partition) do
      suffix = partition || ""
      bases = if test_name?(configured), do: [configured | @fixed], else: @fixed
      database in Enum.map(bases, &(&1 <> suffix))
    else
      false
    end
  end

  def allowed_test_database?(_database, _configured, _partition), do: false

  @doc "Raises, naming only the database, unless it is allowed. Nothing else is printed."
  @spec assert_allowed!(term()) :: :ok
  def assert_allowed!(database) do
    if allowed_test_database?(
         database,
         System.get_env("POSTGRES_TEST_DB"),
         System.get_env("MIX_TEST_PARTITION", "")
       ) do
      :ok
    else
      raise "refusing to run concurrency tests against database #{inspect(database)}"
    end
  end

  defp test_name?(name), do: is_binary(name) and Regex.match?(@test_name, name)

  defp valid_partition?(nil), do: true

  defp valid_partition?(partition),
    do: is_binary(partition) and Regex.match?(@partition, partition)
end
