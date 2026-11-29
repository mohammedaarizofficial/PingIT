defmodule PingitServerWeb.Plugs.RateLimit do
  @moduledoc """
  Per-route rate limiting (module-1-authentication.md section 16.1).

      plug PingitServerWeb.Plugs.RateLimit, :login      # client IP + normalized email
      plug PingitServerWeb.Plugs.RateLimit, :register   # client IP

  Runs after `Plug.Parsers` (so `body_params` are available) and before the controller.
  Consumption is on attempt, not on success.

  Client IP is `conn.remote_ip` only. `X-Forwarded-For`, `Forwarded` and similar
  headers are never read, and IPv6 addresses are not truncated. Limitations: users
  behind NAT share a bucket, and behind a reverse proxy all clients share the proxy's
  address until trusted-proxy handling is designed.

  For login the email is normalized with `PingitServer.Accounts.Email.normalize/1` and
  keyed by HMAC-SHA256 using a key derived from `secret_key_base` (purpose-specific
  salt). The raw email and the HMAC never reach logs or responses; only the HMAC
  reaches limiter state. A missing or non-string email consumes the IP bucket only.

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
  def init(kind) when kind in [:login, :register], do: kind

  @impl true
  @spec call(Plug.Conn.t(), :login | :register) :: Plug.Conn.t()
  def call(conn, kind) do
    config = Application.get_env(:pingit_server, RateLimiter, [])
    server = Keyword.get(config, :name, RateLimiter)

    case RateLimiter.check_and_consume(server, specs(kind, conn, config)) do
      :ok -> conn
      {:error, :rate_limited, retry_after} -> reject(conn, 429, retry_after)
      {:error, :unavailable} -> reject(conn, 503, nil)
    end
  end

  defp specs(:register, conn, config) do
    [bucket({:register_ip, conn.remote_ip}, Keyword.fetch!(config, :register_ip))]
  end

  defp specs(:login, conn, config) do
    ip = bucket({:login_ip, conn.remote_ip}, Keyword.fetch!(config, :login_ip))

    case conn.body_params do
      %{"email" => email} when is_binary(email) ->
        key = {:login_email, email_hmac(email)}
        [ip, bucket(key, Keyword.fetch!(config, :login_email))]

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
