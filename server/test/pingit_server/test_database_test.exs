defmodule PingitServer.TestDatabaseTest do
  # Pure tests: no database is touched. Default run (not tagged :concurrency).
  use ExUnit.Case, async: true

  import PingitServer.TestDatabase

  test "the fixed concurrency database is allowed" do
    assert allowed_test_database?("pingit_concurrency_test", nil)
  end

  test "pingit_test is never allowed for concurrency tests, even when configured" do
    refute allowed_test_database?("pingit_test", nil)
    refute allowed_test_database?("pingit_test", "pingit_dev")
    refute allowed_test_database?("pingit_test", "pingit_test")
    refute allowed_test_database?("pingit_test", "pingit_test", "")
  end

  test "a configured name matching the test predicate is allowed only when configured" do
    assert allowed_test_database?("my_test", "my_test")
    refute allowed_test_database?("my_test", nil)
    refute allowed_test_database?("my_test", "other_test")
  end

  test "non-test names are rejected" do
    for name <- ["pingit_dev", "pingit", "pingit_test_prod", "testing", "test_db", "PINGIT_test"] do
      refute allowed_test_database?(name, nil), name
    end
  end

  test "empty and nil database names are rejected" do
    refute allowed_test_database?("", nil)
    refute allowed_test_database?(nil, nil)
    refute allowed_test_database?("", "")
    refute allowed_test_database?(nil, "my_test")
  end

  test "a configured non-test value is rejected even though it is configured" do
    refute allowed_test_database?("pingit_dev", "pingit_dev")
    refute allowed_test_database?("pingit_test_prod", "pingit_test_prod")
    refute allowed_test_database?("", "")
  end

  test "MIX_TEST_PARTITION is appended exactly" do
    assert allowed_test_database?("pingit_concurrency_test2", nil, "2")
    assert allowed_test_database?("my_test3", "my_test", "3")
    refute allowed_test_database?("pingit_test", nil, "2")
    refute allowed_test_database?("pingit_test2", nil, "2")
    refute allowed_test_database?("pingit_concurrency_test2", nil, "")
    refute allowed_test_database?("pingit_dev2", "pingit_dev", "2")
    refute allowed_test_database?("pingit_test_dev", nil, "_dev")
  end

  test "the configured Repo database is allowed under the current environment" do
    assert allowed_test_database?(
             PingitServer.Repo.config()[:database],
             System.get_env("POSTGRES_TEST_DB"),
             System.get_env("MIX_TEST_PARTITION", "")
           )
  end
end
