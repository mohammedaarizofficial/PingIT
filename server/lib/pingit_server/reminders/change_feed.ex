defmodule PingitServer.Reminders.ChangeFeed do
  @moduledoc """
  Application-level change tracking for reminders (API_SPEC.md section 4 focused contract,
  2026-12-08). No database triggers are used.

  Ordering rule. Every sync-visible reminder write:

    1. starts a transaction and calls `lock!/0` first. This takes one global transaction-scoped
       advisory lock. It is released at commit or rollback;
    2. then takes the reminder row lock and validates ownership and `lock_version`;
    3. then calls `stamp/1` only for an actual change, which allocates `change_seq` with
       `nextval/1` and writes it into the same changeset as the reminder change.

  Because allocation happens while the lock is held, only one allocating transaction can be in
  flight at a time. A later number therefore cannot commit before an earlier one, so any
  committed snapshot is a prefix of the allocated sequence. Gaps (from rolled-back writes) are
  possible and harmless. Readers take no lock.

  The sequence is `change_seq`, created with `CACHE 1` by the migration.
  """

  import Ecto.Changeset, only: [put_change: 3]

  alias PingitServer.Repo

  # Fixed key for pg_advisory_xact_lock(bigint). Every mutation path uses this key. Do not change
  # it: the migration backfill uses the same value.
  @lock_key 7_203_451_902_611

  @doc "Takes the global change-feed lock for the current transaction. Must be the first call."
  @spec lock!() :: :ok
  def lock! do
    Repo.query!("SELECT pg_advisory_xact_lock($1::bigint)", [@lock_key])
    :ok
  end

  @doc "Allocates the next `change_seq` value. Only call while holding `lock!/0`."
  @spec next_seq!() :: pos_integer()
  def next_seq! do
    %{rows: [[seq]]} = Repo.query!("SELECT nextval('change_seq')")
    seq
  end

  @doc """
  Adds a freshly allocated `change_seq` to a changeset that represents an actual change. Callers
  must only invoke this after the changeset is valid and has real changes.
  """
  @spec stamp(Ecto.Changeset.t()) :: Ecto.Changeset.t()
  def stamp(%Ecto.Changeset{} = changeset), do: put_change(changeset, :change_seq, next_seq!())

  @doc """
  The sequence head: the highest value that has been allocated, or 0 when nothing has been
  allocated yet. A cursor above this value cannot have been issued by the server.
  """
  @spec head() :: non_neg_integer()
  def head do
    %{rows: [[last_value, is_called]]} =
      Repo.query!("SELECT last_value, is_called FROM change_seq")

    # When is_called is false, last_value is the NEXT value to be returned, so the highest
    # allocated value is one less. This happens for a never-used sequence (last_value 1 gives head 0)
    # and after the migration backfill positions the sequence with setval(max + 1, false).
    if is_called, do: last_value, else: last_value - 1
  end
end
