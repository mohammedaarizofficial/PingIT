defmodule PingitServer.ObanRetentionTest do
  # Verifies the approved seven-day retention semantics (M1-F S1):
  #   completed  -> deleted when scheduled_at is older than max_age
  #   cancelled  -> deleted when cancelled_at is older than max_age
  #   discarded  -> deleted when discarded_at is older than max_age
  #   every other state is never deleted by age.
  #
  # The test calls Oban.Engine.prune_jobs/3, the function Oban.Pruner calls on each pass
  # (deps/oban/lib/oban/pruner.ex, check_leadership_and_delete_jobs/1). Oban.Pruner itself
  # is not started: in manual testing mode the Peer is never leader, so the timer would
  # delete nothing. This couples the test to one @doc false function, which is acceptable
  # only because oban is pinned to ~> 2.24 in mix.exs. Any Oban upgrade must re-run this file.
  use PingitServer.DataCase, async: false

  alias Oban.Job
  alias PingitServer.Repo

  @max_age 7 * 24 * 60 * 60

  defp now, do: DateTime.utc_now() |> DateTime.truncate(:microsecond)
  defp ago(days), do: DateTime.add(now(), -days * 86_400, :second)

  defp insert_job(state, attrs) do
    base = [
      state: state,
      worker: "PingitServer.ObanRetentionTest.Probe",
      queue: "default",
      args: %{},
      scheduled_at: now()
    ]

    Repo.insert!(struct(Job, Keyword.merge(base, attrs)))
  end

  defp prune_ids! do
    {:ok, pruned} =
      Oban.Engine.prune_jobs(Oban.config(Oban), Job, limit: 10_000, max_age: @max_age)

    MapSet.new(pruned, & &1.id)
  end

  test "the seven-day max_age is 604800 seconds" do
    assert @max_age == 604_800
  end

  test "only the approved states and timestamps decide deletion" do
    cases = [
      {"completed: scheduled 8 days ago, completed now", "completed",
       [scheduled_at: ago(8), completed_at: now()], :deleted},
      {"completed: scheduled now, completed 8 days ago (completed_at is ignored)", "completed",
       [scheduled_at: now(), completed_at: ago(8)], :kept},
      {"completed: scheduled 1 day ago", "completed", [scheduled_at: ago(1), completed_at: now()],
       :kept},
      {"cancelled: cancelled_at 8 days ago, scheduled now", "cancelled",
       [scheduled_at: now(), cancelled_at: ago(8)], :deleted},
      {"cancelled: cancelled_at now, scheduled 8 days ago (scheduled_at is ignored)", "cancelled",
       [scheduled_at: ago(8), cancelled_at: now()], :kept},
      {"discarded: discarded_at 8 days ago, scheduled now", "discarded",
       [scheduled_at: now(), discarded_at: ago(8)], :deleted},
      {"discarded: discarded_at now, scheduled 8 days ago (scheduled_at is ignored)", "discarded",
       [scheduled_at: ago(8), discarded_at: now()], :kept},
      {"suspended: scheduled 30 days ago", "suspended", [scheduled_at: ago(30)], :kept},
      {"scheduled: scheduled 30 days ago", "scheduled", [scheduled_at: ago(30)], :kept},
      {"available: scheduled 30 days ago", "available", [scheduled_at: ago(30)], :kept},
      {"executing: attempted 30 days ago", "executing",
       [scheduled_at: ago(30), attempted_at: ago(30)], :kept},
      {"retryable: attempted 30 days ago", "retryable",
       [scheduled_at: ago(30), attempted_at: ago(30)], :kept}
    ]

    inserted =
      for {label, state, attrs, expected} <- cases do
        {label, insert_job(state, attrs).id, expected}
      end

    pruned = prune_ids!()

    for {label, id, expected} <- inserted do
      assert MapSet.member?(pruned, id) == (expected == :deleted), label
    end
  end
end
