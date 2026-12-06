defmodule PingitServerWeb.Plugs.RateLimit do
  @moduledoc """
  Per-route rate limiting (module-1-authentication.md section 16.1 and M1-F S4).

      plug PingitServerWeb.Plugs.RateLimit, :login      # client IP + normalized email
      plug PingitServerWeb.Plugs.RateLimit, :register   # client IP
      plug PingitServerWeb.Plugs.RateLimit, :reset      # client IP (no email in the request)
      plug PingitServerWeb.Plugs.RateLimit, :logout     # client IP (every attempt, valid or not)

  Forgot-password is limited by `consume/3`, which the controller calls after it has
  validated the email, so that malformed requests return 422 before any bucket is consumed.
  Its buckets are `forgot_ip` (client IP) and `forgot_email` (HMAC of the normalized email).

  Runs after `Plug.Parsers` (so `body_params` are available) and before the controller.
  Consumption is on attempt, not on success.

  Client IP is `conn.remote_ip` only. `X-Forwarded-For`, `Forwarded` and similar
  headers are never read, and IPv6 addresses are not truncated. Limitations: users
  behind NAT share a bucket, and behind a reverse proxy all clients share the proxy's
  address until trusted-proxy handling is designed.

  Email identifiers are normalized with `PingitServer.Accounts.Email.normalize/1` and keyed by
  HMAC-SHA256 using a key derived from `secret_key_base` (purpose-specific salt). The raw email
  and the HMAC never reach logs or responses; only the HMAC reaches limiter state. The limiter
  is process-local: state is per node and lost on restart, so limits are not global across
  instances. This is an accepted limitation until multi-instance deployment (see
  docs/module-1-record.md, M1-F S4).

  Outcomes: 429 `rate_limited` with `Retry-After` (integer seconds), or 503
  `service_unavailable` when the limiter is unavailable (fail closed).
  """
  @behaviour Plug

  import Plug.Conn

  alias PingitServer.Accounts.Email
  alias PingitServer.Infra.RateLimiter
  alias PingitServerWeb.ErrorJSON

  @salt "pingit rate limiter email v1"

  @impl true
  def init(kind) when kind in [:login, :register, :reset, :logout, :interpret], do: kind

  @impl true
  @spec call(Plug.Conn.t(), atom()) :: Plug.Conn.t()
  def call(conn, kind) do
    case consume(conn, kind, body_email(conn, kind)) do
      {:ok, conn} -> conn
      {:halted, conn} -> conn
    end
  end

  @doc """
  Consumes the buckets for `kind` and reports the outcome.

  Returns `{:ok, conn}` when every bucket has a token, or `{:halted, conn}` with the 429 or 503
  response already sent. `email` is the already-validated email for kinds that limit by email.
  """
  @spec consume(Plug.Conn.t(), atom(), String.t() | nil) ::
          {:ok, Plug.Conn.t()} | {:halted, Plug.Conn.t()}
  def consume(conn, kind, email) do
    config = Application.get_env(:pingit_server, RateLimiter, [])
    server = Keyword.get(config, :name, RateLimiter)

    case RateLimiter.check_and_consume(server, specs(kind, conn, config, email)) do
      :ok -> {:ok, conn}
      {:error, :rate_limited, retry_after} -> {:halted, reject(conn, 429, retry_after)}
      {:error, :unavailable} -> {:halted, reject(conn, 503, nil)}
    end
  end

  defp body_email(%Plug.Conn{body_params: %{"email" => email}}, :login) when is_binary(email),
    do: email

  defp body_email(_conn, _kind), do: nil

  defp specs(:register, conn, config, _email) do
    [bucket({:register_ip, conn.remote_ip}, Keyword.fetch!(config, :register_ip))]
  end

  # AI interpretation (external API, paid): per authenticated user, not per IP. Runs after the
  # authentication plugs, so current_user is set.
  defp specs(:interpret, conn, config, _email) do
    [
      bucket(
        {:interpret_user, conn.assigns.current_user.id},
        Keyword.fetch!(config, :interpret_user)
      )
    ]
  end

  defp specs(:reset, conn, config, _email) do
    [bucket({:reset_ip, conn.remote_ip}, Keyword.fetch!(config, :reset_ip))]
  end

  # Logout parses a bearer token and does a token-hash lookup before any session check, so it is
  # limited per client IP on every attempt, whatever the token. The token is never part of the key.
  defp specs(:logout, conn, config, _email) do
    [bucket({:logout_ip, conn.remote_ip}, Keyword.fetch!(config, :logout_ip))]
  end

  defp specs(:forgot, conn, config, email) do
    ip = bucket({:forgot_ip, conn.remote_ip}, Keyword.fetch!(config, :forgot_ip))

    case email do
      email when is_binary(email) ->
        [ip, bucket({:forgot_email, email_hmac(email)}, Keyword.fetch!(config, :forgot_email))]

      _ ->
        [ip]
    end
  end

  defp specs(:login, conn, config, email) do
    ip = bucket({:login_ip, conn.remote_ip}, Keyword.fetch!(config, :login_ip))

    case email do
      email when is_binary(email) ->
        [ip, bucket({:login_email, email_hmac(email)}, Keyword.fetch!(config, :login_email))]

      _ ->
        [ip]
    end
  end

  defp bucket(key, capacity: capacity, period_s: period_s), do: {key, capacity, period_s * 1000}

  defp email_hmac(email) do
    :crypto.mac(:hmac, :sha256, hmac_key(), Email.normalize(email))
  end

  defp hmac_key do
    secret = Application.fetch_env!(:pingit_server, PingitServerWeb.Endpoint)[:secret_key_base]
    cache_key = {__MODULE__, :hmac_key, :erlang.phash2(secret)}

    case :persistent_term.get(cache_key, nil) do
      nil ->
        key = Plug.Crypto.KeyGenerator.generate(secret, @salt, iterations: 1000, length: 32)
        :persistent_term.put(cache_key, key)
        key

      key ->
        key
    end
  end

  defp reject(conn, 429, retry_after) do
    conn
    |> put_resp_header("retry-after", Integer.to_string(retry_after))
    |> send_error(429)
  end

  defp reject(conn, 503, _), do: send_error(conn, 503)

  defp send_error(conn, status) do
    conn
    |> put_resp_content_type("application/json")
    |> send_resp(status, Jason.encode!(ErrorJSON.render("#{status}.json", %{})))
    |> halt()
  end
end
