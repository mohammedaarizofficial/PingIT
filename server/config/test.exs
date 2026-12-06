import Config

# Configure your database.
# Connection details, credentials and the database name come from the
# environment (config/runtime.exs).
config :pingit_server, PingitServer.Repo,
  pool: Ecto.Adapters.SQL.Sandbox,
  # TEST_DB_POOL_SIZE is set only by the CI concurrency job (20 tasks plus headroom).
  # Unset, the pool size is unchanged for ordinary tests.
  pool_size:
    (case System.get_env("TEST_DB_POOL_SIZE") do
       nil -> System.schedulers_online() * 2
       value -> String.to_integer(value)
     end),
  # Same as dev: SQL query logs carry bound parameters (emails, password hashes),
  # which Phoenix filter_parameters does not redact. Other logging is unchanged.
  log: false

# We don't run a server during test. If one is required,
# you can enable the server option below.
config :pingit_server, PingitServerWeb.Endpoint,
  http: [ip: {127, 0, 0, 1}, port: 4002],
  secret_key_base: "qGE94jvQwqXy/+b+IBFYnVvlIyTnAWtiH5KBOWwpUDg9m6/wNwBYeFcaAF6S2ygh",
  server: false

# In test we don't send emails
config :pingit_server, PingitServer.Mailer, adapter: Swoosh.Adapters.Test

# Test-only sender for reset emails. Not a production address; no real mail leaves the test.
config :pingit_server, :mail_from, {"PingIT Test", "noreply@example.test"}

# Disable swoosh api client as it is only required for production adapters
config :swoosh, :api_client, false

# Oban in manual testing mode: no queues or plugins start. Jobs run only when a test
# inserts them and then performs them explicitly (Oban.Testing).
config :pingit_server, Oban, testing: :manual

# Argon2 test overrides: the lowest values the library permits, for speed only.
# m_cost 3 = 2^3 = 8 KiB (the minimum with parallelism 1), t_cost 1, parallelism 1.
# Never used outside the test environment.
config :argon2_elixir,
  t_cost: 1,
  m_cost: 3,
  parallelism: 1

# AI interpretation: tests never call Gemini. The default provider is a fake that returns what a
# test sets. The Gemini adapter itself is tested through Req.Test, so no request leaves the process.
config :pingit_server, :interpretation_provider, PingitServer.Interpretation.FakeProvider

config :pingit_server, :gemini,
  api_key: "test-key-not-a-real-credential",
  req_options: [plug: {Req.Test, PingitServer.Interpretation.Gemini}]

# High limits so ConnCase tests sharing 127.0.0.1 never trip the limiter.
# Rate-limit tests override these with Application.put_env.
config :pingit_server, PingitServer.Infra.RateLimiter,
  login_ip: [capacity: 1_000_000, period_s: 900],
  login_email: [capacity: 1_000_000, period_s: 900],
  register_ip: [capacity: 1_000_000, period_s: 3600],
  forgot_ip: [capacity: 1_000_000, period_s: 3600],
  forgot_email: [capacity: 1_000_000, period_s: 3600],
  reset_ip: [capacity: 1_000_000, period_s: 900],
  logout_ip: [capacity: 1_000_000, period_s: 900],
  interpret_user: [capacity: 1_000_000, period_s: 3600]

# Print only warnings and errors during test
config :logger, level: :warning

# Initialize plugs at runtime for faster test compilation
config :phoenix, :plug_init_mode, :runtime

# Enable helpful, but potentially expensive runtime checks
config :phoenix_live_view,
  enable_expensive_runtime_checks: true

# Sort query params output of verified routes for robust url comparisons
config :phoenix,
  sort_verified_routes_query_params: true
