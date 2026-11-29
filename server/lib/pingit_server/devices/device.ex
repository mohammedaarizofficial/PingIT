defmodule PingitServer.Devices.Device do
  @moduledoc """
  Persistence schema for `devices` (module-1-authentication.md sections 5.2 and 10).

  The id is supplied by the client (UUIDv4). Untrusted device input enters only
  through `claim_changeset/2`, which casts the device attributes a client may
  supply. Ownership (`user_id`) is set by `PingitServer.Devices`, never from params.
  """
  use Ecto.Schema
  import Ecto.Changeset

  alias PingitServer.Accounts.Input

  @primary_key {:id, :binary_id, autogenerate: false}
  @foreign_key_type :binary_id
  @timestamps_opts [type: :utc_datetime_usec]

  @platforms ~w(ios android)

  schema "devices" do
    belongs_to :user, PingitServer.Accounts.User

    field :platform, :string
    field :app_version, :string
    field :os_version, :string
    field :model, :string
    field :push_token, :string
    field :capabilities, :map, default: %{}
    field :last_seen_at, :utc_datetime_usec
    field :last_planner_run_at, :utc_datetime_usec
    field :planned_region_count, :integer, default: 0
    field :revoked_at, :utc_datetime_usec

    timestamps()
  end

  @type t :: %__MODULE__{}

  @doc """
  Untrusted device input from a login request. Casts only the device attributes a
  client may supply. `user_id` is deliberately not castable here.
  """
  def claim_changeset(device, attrs) do
    device
    |> cast(attrs, [:id, :platform, :app_version, :os_version, :model])
    |> validate_required([:id, :platform, :app_version, :os_version, :model])
    |> validate_change(:id, fn :id, id ->
      if match?({:ok, _}, Ecto.UUID.cast(id)), do: [], else: [id: "is invalid"]
    end)
    |> validate_inclusion(:platform, @platforms)
    |> validate_metadata()
    |> check_constraint(:platform, name: :devices_platform_check)
  end

  @doc """
  Untrusted metadata from a re-login on a device the same user already owns.
  Casts only `app_version`, `os_version` and `model`. Ownership, platform and
  revocation are never changed here.
  """
  def refresh_changeset(device, attrs) do
    device
    |> cast(attrs, [:app_version, :os_version, :model])
    |> validate_required([:app_version, :os_version, :model])
    |> validate_metadata()
  end

  defp validate_metadata(changeset) do
    Enum.reduce([:app_version, :os_version, :model], changeset, fn field, acc ->
      validate_change(acc, field, fn _, value ->
        metadata_errors(field, Input.control_free?(value))
      end)
    end)
  end

  defp metadata_errors(_field, true), do: []
  defp metadata_errors(field, false), do: [{field, "contains characters that are not allowed"}]

  @doc """
  Trusted, server-side writes only. Never call this with request params.
  """
  def server_changeset(device, attrs) do
    device
    |> cast(attrs, [
      :id,
      :user_id,
      :platform,
      :app_version,
      :os_version,
      :model,
      :push_token,
      :capabilities,
      :last_seen_at,
      :last_planner_run_at,
      :planned_region_count,
      :revoked_at
    ])
    |> validate_required([:id, :user_id, :platform, :app_version, :os_version, :model])
    |> check_constraint(:platform, name: :devices_platform_check)
    |> unique_constraint(:push_token, name: :devices_push_token_index)
    |> foreign_key_constraint(:user_id)
  end
end
