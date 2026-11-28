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

# Configure the mailer
#
# By default it uses the "Local" adapter which stores the emails
# locally. You can see the emails in your browser, at "/dev/mailbox".
#
# For production it's recommended to configure a different adapter
# at the `config/runtime.exs`.
config :pingit_server, PingitServer.Mailer, adapter: Swoosh.Adapters.Local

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
config :phoenix, :filter_parameters, ["password", "token", "reset_token", "email", "secret"]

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
  register_ip: [capacity: 5, period_s: 3600]

# Import environment specific config. This must remain at the bottom
# of this file so it overrides the configuration defined above.
import_config "#{config_env()}.exs"
