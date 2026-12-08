# This file is responsible for configuring your application
# and its dependencies with the aid of the Config module.
#
# This configuration file is loaded before any dependency and
# is restricted to this project.

# General application configuration
import Config

config :pingit_server,
  ecto_repos: [PingitServer.Repo],
  generators: [timestamp_type: :utc_datetime_usec, binary_id: true]

# Migration coordination for every environment. The default :table_lock wraps each migration
# in a transaction, which PostgreSQL does not allow for CREATE INDEX CONCURRENTLY (M1-F S6
# migration A). :pg_advisory_lock coordinates migrators with a session advisory lock instead,
# and keeps the migration lock enabled. Elixir config merges this with the per-environment
# repo settings in dev.exs, test.exs and runtime.exs.
config :pingit_server, PingitServer.Repo, migration_lock: :pg_advisory_lock

# Configure the endpoint
config :pingit_server, PingitServerWeb.Endpoint,
  url: [host: "localhost"],
  adapter: Bandit.PhoenixAdapter,
  render_errors: [
    # JSON is first: it is the fallback format when a request has no Accept header
    # (mobile clients, and errors raised before routing such as malformed JSON bodies).
    # Browsers send Accept: text/html and still get HTML.
    formats: [json: PingitServerWeb.ErrorJSON, html: PingitServerWeb.ErrorHTML],
    layout: false
  ],
  pubsub_server: PingitServer.PubSub,
  live_view: [signing_salt: "SCTRaMAy"]

# Configure LiveView
config :phoenix_live_view,
  # the attribute set on all root tags. Used for Phoenix.LiveView.ColocatedCSS.
  root_tag_attribute: "phx-r"

# Mailer adapters are set per environment, never here:
#   dev:  Swoosh.Adapters.Local (config/dev.exs), visible at /dev/mailbox
#   test: Swoosh.Adapters.Test (config/test.exs)
#   prod: PingitServer.Mailer.Unavailable, fail-closed (config/prod.exs); no
#         production email provider is approved (M1-F decision D3).
# Nothing in this file selects the Local adapter for production.

# Background jobs (Oban, M1-F S1). No queues or plugin workers are configured yet; the
# slices that need them add their own.
#
# Oban.Pruner deletes only completed, cancelled and discarded jobs, once they are older
# than max_age: completed jobs by scheduled_at, cancelled jobs by cancelled_at, and
# discarded jobs by discarded_at. Jobs in other states are never deleted by it. This is
# not a completion-time guarantee; see docs/module-1-record.md (M1-F S1). Job rows persist
# their arguments, which must hold user IDs only (module-1-authentication.md section 8).
#
# M1-F S3: the :password_reset queue sends reset emails, two at a time. Lifeline rescues
# jobs left in `executing` after a crash. rescue_after is 10 minutes, far longer than the
# 2-minute worker timeout, so a live execution is not rescued (module-1-record.md, M1-F S3).
config :pingit_server, Oban,
  repo: PingitServer.Repo,
  queues: [password_reset: 2],
  plugins: [
    {Oban.Pruner, max_age: 7 * 24 * 60 * 60},
    {Oban.Lifeline, rescue_after: {10, :minutes}}
  ]

# Configure esbuild (the version is required)
config :esbuild,
  version: "0.25.4",
  pingit_server: [
    args:
      ~w(js/app.js --bundle --target=es2022 --outdir=../priv/static/assets/js --external:/fonts/* --external:/images/* --alias:@=.),
    cd: Path.expand("../assets", __DIR__),
    env: %{"NODE_PATH" => [Path.expand("../deps", __DIR__), Mix.Project.build_path()]}
  ]

# Configure tailwind (the version is required)
config :tailwind,
  version: "4.3.3",
  pingit_server: [
    args: ~w(
      --input=assets/css/app.css
      --output=priv/static/assets/css/app.css
    ),
    cd: Path.expand("..", __DIR__),
    env: %{"NODE_PATH" => [Path.expand("../deps", __DIR__), Mix.Project.build_path()]}
  ]

# Configure Elixir's Logger
config :logger, :default_formatter,
  format: "$time $metadata[$level] $message\n",
  metadata: [:request_id]

# IANA time zone database (approved dependency: tzdata). Used by Accounts.TimeZone.
config :elixir, :time_zone_database, Tzdata.TimeZoneDatabase

# OpenAPI document (PingitServerWeb.ApiSpec). The spec is built once and cached in :persistent_term.
config :open_api_spex, :cache_adapter, OpenApiSpex.Plug.PersistentTermCache

# Use Jason for JSON parsing in Phoenix
config :phoenix, :json_library, Jason

# Redact sensitive request parameters from Phoenix request logs
config :phoenix, :filter_parameters, [
  "password",
  "token",
  "reset_token",
  "email",
  "secret",
  # Location keys (ARCHITECTURE.md section 11). Coarse areas and any coordinates are redacted.
  "lat",
  "lng",
  "areas"
]

# Password hashing: Argon2id. Dev and prod share these values.
# m_cost is an exponent of two in KiB (memory = 2^m_cost KiB): 15 -> 32768 KiB = 32 MiB.
# t_cost 2 and parallelism 1 are provisional. They are not benchmarked and are not
# verified OWASP recommendations. Tune them against the production hardware
# before launch. See docs/module-1-record.md.
config :argon2_elixir,
  argon2_type: 2,
  t_cost: 2,
  m_cost: 15,
  parallelism: 1

# Rate limiting (module-1-authentication.md section 16.1): token buckets with
# continuous refill. `capacity` tokens refill over `period_s` seconds.
config :pingit_server, PingitServer.Infra.RateLimiter,
  sweep_interval_ms: 60_000,
  login_ip: [capacity: 20, period_s: 900],
  login_email: [capacity: 10, period_s: 900],
  register_ip: [capacity: 5, period_s: 3600],
  # Password reset (M1-F S4, approved): forgot per IP and per normalized email, reset per IP.
  forgot_ip: [capacity: 5, period_s: 3600],
  forgot_email: [capacity: 3, period_s: 3600],
  reset_ip: [capacity: 20, period_s: 900],
  # Logout (recoverable, approved): per client IP. Counted on attempt, so a token that is unknown,
  # expired or superseded still uses a token, and a flood of invalid tokens is bounded too.
  logout_ip: [capacity: 30, period_s: 900],
  # AI interpretation (paid external API): 20 requests per user per hour.
  interpret_user: [capacity: 20, period_s: 3600]

# AI interpretation (Milestone 1). The provider sits behind PingitServer.Interpretation.Provider.
# The Gemini API key is read at runtime from GEMINI_API_KEY (config/runtime.exs); it is never
# set here or committed. Model and timeouts are configurable without code changes.
config :pingit_server, :interpretation_provider, PingitServer.Interpretation.Gemini

config :pingit_server, :gemini,
  model: "gemini-3.5-flash-lite",
  base_url: "https://generativelanguage.googleapis.com/v1beta",
  receive_timeout: 15_000

# Import environment specific config. This must remain at the bottom
# of this file so it overrides the configuration defined above.
import_config "#{config_env()}.exs"
