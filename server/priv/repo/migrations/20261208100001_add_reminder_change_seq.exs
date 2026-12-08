defmodule PingitServer.Repo.Migrations.AddReminderChangeSeq do
  use Ecto.Migration

  # M2.2: sync change tracking for reminders (API_SPEC.md section 4 focused contract, 2026-12-08).
  #
  # Adds the global `change_seq` sequence (CACHE 1), the reminders.change_seq column, a unique
  # index on it and a composite index (user_id, change_seq) for the sync query.
  #
  # Backfill: existing rows receive unique values in creation order. The backfill runs under the
  # same global transaction-level advisory lock that every sync-visible write takes
  # (PingitServer.Reminders.ChangeFeed), so no concurrent writer can interleave. The sequence is
  # then positioned after the highest backfilled value with setval(..., false), so the next
  # nextval/1 returns max + 1 and no value is ever handed out twice.
  #
  # Reversible: down/0 removes the index, the column and the sequence. Timestamp columns are not
  # touched.

  @change_feed_lock_key 7_203_451_902_611

  def up do
    execute("SELECT pg_advisory_xact_lock(#{@change_feed_lock_key}::bigint)")
    execute("CREATE SEQUENCE change_seq CACHE 1")

    alter table(:reminders) do
      add :change_seq, :bigint
    end

    execute("""
    UPDATE reminders r
    SET change_seq = n.rn
    FROM (
      SELECT id, row_number() OVER (ORDER BY inserted_at, id) AS rn
      FROM reminders
    ) n
    WHERE r.id = n.id
    """)

    execute("""
    SELECT setval('change_seq', COALESCE((SELECT max(change_seq) FROM reminders), 0) + 1, false)
    """)

    alter table(:reminders) do
      modify :change_seq, :bigint, null: false
    end

    create unique_index(:reminders, [:change_seq], name: :reminders_change_seq_index)
    create index(:reminders, [:user_id, :change_seq], name: :reminders_user_id_change_seq_index)
  end

  def down do
    drop_if_exists index(:reminders, [:user_id, :change_seq],
                     name: :reminders_user_id_change_seq_index
                   )

    drop_if_exists unique_index(:reminders, [:change_seq], name: :reminders_change_seq_index)

    alter table(:reminders) do
      remove :change_seq
    end

    execute("DROP SEQUENCE IF EXISTS change_seq")
  end
end
