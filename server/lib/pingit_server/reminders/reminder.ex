defmodule PingitServer.Reminders.Reminder do
  @moduledoc """
  Persistence schema for `reminders` (MVP reminder domain).

  A reminder is either time-based (`trigger_type: "time"`, with `scheduled_at`) or
  location-based (`trigger_type: "location"`, with `place_categories` and `radius_m`). A
  location reminder stores only its intent. It never stores the places that match, because
  places are discovered on the device at run time.

  Client-supplied fields are cast by `create_changeset/2` and `update_changeset/2`. The
  owner, `status` transitions made by the context, `lock_version` and the timestamps are never
  cast from request params.
  """
  use Ecto.Schema
  import Ecto.Changeset

  alias PingitServer.Accounts.Input

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id
  @timestamps_opts [type: :utc_datetime_usec]

  @trigger_types ~w(time location)
  @place_categories ~w(grocery_store pharmacy hardware_store bank post_office fuel_station restaurant cafe electronics_store pet_store)
  @default_radius_m 200
  @min_radius_m 50
  @max_radius_m 5000
  @max_task_graphemes 100
  @max_notes_graphemes 500
  @client_fields [:task, :notes, :trigger_type, :scheduled_at, :place_categories, :radius_m]

  schema "reminders" do
    belongs_to :user, PingitServer.Accounts.User

    field :task, :string
    field :notes, :string
    field :trigger_type, :string
    field :scheduled_at, :utc_datetime_usec
    field :place_categories, {:array, :string}, default: []
    field :radius_m, :integer, default: @default_radius_m
    field :status, :string, default: "active"
    field :snooze_until, :utc_datetime_usec
    field :completed_at, :utc_datetime_usec
    field :lock_version, :integer, default: 1
    field :deleted_at, :utc_datetime_usec
    # Sync position, set only by PingitServer.Reminders.ChangeFeed (never cast from requests).
    field :change_seq, :integer

    timestamps()
  end

  @type t :: %__MODULE__{}

  @doc "Supported place categories. Provisional MVP vocabulary."
  def place_categories, do: @place_categories

  def trigger_types, do: @trigger_types

  @doc "Limits, exposed so the API specification and tests share one source."
  def limits do
    %{
      max_task_graphemes: @max_task_graphemes,
      max_notes_graphemes: @max_notes_graphemes,
      default_radius_m: @default_radius_m,
      min_radius_m: @min_radius_m,
      max_radius_m: @max_radius_m
    }
  end

  @doc "Client fields for a new reminder. The owner and status are set by the context."
  def create_changeset(reminder, attrs) do
    reminder
    |> cast(attrs, @client_fields)
    |> require_offset(attrs, :scheduled_at)
    |> validate_common()
    |> validate_future(:scheduled_at)
  end

  @doc """
  Client fields for an edit. `status` may move only to `active` or `cancelled`. Completion
  goes through `PingitServer.Reminders.complete/2`.
  """
  def update_changeset(reminder, attrs) do
    reminder
    |> cast(attrs, @client_fields ++ [:status])
    |> require_offset(attrs, :scheduled_at)
    |> validate_common()
    |> validate_inclusion(:status, ["active", "cancelled"])
    |> validate_future(:scheduled_at)
  end

  @offset_format ~r/\A\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?([Zz]|[+-]\d{2}:\d{2})\z/

  @doc """
  True when an ISO 8601 date-time string carries an explicit UTC offset: `Z`, or `+HH:MM` /
  `-HH:MM`. A value without an offset, including a minute-only value such as
  `2026-12-02T10:00`, is not accepted. Ecto would otherwise read it as UTC.
  """
  def explicit_offset?(value) when is_binary(value), do: Regex.match?(@offset_format, value)
  def explicit_offset?(_value), do: false

  # Ecto casts a string without an offset as UTC. Refuse it before the cast result is used.
  defp require_offset(changeset, attrs, field) do
    case Map.get(attrs, Atom.to_string(field)) do
      nil ->
        changeset

      value ->
        if explicit_offset?(value),
          do: changeset,
          else:
            add_error(
              changeset,
              field,
              "must include an explicit UTC offset, such as Z or +04:00"
            )
    end
  end

  defp validate_common(changeset) do
    changeset
    |> validate_required([:task, :trigger_type])
    |> validate_length(:task, max: @max_task_graphemes, count: :graphemes)
    |> validate_length(:notes, max: @max_notes_graphemes, count: :graphemes)
    |> validate_text(:task)
    |> validate_text(:notes)
    |> validate_inclusion(:trigger_type, @trigger_types)
    |> validate_number(:radius_m,
      greater_than_or_equal_to: @min_radius_m,
      less_than_or_equal_to: @max_radius_m
    )
    |> validate_place_categories()
    |> validate_trigger_fields()
  end

  defp validate_text(changeset, field) do
    validate_change(changeset, field, fn ^field, value ->
      if Input.control_free?(value),
        do: [],
        else: [{field, "contains characters that are not allowed"}]
    end)
  end

  defp validate_place_categories(changeset) do
    validate_change(changeset, :place_categories, fn :place_categories, categories ->
      if Enum.all?(categories, &(&1 in @place_categories)),
        do: [],
        else: [place_categories: "contains an unsupported category"]
    end)
  end

  # Time reminders need a scheduled time and no place criteria. Location reminders need place
  # criteria and no scheduled time. The check constraints in the migration enforce the same rule.
  defp validate_trigger_fields(changeset) do
    case get_field(changeset, :trigger_type) do
      "time" ->
        changeset
        |> validate_required([:scheduled_at])
        |> reject_when(
          :place_categories,
          &(&1 not in [nil, []]),
          "is not allowed for a time reminder"
        )

      "location" ->
        changeset
        |> reject_when(:scheduled_at, &(not is_nil(&1)), "is not allowed for a location reminder")
        |> reject_when(:place_categories, &(&1 in [nil, []]), "can't be blank")

      _ ->
        changeset
    end
  end

  defp reject_when(changeset, field, predicate, message) do
    if predicate.(get_field(changeset, field)),
      do: add_error(changeset, field, message),
      else: changeset
  end

  # Only validated when the value is set or changed; a past time is refused.
  defp validate_future(changeset, field) do
    validate_change(changeset, field, fn ^field, value ->
      if DateTime.compare(value, DateTime.utc_now()) == :gt,
        do: [],
        else: [{field, "must be in the future"}]
    end)
  end
end
