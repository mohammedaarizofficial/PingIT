defmodule PingitServer.Accounts.UserToken do
  @moduledoc """
  Persistence schema for `user_tokens` (module-1-authentication.md sections 7 and 10).

  Stores only `SHA-256(token)` in `token_hash`. Raw tokens are never stored or
  logged. Generation, verification and revocation belong to the Accounts
  context (task C).
  """
  use Ecto.Schema
  import Ecto.Changeset

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id
  @timestamps_opts [type: :utc_datetime_usec]

  @contexts ~w(session reset_password confirm)

  schema "user_tokens" do
    belongs_to :user, PingitServer.Accounts.User
    belongs_to :device, PingitServer.Devices.Device
    belongs_to :ownership, PingitServer.Devices.DeviceOwnership

    field :context, :string
    field :token_hash, :binary, redact: true
    field :sent_to, :string
    field :expires_at, :utc_datetime_usec
    field :last_used_at, :utc_datetime_usec
    field :revoked_at, :utc_datetime_usec

    timestamps(updated_at: false)
  end

  @type t :: %__MODULE__{}

  @doc """
  Trusted, server-side writes only. Tokens are issued by `PingitServer.Accounts`,
  never from request params.
  """
  def server_changeset(token, attrs) do
    token
    |> cast(attrs, [
      :user_id,
      :device_id,
      :ownership_id,
      :context,
      :token_hash,
      :sent_to,
      :expires_at,
      :last_used_at,
      :revoked_at
    ])
    |> validate_required([:user_id, :context, :token_hash, :expires_at])
    |> validate_inclusion(:context, @contexts)
    |> check_constraint(:context, name: :user_tokens_context_check)
    |> check_constraint(:token_hash, name: :user_tokens_token_hash_length_check)
    |> unique_constraint(:token_hash, name: :user_tokens_token_hash_index)
    |> foreign_key_constraint(:user_id)
    |> foreign_key_constraint(:ownership_id, name: :user_tokens_ownership_fkey)
    |> check_constraint(:ownership_id, name: :user_tokens_session_ownership_check)
  end
end
