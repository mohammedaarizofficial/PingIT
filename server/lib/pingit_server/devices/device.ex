defmodule PingitServer.Devices.Device do
  @moduledoc """
  Persistence schema for `devices` (module-1-authentication.md section 10).

  The id is supplied by the client (UUIDv4), so it is not generated here.
  Field and constraint mapping only. Device registration rules belong to the
  Devices context (task C).
  """
  use Ecto.Schema
  import Ecto.Changeset

  @primary_key {:id, :binary_id, autogenerate: false}
  @foreign_key_type :binary_id
  @timestamps_opts [type: :utc_datetime_usec]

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

  @doc false
  def changeset(device, attrs) do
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
