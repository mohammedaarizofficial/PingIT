defmodule PingitServer.Repo.Migrations.EnableCitext do
  use Ecto.Migration

  # Case-insensitive text for user email addresses (module-1-authentication.md section 10, item 1).
  def up do
    execute("CREATE EXTENSION IF NOT EXISTS citext")
  end

  def down do
    execute("DROP EXTENSION IF EXISTS citext")
  end
end
