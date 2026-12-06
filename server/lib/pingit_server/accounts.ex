defmodule PingitServer.Accounts do
  @moduledoc """
  Accounts context: registration, authentication and session tokens
  (module-1-authentication.md sections 5.1, 5.2, 5.3, 6, 7, 11 and 12).

  Results are generic. HTTP status codes and response envelopes are added by later
  tasks (C2 and C3). No function here logs or returns a raw token or password, and
  no result reveals whether an email address is registered.

  Ownership and revocation are checked against the database inside these functions.
  A `%Device{}` supplied by a caller is used only as a lookup key.
  """
  import Ecto.Query, only: [from: 2]
  import Ecto.Changeset, only: [get_change: 2, put_change: 3]

  alias PingitServer.Accounts.{Email, Password, Token, User, UserToken}
  alias PingitServer.Devices
  alias PingitServer.Devices.{Device, DeviceOwnership}
  alias PingitServer.Repo

  @session_ttl_seconds 60 * 24 * 60 * 60
  @renewal_interval_seconds 24 * 60 * 60
  # Password-reset tokens expire one hour after creation (module-1-authentication.md section 8).
  # The one-hour TTL is applied in SQL (`db_now() + interval '1 hour'`): the PostgreSQL clock
  # is the single authority for both `expires_at` at creation and expiry at consumption.
  # `now()` is the transaction start time, in UTC to match the `timestamp` column type.
  defmacrop db_now, do: quote(do: fragment("(now() AT TIME ZONE 'UTC')"))

  @doc """
  Registers a user (section 5.1).

  Returns `{:ok, :accepted}` for a new email and for an email that already exists.
  The two results are identical, so the caller cannot tell them apart. The password
  is hashed before the insert on every valid registration, so both paths do the same
  work. A unique-email conflict, including one from a concurrent request, is mapped to
  `{:ok, :accepted}` rather than an error.

  Returns `{:error, changeset}` for invalid input. Invalid input is not
  existence-dependent, so this reveals nothing about existing accounts. Non-map input
  is treated as empty params.
  """
  @spec register_user(term()) :: {:ok, :accepted} | {:error, Ecto.Changeset.t()}
  def register_user(attrs) when is_map(attrs) do
    changeset = User.registration_changeset(%User{}, attrs)

    if changeset.valid? do
      insert_hashed_user(changeset)
    else
      {:error, changeset}
    end
  end

  def register_user(_attrs), do: register_user(%{})

  @doc """
  Checks an email and password (section 5.2).

  Returns `{:ok, user}` only when the email exists and the password verifies. Every
  other case returns the same `{:error, :invalid_credentials}`: unknown or malformed
  email, wrong password, oversized or NUL-containing password, and non-binary input.
  Every case performs the Argon2 work, so timing does not reveal the outcome.
  """
  @spec authenticate(term(), term()) :: {:ok, User.t()} | {:error, :invalid_credentials}
  def authenticate(email, password) when is_binary(email) and is_binary(password) do
    normalized = Email.normalize(email)
    user = if Email.valid?(normalized), do: Repo.get_by(User, email: normalized)
    verified = Password.verify(password, user && user.hashed_password)

    case {user, verified} do
      {%User{} = user, true} -> {:ok, user}
      _ -> {:error, :invalid_credentials}
    end
  end

  def authenticate(_email, _password) do
    _ = Password.verify("", nil)
    {:error, :invalid_credentials}
  end

  @doc """
  Issues a session token for `user` on `device` (sections 7 and 5.2).

  Lock order is fixed: the user row first, then the device row. Inside one transaction
  the user row is locked with `SELECT ... FOR UPDATE`, and the password hash read under
  that lock must equal the hash carried by `user` (the snapshot taken when the credentials
  were verified). If the password changed after authentication, the stale result is refused
  with `{:error, :invalid_credentials}` and no session is created. This closes the race in
  which a login verified the old password, a password reset then completed, and the login
  resumed.

  The device row is then locked with `SELECT ... FOR UPDATE`, and it must be owned by
  `user` and not revoked. Two concurrent logins on the same device serialise on that lock,
  so the older session is always revoked before the new one is inserted. Each device
  therefore holds exactly one live session.

  The raw token is returned once and is never stored or logged. Only its hash is stored.
  `last_used_at` is set at issue, so the first verification does not renew the token.

  Returns `{:error, :device_unavailable}` when the device does not exist, belongs to
  another user, or is revoked. Returns `{:error, :invalid_credentials}` when the password
  hash has changed since authentication.
  """
  @spec issue_session(User.t(), Device.t()) ::
          {:ok, %{token: String.t(), expires_at: DateTime.t()}}
          | {:error, :device_unavailable | :invalid_credentials}
  def issue_session(%User{id: user_id, hashed_password: snapshot}, %Device{id: device_id})
      when is_binary(device_id) and is_binary(snapshot) do
    raw = Token.generate()
    now = utc_now()
    expires_at = DateTime.add(now, @session_ttl_seconds, :second)

    result =
      Repo.transaction(fn ->
        issue_authenticated_session(user_id, snapshot, device_id, raw, now, expires_at)
      end)

    case result do
      {:ok, _} -> {:ok, %{token: Token.encode(raw), expires_at: expires_at}}
      {:error, reason} -> {:error, reason}
    end
  end

  def issue_session(_user, _device), do: {:error, :device_unavailable}

  # Runs inside the transaction: user row lock first, then the stale-authentication check,
  # then the device row lock and session insert.
  defp issue_authenticated_session(user_id, snapshot, device_id, raw, now, expires_at) do
    case lock_user_row(user_id) do
      {^user_id, current} when is_binary(current) ->
        if same_snapshot?(current, snapshot) do
          issue_locked_session(user_id, device_id, raw, now, expires_at)
        else
          Repo.rollback(:invalid_credentials)
        end

      _ ->
        Repo.rollback(:invalid_credentials)
    end
  end

  # Constant-time comparison of the stored hash with the snapshot. `:crypto.hash_equals/2` raises
  # on inputs of different sizes, so a size mismatch is treated as a stale snapshot.
  defp same_snapshot?(current, snapshot)
       when is_binary(current) and is_binary(snapshot) and
              byte_size(current) == byte_size(snapshot),
       do: :crypto.hash_equals(current, snapshot)

  defp same_snapshot?(_current, _snapshot), do: false

  defp issue_locked_session(user_id, device_id, raw, now, expires_at) do
    case Devices.lock_device_for_user(user_id, device_id) do
      nil ->
        Repo.rollback(:device_unavailable)

      %Device{id: locked_id} ->
        ownership =
          Devices.active_ownership_locked(locked_id) || Repo.rollback(:device_unavailable)

        revoke_device_sessions(locked_id, user_id, now)
        insert_session(user_id, locked_id, ownership.id, raw, now, expires_at)
    end
  end

  @doc """
  Claims the device and issues a session in one transaction (device ownership MVP). Used by the
  login endpoint, so a failure leaves neither a new ownership nor a session behind.

  `device_attrs` is validated before the transaction. Inside it, the user row is locked and the
  password snapshot re-checked, then the device is claimed (reusing the caller's active ownership,
  or creating one), older sessions of that ownership are revoked, and a new session is inserted.

  Returns `{:ok, %{token: String.t(), expires_at: DateTime.t()}}`, `{:error, changeset}` for
  invalid device attributes, `{:error, :device_unavailable}` for an active device owned by another
  account, a revoked device, or a platform mismatch, or `{:error, :invalid_credentials}` for a
  stale authentication snapshot.
  """
  @spec login_session(User.t(), map()) ::
          {:ok, %{token: String.t(), expires_at: DateTime.t()}}
          | {:error, Ecto.Changeset.t() | :device_unavailable | :invalid_credentials}
  def login_session(%User{id: user_id, hashed_password: snapshot}, device_attrs)
      when is_binary(snapshot) and is_map(device_attrs) do
    raw = Token.generate()
    now = utc_now()
    expires_at = DateTime.add(now, @session_ttl_seconds, :second)
    changeset = Devices.build_claim_changeset(user_id, device_attrs, now)

    if changeset.valid? do
      Repo.transaction(fn -> login_locked(user_id, snapshot, changeset, raw, now, expires_at) end)
      |> case do
        {:ok, _token} -> {:ok, %{token: Token.encode(raw), expires_at: expires_at}}
        {:error, reason} -> {:error, reason}
      end
    else
      {:error, changeset}
    end
  end

  def login_session(_user, _device_attrs), do: {:error, :device_unavailable}

  # Runs inside the login transaction: user row lock, snapshot check, device claim, session insert.
  defp login_locked(user_id, snapshot, changeset, raw, now, expires_at) do
    with {^user_id, current} when is_binary(current) <- lock_user_row(user_id),
         true <- same_snapshot?(current, snapshot) || Repo.rollback(:invalid_credentials) do
      {device, ownership} = Devices.claim_locked(user_id, changeset, now)
      revoke_device_sessions(device.id, user_id, now)
      insert_session(user_id, device.id, ownership.id, raw, now, expires_at)
    else
      _stale -> Repo.rollback(:invalid_credentials)
    end
  end

  @doc """
  Creates a password-reset token for an existing user (M1-F S2). Trusted caller only: the
  S3 reset-email worker, which passes the user's stored email as `sent_to`.

  Inside one transaction the user row is locked with `SELECT ... FOR UPDATE`. Every earlier
  unused `reset_password` token for the user is revoked, and a new token is inserted that
  expires one hour after creation, measured on the database clock (the same clock that
  `reset_password/2` uses to decide expiry). The partial unique index
  `user_tokens_one_active_reset_index` is the database backstop.

  Only the SHA-256 hash of the raw token is stored. The raw token is returned once, to the
  trusted caller, and is never logged or persisted.

  Returns `{:error, :user_not_found}` when no such user exists.
  """
  @spec create_password_reset_token(Ecto.UUID.t(), String.t()) ::
          {:ok, %{token: String.t(), expires_at: DateTime.t()}} | {:error, :user_not_found}
  def create_password_reset_token(user_id, sent_to)
      when is_binary(user_id) and is_binary(sent_to) do
    raw = Token.generate()

    Repo.transaction(fn ->
      case lock_user_row(user_id) do
        {^user_id, _hash} ->
          now = utc_now()
          expires_at = reset_expires_at()
          revoke_unused_reset_tokens(user_id, now)

          %UserToken{}
          |> UserToken.server_changeset(%{
            user_id: user_id,
            context: "reset_password",
            token_hash: Token.hash(raw),
            sent_to: sent_to,
            expires_at: expires_at
          })
          |> Repo.insert!()

          %{token: Token.encode(raw), expires_at: expires_at}

        nil ->
          Repo.rollback(:user_not_found)
      end
    end)
  end

  def create_password_reset_token(_user_id, _sent_to), do: {:error, :user_not_found}

  @doc """
  Returns the stored email of a user, for the S3 reset-email worker (trusted caller only).
  Returns `{:error, :user_not_found}` when no such user exists.
  """
  @spec fetch_user_email(Ecto.UUID.t()) :: {:ok, String.t()} | {:error, :user_not_found}
  def fetch_user_email(user_id) when is_binary(user_id) do
    case Repo.one(from(u in User, where: u.id == ^user_id, select: u.email)) do
      nil -> {:error, :user_not_found}
      email -> {:ok, email}
    end
  end

  def fetch_user_email(_user_id), do: {:error, :user_not_found}

  @doc """
  Returns the ID of the account registered with `email`, or `nil` when there is none (M1-F S4).
  The email is normalized and validated exactly as in `authenticate/2`. An invalid email, or no
  matching account, returns `nil`. Read-only; the email is never logged or returned.
  """
  @spec find_user_id_by_email(term()) :: Ecto.UUID.t() | nil
  def find_user_id_by_email(email) when is_binary(email) do
    normalized = Email.normalize(email)

    if Email.valid?(normalized) do
      Repo.one(from(u in User, where: u.email == ^normalized, select: u.id))
    end
  end

  def find_user_id_by_email(_email), do: nil

  @doc """
  Revokes exactly the reset token identified by its encoded value (M1-F S3). Only the row
  whose hash matches is changed, so a newer token belonging to another execution is never
  touched. Returns `{:ok, count}`, where `count` is 0 when the token is already consumed,
  revoked or unknown, or `{:error, :invalid_token}` for a malformed value. The raw token is
  never logged or returned.
  """
  @spec revoke_reset_token(term()) :: {:ok, non_neg_integer()} | {:error, :invalid_token}
  def revoke_reset_token(encoded) do
    case Token.decode(encoded) do
      {:ok, raw} ->
        query =
          from(t in UserToken,
            where:
              t.token_hash == ^Token.hash(raw) and t.context == "reset_password" and
                is_nil(t.revoked_at)
          )

        {count, _} = Repo.update_all(query, set: [revoked_at: utc_now()])
        {:ok, count}

      :error ->
        {:error, :invalid_token}
    end
  end

  @doc """
  Resets a password with a reset token (M1-F S2).

  The password policy is validated first. Only then is the token decoded, hashed and looked
  up by hash (never by raw value). Inside one transaction the token's user row is locked,
  the token is consumed by a conditional update (correct user, `reset_password` context,
  unrevoked, and unexpired by the database clock), the Argon2id hash is stored, every session
  token of the user is revoked, and every remaining unused reset token of the user is revoked.
  Any failure rolls back the whole transaction.

  Both arguments are expected to be strings. Any other term, and any malformed or
  wrong-length token string, is rejected at runtime (`:invalid_password` or `:invalid_token`).

  Returns `{:ok, user}` (with `hashed_password` cleared), `{:error, :invalid_password,
  changeset}` when the password fails the policy, or `{:error, :invalid_token}` for every
  unusable token, with no further detail.
  """
  @spec reset_password(String.t(), String.t()) ::
          {:ok, User.t()}
          | {:error, :invalid_password, Ecto.Changeset.t()}
          | {:error, :invalid_token}
  def reset_password(encoded_token, password) do
    changeset = User.password_reset_changeset(%User{}, %{password: password})

    if changeset.valid? do
      case Token.decode(encoded_token) do
        {:ok, raw} ->
          consume_and_reset(Token.hash(raw), get_change(changeset, :hashed_password))

        :error ->
          {:error, :invalid_token}
      end
    else
      {:error, :invalid_password, changeset}
    end
  end

  defp consume_and_reset(token_hash, hashed_password) do
    result =
      Repo.transaction(fn ->
        with {:ok, user_id} <- find_reset_token_owner(token_hash),
             {^user_id, _hash} <- lock_user_row(user_id),
             {:ok, :consumed} <- consume_reset_token(token_hash, user_id) do
          now = utc_now()

          user =
            Repo.get!(User, user_id)
            |> Ecto.Changeset.change(hashed_password: hashed_password)
            |> Repo.update!()

          revoke_all_sessions(user_id, now)
          revoke_unused_reset_tokens(user_id, now)
          %{user | hashed_password: nil}
        else
          _ -> Repo.rollback(:invalid_token)
        end
      end)

    case result do
      {:ok, user} -> {:ok, user}
      {:error, :invalid_token} -> {:error, :invalid_token}
    end
  end

  defp find_reset_token_owner(token_hash) do
    query =
      from(t in UserToken,
        where: t.token_hash == ^token_hash and t.context == "reset_password",
        select: t.user_id
      )

    case Repo.one(query) do
      nil -> {:error, :invalid_token}
      user_id -> {:ok, user_id}
    end
  end

  # Same clock expression as `db_now/0`, evaluated by PostgreSQL: expires_at = db_now + 1 hour.
  defp reset_expires_at do
    %{rows: [[naive]]} = Repo.query!("SELECT (now() AT TIME ZONE 'UTC') + interval '1 hour'")
    DateTime.from_naive!(naive, "Etc/UTC")
  end

  # The conditional update is the single-use guard: it matches only an unrevoked, unexpired
  # token of this user, and exactly one row must change.
  defp consume_reset_token(token_hash, user_id) do
    query =
      from(t in UserToken,
        where:
          t.token_hash == ^token_hash and t.context == "reset_password" and
            t.user_id == ^user_id and is_nil(t.revoked_at) and
            t.expires_at > db_now()
      )

    case Repo.update_all(query, set: [revoked_at: utc_now()]) do
      {1, _} -> {:ok, :consumed}
      {0, _} -> {:error, :invalid_token}
    end
  end

  # Locks the user row. Lock order everywhere: user row, then tokens, then device rows.
  defp lock_user_row(user_id) do
    from(u in User,
      where: u.id == ^user_id,
      select: {u.id, u.hashed_password},
      lock: "FOR UPDATE"
    )
    |> Repo.one()
  end

  defp revoke_unused_reset_tokens(user_id, now) do
    from(t in UserToken,
      where: t.user_id == ^user_id and t.context == "reset_password" and is_nil(t.revoked_at)
    )
    |> Repo.update_all(set: [revoked_at: now])
  end

  defp revoke_all_sessions(user_id, now) do
    from(t in UserToken,
      where: t.user_id == ^user_id and t.context == "session" and is_nil(t.revoked_at)
    )
    |> Repo.update_all(set: [revoked_at: now])
  end

  @doc """
  Verifies a client-supplied session token (sections 5.4 and 7).

  Returns `{:ok, %{user: user, token: token}}` for an active session: not revoked, not
  expired, belonging to an existing user, and bound to a device that is not revoked.
  Anything else returns `{:error, :unauthorized}`, including malformed, wrong-length,
  unknown, expired, revoked, and revoked-device sessions.

  Renewal is throttled to at most once per 24 hours per token. It is a conditional
  update that also requires the token to be unrevoked, so a concurrent revoke wins.
  """
  @spec verify_session(term()) ::
          {:ok, %{user: User.t(), token: UserToken.t()}} | {:error, :unauthorized}
  def verify_session(encoded) when is_binary(encoded) do
    case Token.decode(encoded) do
      {:ok, raw} -> find_active_session(raw)
      :error -> {:error, :unauthorized}
    end
  end

  def verify_session(_), do: {:error, :unauthorized}

  @doc """
  Ends the session that `encoded` presents (section 5.3), idempotently and safely. Only the
  caller's presented token is affected. Other devices stay signed in.

  The token is resolved by its hash, including expired and revoked rows. Only `session` tokens
  count. For a token row that exists:

    * `{:ok, :revoked}`: the session was live, or it was expired or revoked while its ownership
      was still active and no live session references that ownership. The ownership is released
      (reason `logout`), and the sessions of that ownership are revoked.
    * `{:ok, :already_ended}`: the ownership was already released (logout or revocation). Nothing
      else changes, and the presented row is revoked if it is still open. A retry therefore
      succeeds without releasing anything new.
    * `{:error, :unauthorized}`: an unknown, malformed or non-session token. Also an expired or
      revoked token whose ownership is still active while a live session references that
      ownership (a superseded token). In that case nothing changes.

  The release is scoped to the user, device and ownership of the token row. It never uses the
  `X-Device-Id` header, and it never reactivates or reclaims a revoked device.
  """
  @spec revoke_session(term()) :: {:ok, :revoked | :already_ended} | {:error, :unauthorized}
  def revoke_session(encoded) when is_binary(encoded) do
    case Token.decode(encoded) do
      {:ok, raw} -> end_presented_session(raw)
      :error -> {:error, :unauthorized}
    end
  end

  def revoke_session(_), do: {:error, :unauthorized}

  @doc """
  Updates the caller's profile (M1-F S5). Only `display_name`, `timezone` and `locale` can
  change; see `User.profile_changeset/2`. Returns `{:ok, user}`, or `{:error, changeset}` with
  field errors that never echo submitted values.
  """
  @spec update_profile(User.t(), map()) :: {:ok, User.t()} | {:error, Ecto.Changeset.t()}
  def update_profile(%User{} = user, attrs) when is_map(attrs) do
    user
    |> User.profile_changeset(attrs)
    |> Repo.update()
  end

  @doc """
  Preloads `reminder_device`, the device derived from the user's reminder ownership (M7b), for
  rendering the public user representation. Read-only: it never writes. Call it at the point
  where a user is rendered, not per list item, so it costs one query per response.
  """
  @spec with_reminder_device(User.t()) :: User.t()
  def with_reminder_device(%User{} = user), do: Repo.preload(user, :reminder_device)

  defp insert_hashed_user(changeset) do
    hashed = Password.hash(get_change(changeset, :password))

    changeset
    |> put_change(:hashed_password, hashed)
    |> Repo.insert()
    |> accepted_or_error()
  end

  defp accepted_or_error({:ok, _user}), do: {:ok, :accepted}

  defp accepted_or_error({:error, failed}) do
    if email_taken?(failed), do: {:ok, :accepted}, else: {:error, failed}
  end

  defp revoke_device_sessions(device_id, user_id, now) do
    from(t in UserToken,
      where:
        t.user_id == ^user_id and t.device_id == ^device_id and t.context == "session" and
          is_nil(t.revoked_at)
    )
    |> Repo.update_all(set: [revoked_at: now])
  end

  # A failed insert (for example the legacy (user_id, device_id) key of another account's device)
  # rolls back the enclosing transaction with the generic :device_unavailable.
  defp insert_session(user_id, device_id, ownership_id, raw, now, expires_at) do
    %UserToken{}
    |> UserToken.server_changeset(%{
      user_id: user_id,
      device_id: device_id,
      ownership_id: ownership_id,
      context: "session",
      token_hash: Token.hash(raw),
      expires_at: expires_at,
      last_used_at: now
    })
    |> Repo.insert()
    |> case do
      {:ok, token} -> token
      {:error, _changeset} -> Repo.rollback(:device_unavailable)
    end
  end

  defp find_active_session(raw) do
    now = utc_now()
    hash = Token.hash(raw)

    query =
      from t in UserToken,
        join: u in User,
        on: u.id == t.user_id,
        join: o in DeviceOwnership,
        on: o.id == t.ownership_id,
        join: d in Device,
        on: d.id == t.device_id,
        where:
          t.token_hash == ^hash and t.context == "session" and is_nil(t.revoked_at) and
            t.expires_at > ^now and is_nil(o.released_at) and is_nil(d.revoked_at),
        select: {t, u}

    case Repo.one(query) do
      {token, user} -> {:ok, %{user: user, token: maybe_renew(token, now)}}
      nil -> {:error, :unauthorized}
    end
  end

  # Recoverable logout (approved rule). The token row is resolved first, unlocked, only to learn its
  # user, device and ownership. Everything that decides the outcome is then re-read under locks.
  defp end_presented_session(raw) do
    hash = Token.hash(raw)

    # A row missing its user, device or ownership cannot be ended safely. Refuse it, rather than
    # passing NULL into a comparison. The composite keys and check constraints already forbid this.
    case session_row(hash) do
      %{user_id: user_id, device_id: device_id, ownership_id: ownership_id} = row
      when not is_nil(user_id) and not is_nil(device_id) and not is_nil(ownership_id) ->
        Repo.transaction(fn -> end_locked(row, hash, utc_now()) end)

      _missing_or_none ->
        {:error, :unauthorized}
    end
  end

  defp session_row(hash) do
    from(t in UserToken,
      where: t.token_hash == ^hash and t.context == "session",
      select: %{user_id: t.user_id, device_id: t.device_id, ownership_id: t.ownership_id}
    )
    |> Repo.one()
  end

  # Lock order: user row, device row, ownership row, then the token row, the same as every other
  # session path. A login on the same account takes the user row first, so it cannot interleave
  # with this transaction. A concurrent logout of the same token waits here, then sees the release.
  defp end_locked(
         %{user_id: user_id, device_id: device_id, ownership_id: ownership_id},
         hash,
         now
       ) do
    _user = lock_user_row(user_id) || Repo.rollback(:unauthorized)

    _device =
      Repo.one(from(d in Device, where: d.id == ^device_id, lock: "FOR UPDATE")) ||
        Repo.rollback(:unauthorized)

    ownership =
      Repo.one(from(o in DeviceOwnership, where: o.id == ^ownership_id, lock: "FOR UPDATE")) ||
        Repo.rollback(:unauthorized)

    token = lock_session_row(hash) || Repo.rollback(:unauthorized)

    # The token row, its ownership and the device must describe one relationship. The composite
    # foreign key guarantees this; checking it again is a cheap defence against drift.
    unless ownership.user_id == user_id and ownership.device_id == device_id and
             token.ownership_id == ownership_id,
           do: Repo.rollback(:unauthorized)

    cond do
      # The ownership already ended (logout or revocation). Nothing is released, and no other
      # session or device is touched. Close the presented row if it is still open.
      not is_nil(ownership.released_at) ->
        close_token_row(token, now)
        :already_ended

      # A live presented session on an active ownership: the ordinary logout.
      token_live?(token, now) ->
        release_ownership(user_id, device_id, now)

      # Expired or revoked, with an active ownership that a live session still references. That
      # session belongs to the current login, so this superseded token must not end it.
      live_session_on_ownership?(ownership.id, now) ->
        Repo.rollback(:unauthorized)

      # Expired or revoked, with an orphaned active ownership: release it so the device is free.
      true ->
        release_ownership(user_id, device_id, now)
    end
  end

  defp release_ownership(user_id, device_id, now) do
    case Devices.release_locked(user_id, device_id, "logout", now) do
      :released -> :revoked
      :none -> Repo.rollback(:unauthorized)
    end
  end

  defp lock_session_row(hash) do
    from(t in UserToken,
      where: t.token_hash == ^hash and t.context == "session",
      lock: "FOR UPDATE"
    )
    |> Repo.one()
  end

  defp token_live?(%UserToken{revoked_at: nil, expires_at: expires_at}, now),
    do: DateTime.compare(expires_at, now) == :gt

  defp token_live?(_token, _now), do: false

  defp close_token_row(%UserToken{id: id, revoked_at: nil}, now) do
    from(t in UserToken, where: t.id == ^id)
    |> Repo.update_all(set: [revoked_at: now])
  end

  defp close_token_row(_token, _now), do: :ok

  defp live_session_on_ownership?(ownership_id, now) do
    from(t in UserToken,
      where:
        t.ownership_id == ^ownership_id and t.context == "session" and is_nil(t.revoked_at) and
          t.expires_at > ^now
    )
    |> Repo.exists?()
  end

  defp maybe_renew(%UserToken{id: id} = token, now) do
    threshold = DateTime.add(now, -@renewal_interval_seconds, :second)
    new_expires_at = DateTime.add(now, @session_ttl_seconds, :second)

    renewal =
      from t in UserToken,
        where:
          t.id == ^id and is_nil(t.revoked_at) and
            (is_nil(t.last_used_at) or t.last_used_at <= ^threshold)

    case Repo.update_all(renewal, set: [last_used_at: now, expires_at: new_expires_at]) do
      {1, _} -> %{token | last_used_at: now, expires_at: new_expires_at}
      {0, _} -> token
    end
  end

  defp email_taken?(%Ecto.Changeset{errors: errors}) do
    Enum.any?(errors, fn
      {:email, {_message, opts}} -> Keyword.get(opts, :constraint) == :unique
      _ -> false
    end)
  end

  defp utc_now, do: DateTime.utc_now() |> DateTime.truncate(:microsecond)
end
