defmodule PingitServer.Repo.Migrations.AddDeviceOwnershipIndexesConcurrently do
  use Ecto.Migration

  # M1-F S6 (migration A of 3): supporting indexes for the composite device-ownership keys.
  #
  # Concurrent index builds cannot run inside a transaction, so this migration disables the
  # DDL transaction. Migration coordination stays enabled: the Repo sets
  # migration_lock: :pg_advisory_lock (config/config.exs), so only one migrator runs at a time
  # through a PostgreSQL session advisory lock. Do not add @disable_migration_lock true here.
  #
  # Both indexes are plain unique/non-unique indexes, not constraints, so they can be dropped
  # concurrently. `devices_user_id_id_index` is the parent key that the composite foreign keys in
  # migration B reference. `users_reminder_device_id_index` lets the ON DELETE SET NULL action find
  # users that point at a deleted device without scanning the users table.
  #
  # A failed CREATE INDEX CONCURRENTLY leaves an INVALID index behind. It is not rolled back. An
  # invalid unique index still enforces uniqueness, so it must be removed before migration B.
  # Inspect validity (read-only, run only when separately authorised):
  #   SELECT c.relname, i.indisvalid
  #   FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
  #   WHERE c.relname IN ('devices_user_id_id_index', 'users_reminder_device_id_index');
  # Recovery for an invalid index (manual, separately authorised):
  #   DROP INDEX CONCURRENTLY devices_user_id_id_index;   -- then re-run this migration
  #
  # This migration does not drop or recreate an existing index automatically.
  @disable_ddl_transaction true

  def up do
    create unique_index(:devices, [:user_id, :id],
             name: :devices_user_id_id_index,
             concurrently: true
           )

    create index(:users, [:reminder_device_id],
             name: :users_reminder_device_id_index,
             concurrently: true
           )
  end

  def down do
    drop_if_exists index(:users, [:reminder_device_id],
                     name: :users_reminder_device_id_index,
                     concurrently: true
                   )

    drop_if_exists index(:devices, [:user_id, :id],
                     name: :devices_user_id_id_index,
                     concurrently: true
                   )
  end
end
