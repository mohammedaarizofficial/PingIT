defmodule PingitServer.Repo.Migrations.AddObanJobs do
  use Ecto.Migration

  # M1-F S1: Oban's PostgreSQL tables (oban_jobs, oban_peers), pinned to Oban's migration
  # version 14 (Oban 2.24) so the schema does not change when Oban is upgraded without a
  # new migration. Rollback drops the tables and every job row in them.
  def up, do: Oban.Migration.up(version: 14)
  def down, do: Oban.Migration.down(version: 1)
end
