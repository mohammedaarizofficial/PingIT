defmodule PingitServer.Accounts.User do
  @moduledoc """
  Persistence schema for `users` (module-1-authentication.md section 10).

  Field and constraint mapping only. Password hashing, email format rules and
  registration behaviour belong to the Accounts context (task C).
  """
  use Ecto.Schema
  import Ecto.Changeset

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id
  @timestamps_opts [type: :utc_datetime_usec]

  schema "users" do
    field :email, :string
    field :hashed_password, :string, redact: true
    field :confirmed_at, :utc_datetime_usec
    field :display_name, :string
    field :timezone, :string
    field :locale, :string, default: "en"
    field :settings, :map, default: %{}

    belongs_to :reminder_device, PingitServer.Devices.Device

    timestamps()
  end

  @doc false
  def changeset(user, attrs) do
    user
    |> cast(attrs, [
      :email,
      :hashed_password,
      :confirmed_at,
      :display_name,
      :timezone,
      :locale,
      :settings,
      :reminder_device_id
    ])
    |> validate_required([:email, :hashed_password, :display_name, :timezone])
    |> unique_constraint(:email, name: :users_email_index)
    |> foreign_key_constraint(:reminder_device_id)
  end
end
