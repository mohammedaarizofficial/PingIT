defmodule PingitServer.Accounts.User do
  @moduledoc """
  Persistence schema for `users` (module-1-authentication.md sections 6, 10 and 11).

  Untrusted input enters only through `registration_changeset/2`, which casts the
  fields a client may supply. Server-owned fields (hashed password, reminder device,
  settings, confirmation time) are written only through `server_changeset/2`, which
  trusted context code calls.
  """
  use Ecto.Schema
  import Ecto.Changeset

  alias PingitServer.Accounts.{Email, Input, Password, TimeZone}

  # Locales accepted at registration. Only "en" is supported for now (owner decision).
  @supported_locales ["en"]

  # Display-name maximum in grapheme clusters (owner decision).
  @max_display_name_graphemes 100

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id
  @timestamps_opts [type: :utc_datetime_usec]

  schema "users" do
    field :email, :string
    field :password, :string, virtual: true, redact: true
    field :hashed_password, :string, redact: true
    field :confirmed_at, :utc_datetime_usec
    field :display_name, :string
    field :timezone, :string
    field :locale, :string, default: "en"
    field :settings, :map, default: %{}

    # The single stored designation is the ownership row (M7b). The reminder device is derived from
    # it: `reminder_device` is read-only and is never written through this schema.
    belongs_to :reminder_ownership, PingitServer.Devices.DeviceOwnership
    has_one :reminder_device, through: [:reminder_ownership, :device]

    timestamps()
  end

  @type t :: %__MODULE__{}

  @doc """
  Untrusted registration input. Casts only `email`, `password`, `display_name`,
  `timezone` and `locale`. Any other key in the params is ignored.
  """
  def registration_changeset(user, attrs) do
    user
    |> cast(attrs, [:email, :password, :display_name, :timezone, :locale])
    |> update_change(:email, &Email.normalize/1)
    |> validate_required([:email, :password, :display_name, :timezone, :locale])
    |> validate_email()
    |> validate_password_length()
    |> validate_display_name()
    |> validate_length(:display_name, max: @max_display_name_graphemes)
    |> validate_timezone()
    |> validate_inclusion(:locale, @supported_locales)
    |> unique_constraint(:email, name: :users_email_index)
  end

  @doc """
  Password-reset input (M1-F S2). Casts only `:password` and applies the registration
  password policy (12 graphemes minimum, 1024 bytes maximum, no NUL). When the password is
  valid, the Argon2id hash is stored as a change. `hashed_password` is never cast from
  attributes.
  """
  def password_reset_changeset(user, attrs) do
    user
    |> cast(attrs, [:password])
    |> validate_required([:password])
    |> validate_password_length()
    |> put_hashed_password()
  end

  defp put_hashed_password(%Ecto.Changeset{valid?: true} = changeset) do
    put_change(changeset, :hashed_password, Password.hash(get_change(changeset, :password)))
  end

  defp put_hashed_password(changeset), do: changeset

  # Profile fields a user may change through PATCH /api/v1/me (M1-F S5).
  @profile_fields [:display_name, :timezone, :locale]

  # Server-owned fields. A request that names one of these is rejected on that field.
  @restricted_profile_fields [
    :settings,
    :email,
    :user_id,
    :hashed_password,
    :confirmed_at,
    :reminder_device_id,
    :reminder_ownership_id
  ]

  @doc """
  Profile update (M1-F S5). Casts only `display_name`, `timezone` and `locale`, with the same
  rules as registration. Empty params leave the user unchanged.

  A key named in the server-owned list is rejected with a `"is not allowed"` error on that
  field. Any other unknown key is rejected under `fields`. Request keys are compared with the
  fixed lists above and are never converted to atoms.
  """
  def profile_changeset(user, attrs) when is_map(attrs) do
    allowed = Enum.map(@profile_fields, &Atom.to_string/1)
    keys = attrs |> Map.keys() |> Enum.map(&to_string/1)

    user
    |> cast(attrs, @profile_fields)
    |> validate_required(@profile_fields)
    |> validate_length(:display_name, max: @max_display_name_graphemes)
    |> validate_display_name()
    |> validate_timezone()
    |> validate_inclusion(:locale, @supported_locales)
    |> reject_restricted_profile_keys(keys -- allowed)
  end

  defp reject_restricted_profile_keys(changeset, unknown_keys) do
    restricted =
      Enum.flat_map(@restricted_profile_fields, fn field ->
        if Atom.to_string(field) in unknown_keys, do: [field], else: []
      end)

    changeset =
      Enum.reduce(restricted, changeset, fn field, acc ->
        add_error(acc, field, "is not allowed")
      end)

    if Enum.any?(
         unknown_keys,
         &(&1 not in Enum.map(@restricted_profile_fields, fn f -> Atom.to_string(f) end))
       ) do
      add_error(changeset, :fields, "contains fields that are not allowed")
    else
      changeset
    end
  end

  @doc """
  Trusted, server-side writes only. Never call this with request params.
  """
  def server_changeset(user, attrs) do
    user
    |> cast(attrs, [
      :email,
      :hashed_password,
      :confirmed_at,
      :display_name,
      :timezone,
      :locale,
      :settings,
      :reminder_ownership_id
    ])
    |> validate_required([:email, :hashed_password, :display_name, :timezone])
    |> unique_constraint(:email, name: :users_email_index)
    |> foreign_key_constraint(:reminder_ownership_id, name: :users_reminder_ownership_fkey)
  end

  defp validate_email(changeset) do
    validate_change(changeset, :email, fn :email, email ->
      if Email.valid?(email), do: [], else: [email: "is invalid"]
    end)
  end

  defp validate_password_length(changeset) do
    validate_change(changeset, :password, fn :password, password ->
      case Password.check_length(password) do
        :ok ->
          []

        {:error, :too_short} ->
          [password: {"should be at least %{count} characters", count: Password.min_graphemes()}]

        {:error, :too_long} ->
          [password: {"should be at most %{count} bytes", count: Password.max_bytes()}]

        {:error, :invalid_characters} ->
          [password: "contains characters that are not allowed"]
      end
    end)
  end

  defp validate_display_name(changeset) do
    validate_change(changeset, :display_name, fn :display_name, name ->
      if Input.control_free?(name),
        do: [],
        else: [display_name: "contains characters that are not allowed"]
    end)
  end

  defp validate_timezone(changeset) do
    validate_change(changeset, :timezone, fn :timezone, zone ->
      if TimeZone.valid?(zone), do: [], else: [timezone: "is not a valid time zone"]
    end)
  end
end
