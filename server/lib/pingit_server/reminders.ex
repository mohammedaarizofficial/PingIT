defmodule PingitServer.Reminders do
  @moduledoc """
  Reminder context for the MVP reminder domain.

  Every operation is scoped to the authenticated user. A foreign, missing or deleted reminder is
  reported as `:not_found` and never reveals whether it exists.

  Each write locks the reminder row (`SELECT ... FOR UPDATE`) inside one transaction and checks
  `lock_version` against the stored value. A stale client gets `:stale` (409). A completed or
  cancelled reminder cannot be edited or snoozed (`:conflict`, 409).

  Deletion is soft: `deleted_at` is set and the row is kept.
  """
  import Ecto.Changeset, only: [add_error: 3, change: 2, change: 1, get_field: 2, put_change: 3]
  import Ecto.Query, only: [from: 2]

  alias PingitServer.Accounts.User
  alias PingitServer.Repo
  alias PingitServer.Reminders.ChangeFeed
  alias PingitServer.Reminders.Reminder

  @create_keys ~w(task notes trigger_type scheduled_at place_categories radius_m)
  @update_keys @create_keys ++ ~w(status lock_version)
  @snooze_keys ~w(snooze_until lock_version)
  @delete_keys ~w(lock_version)
  @statuses ~w(active completed cancelled)

  @doc "Reminders owned by `user`, newest first, excluding deleted ones. `status` is optional."
  @spec list(User.t(), String.t() | nil) :: {:ok, [Reminder.t()]} | {:error, Ecto.Changeset.t()}
  def list(%User{id: user_id}, status \\ nil) do
    cond do
      is_nil(status) ->
        {:ok, Repo.all(base_query(user_id))}

      status in @statuses ->
        {:ok, Repo.all(from r in base_query(user_id), where: r.status == ^status)}

      true ->
        {:error, error_changeset(:status, "is not a supported status")}
    end
  end

  defp base_query(user_id) do
    from r in Reminder,
      where: r.user_id == ^user_id and is_nil(r.deleted_at),
      order_by: [desc: r.inserted_at, desc: r.id]
  end

  @doc "One reminder owned by `user`, or `nil` for a foreign, missing, deleted or malformed id."
  @spec get(User.t(), term()) :: Reminder.t() | nil
  def get(%User{id: user_id}, id) do
    case Ecto.UUID.cast(id) do
      {:ok, reminder_id} ->
        Repo.one(
          from r in Reminder,
            where: r.id == ^reminder_id and r.user_id == ^user_id and is_nil(r.deleted_at)
        )

      :error ->
        nil
    end
  end

  @doc "Creates a reminder for `user`. Unknown or server-controlled fields are refused."
  @spec create(User.t(), map()) :: {:ok, Reminder.t()} | {:error, Ecto.Changeset.t()}
  def create(%User{id: user_id}, params) when is_map(params) do
    with :ok <- check_keys(params, @create_keys) do
      transaction(fn ->
        ChangeFeed.lock!()

        %Reminder{user_id: user_id}
        |> Reminder.create_changeset(params)
        |> apply_create()
      end)
    end
  end

  @doc "Edits a reminder. `lock_version` must match the stored value."
  @spec update(User.t(), term(), map()) ::
          {:ok, Reminder.t()} | {:error, :not_found | :stale | :conflict | Ecto.Changeset.t()}
  def update(%User{id: user_id}, id, params) when is_map(params) do
    with {:ok, reminder_id} <- cast_id(id),
         :ok <- check_keys(params, @update_keys) do
      transaction(fn ->
        ChangeFeed.lock!()

        with {:ok, reminder} <- lock_owned(reminder_id, user_id),
             {:ok, version} <- expected_version(params),
             :ok <- ensure_version(reminder, version),
             :ok <- ensure_editable(reminder) do
          params
          |> Map.drop(["lock_version"])
          |> then(&Reminder.update_changeset(reminder, &1))
          |> apply_change(reminder)
        end
      end)
    end
  end

  @doc "Marks an active reminder completed. Completing an already completed one changes nothing."
  @spec complete(User.t(), term()) :: {:ok, Reminder.t()} | {:error, :not_found | :conflict}
  def complete(%User{id: user_id}, id) do
    with {:ok, reminder_id} <- cast_id(id) do
      transaction(fn ->
        ChangeFeed.lock!()

        with {:ok, reminder} <- lock_owned(reminder_id, user_id) do
          case reminder.status do
            "completed" ->
              {:ok, reminder}

            "active" ->
              reminder
              |> change(status: "completed", completed_at: utc_now())
              |> apply_change(reminder)

            _cancelled ->
              {:error, :conflict}
          end
        end
      end)
    end
  end

  @doc "Snoozes an active reminder until a future time. Requires the current `lock_version`."
  @spec snooze(User.t(), term(), map()) ::
          {:ok, Reminder.t()} | {:error, :not_found | :stale | :conflict | Ecto.Changeset.t()}
  def snooze(%User{id: user_id}, id, params) when is_map(params) do
    with {:ok, reminder_id} <- cast_id(id),
         :ok <- check_keys(params, @snooze_keys) do
      transaction(fn ->
        ChangeFeed.lock!()

        with {:ok, reminder} <- lock_owned(reminder_id, user_id),
             {:ok, version} <- expected_version(params),
             :ok <- ensure_version(reminder, version),
             :ok <- ensure_active(reminder),
             {:ok, until} <- snooze_time(params) do
          reminder
          |> change(snooze_until: until)
          |> apply_change(reminder)
        end
      end)
    end
  end

  @doc "Soft-deletes a reminder. `params` carries the required `lock_version`."
  @spec delete(User.t(), term(), map()) ::
          {:ok, Reminder.t()} | {:error, :not_found | :stale | Ecto.Changeset.t()}
  def delete(%User{id: user_id}, id, params) when is_map(params) do
    with {:ok, reminder_id} <- cast_id(id),
         :ok <- check_keys(params, @delete_keys) do
      transaction(fn ->
        ChangeFeed.lock!()

        with {:ok, reminder} <- lock_owned(reminder_id, user_id),
             {:ok, version} <- expected_version(params),
             :ok <- ensure_version(reminder, version) do
          reminder
          |> change(deleted_at: utc_now())
          |> apply_change(reminder)
        end
      end)
    end
  end

  @max_cursor 9_223_372_036_854_775_807
  @default_limit 100
  @max_limit 500

  @doc """
  One page of the owner's sync feed (API_SPEC.md section 6, Module 2 focused MVP).

  Cursor zero returns the live reminders only. A positive cursor returns the owner's rows with a
  greater `change_seq`, including tombstones. Rows are ordered by `change_seq`. The page is one
  statement, and readers take no lock. Returns the rows (as `Reminder` structs), the cursor of the
  last returned row (or the request cursor if none), and `has_more`. Invalid parameters return a
  changeset error.

  A cursor above the sequence head cannot have been issued by this server (for example after a
  database reset). The page is then empty with cursor 0, `has_more` false and
  `full_resync_required` true, so the client restarts from the initial snapshot. Nothing is
  written in that case.
  """
  @spec sync(User.t(), map()) ::
          {:ok,
           %{
             rows: [Reminder.t()],
             cursor: non_neg_integer(),
             has_more: boolean(),
             full_resync_required: boolean()
           }}
          | {:error, Ecto.Changeset.t()}
  def sync(%User{id: user_id}, params) when is_map(params) do
    with {:ok, cursor, limit} <- sync_params(params) do
      if cursor > ChangeFeed.head() do
        {:ok, %{rows: [], cursor: 0, has_more: false, full_resync_required: true}}
      else
        sync_page(user_id, cursor, limit)
      end
    end
  end

  defp sync_page(user_id, cursor, limit) do
    rows =
      from(r in Reminder,
        where: r.user_id == ^user_id and r.change_seq > ^cursor,
        order_by: [asc: r.change_seq],
        limit: ^(limit + 1)
      )
      |> sync_live_only(cursor)
      |> Repo.all()

    page = Enum.take(rows, limit)
    last_seq = page |> List.last() |> then(&if(&1, do: &1.change_seq, else: cursor))

    {:ok,
     %{
       rows: page,
       cursor: last_seq,
       has_more: length(rows) > limit,
       full_resync_required: false
     }}
  end

  # Cursor zero is the initial snapshot: live reminders only.
  defp sync_live_only(query, 0), do: from(r in query, where: is_nil(r.deleted_at))
  defp sync_live_only(query, _cursor), do: query

  defp sync_params(params) do
    types = %{cursor: :integer, limit: :integer}

    changeset =
      {%{}, types}
      |> Ecto.Changeset.cast(params, Map.keys(types))
      |> Ecto.Changeset.validate_number(:cursor,
        greater_than_or_equal_to: 0,
        less_than_or_equal_to: @max_cursor
      )
      |> Ecto.Changeset.validate_number(:limit,
        greater_than_or_equal_to: 1,
        less_than_or_equal_to: @max_limit
      )

    if changeset.valid? do
      {:ok, get_field(changeset, :cursor) || 0, get_field(changeset, :limit) || @default_limit}
    else
      {:error, %{changeset | action: :validate}}
    end
  end

  # -- Helpers ----------------------------------------------------------------------------

  defp transaction(fun) do
    case Repo.transaction(fn ->
           case fun.() do
             {:ok, value} -> value
             {:error, reason} -> Repo.rollback(reason)
           end
         end) do
      {:ok, value} -> {:ok, value}
      {:error, reason} -> {:error, reason}
    end
  end

  defp cast_id(id) do
    case Ecto.UUID.cast(id) do
      {:ok, reminder_id} -> {:ok, reminder_id}
      :error -> {:error, :not_found}
    end
  end

  defp lock_owned(reminder_id, user_id) do
    query =
      from r in Reminder,
        where: r.id == ^reminder_id and r.user_id == ^user_id and is_nil(r.deleted_at),
        lock: "FOR UPDATE"

    case Repo.one(query) do
      nil -> {:error, :not_found}
      reminder -> {:ok, reminder}
    end
  end

  # Missing key: "can't be blank". Non-integer: invalid. Both are validation errors (422).
  defp expected_version(params) do
    case Map.get(params, "lock_version") do
      nil ->
        {:error, error_changeset(:lock_version, "can't be blank")}

      value when is_integer(value) ->
        {:ok, value}

      value when is_binary(value) ->
        case Integer.parse(value) do
          {int, ""} -> {:ok, int}
          _ -> {:error, error_changeset(:lock_version, "is invalid")}
        end

      _other ->
        {:error, error_changeset(:lock_version, "is invalid")}
    end
  end

  defp ensure_version(%Reminder{lock_version: stored}, version) when stored == version, do: :ok
  defp ensure_version(_reminder, _version), do: {:error, :stale}

  defp ensure_editable(%Reminder{status: "active"}), do: :ok
  defp ensure_editable(%Reminder{status: "cancelled"}), do: :ok
  defp ensure_editable(_reminder), do: {:error, :conflict}

  defp ensure_active(%Reminder{status: "active"}), do: :ok
  defp ensure_active(_reminder), do: {:error, :conflict}

  defp snooze_time(params) do
    changeset =
      {%{}, %{snooze_until: :utc_datetime_usec}}
      |> Ecto.Changeset.cast(params, [:snooze_until])
      |> require_snooze_offset(params)
      |> Ecto.Changeset.validate_required([:snooze_until])
      |> Ecto.Changeset.validate_change(:snooze_until, fn :snooze_until, value ->
        if DateTime.compare(value, utc_now()) == :gt,
          do: [],
          else: [snooze_until: "must be in the future"]
      end)

    if changeset.valid?,
      do: {:ok, get_field(changeset, :snooze_until)},
      else: {:error, %{changeset | action: :validate}}
  end

  # A snooze time without an explicit UTC offset is refused, as for scheduled_at.
  defp require_snooze_offset(changeset, params) do
    case Map.get(params, "snooze_until") do
      nil ->
        changeset

      value ->
        if Reminder.explicit_offset?(value),
          do: changeset,
          else:
            add_error(
              changeset,
              :snooze_until,
              "must include an explicit UTC offset, such as Z or +04:00"
            )
    end
  end

  # Creation: an invalid changeset is refused before any sequence value is allocated.
  defp apply_create(%Ecto.Changeset{valid?: false} = changeset),
    do: {:error, %{changeset | action: :insert}}

  defp apply_create(changeset), do: changeset |> ChangeFeed.stamp() |> Repo.insert()

  # Existing reminders. An invalid changeset is an error. A changeset with no real change is a
  # no-op: nothing is bumped and no sequence value is allocated. Only an actual change receives a
  # new lock_version (once) and a new change_seq (once).
  defp apply_change(%Ecto.Changeset{valid?: false} = changeset, _reminder),
    do: {:error, %{changeset | action: :update}}

  defp apply_change(%Ecto.Changeset{changes: changes}, reminder) when map_size(changes) == 0,
    do: {:ok, reminder}

  defp apply_change(changeset, reminder) do
    changeset
    |> bump_version(reminder)
    |> ChangeFeed.stamp()
    |> Repo.update()
  end

  defp bump_version(changeset, %Reminder{lock_version: version}) do
    put_change(changeset, :lock_version, version + 1)
  end

  # Rejects any key outside the allowed set, without echoing the submitted value.
  defp check_keys(params, allowed) do
    unknown = params |> Map.keys() |> Enum.map(&to_string/1) |> Kernel.--(allowed)

    if unknown == [] do
      :ok
    else
      {:error, error_changeset(:fields, "contains fields that are not allowed")}
    end
  end

  defp error_changeset(field, message) do
    %Reminder{}
    |> change()
    |> add_error(field, message)
  end

  defp utc_now, do: DateTime.utc_now() |> DateTime.truncate(:microsecond)
end
