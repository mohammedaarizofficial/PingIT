import Config

# config/runtime.exs is executed for all environments, including
# during releases. It is executed after compilation and before the
# system starts, so it is typically used to load production configuration
# and secrets from environment variables or elsewhere. Do not define
# any compile-time configuration in here, as it won't be applied.
# The block below contains prod specific runtime configuration.

# ## Using releases
#
# If you use `mix release`, you need to explicitly enable the server
# by passing the PHX_SERVER=true when you start it:
#
#     PHX_SERVER=true bin/pingit_server start
#
# Alternatively, you can use `mix phx.gen.release` to generate a `bin/server`
# script that automatically sets the env var above.
if System.get_env("PHX_SERVER") do
  config :pingit_server, PingitServerWeb.Endpoint, server: true
end

config :pingit_server, PingitServerWeb.Endpoint,
  http: [port: String.to_integer(System.get_env("PORT", "4000"))]

# AI interpretation (Milestone 1). The key is a server-only secret: set it in the environment or
# the root .env (git-ignored). It is never logged, returned or sent to clients.
if config_env() != :test do
  config :pingit_server, :gemini, api_key: System.get_env("GEMINI_API_KEY")

  # The default model is set once, in config/config.exs. GEMINI_MODEL overrides it only when set.
  case String.trim(System.get_env("GEMINI_MODEL", "")) do
    "" -> :ok
    model -> config :pingit_server, :gemini, model: model
  end
end

if config_env() == :dev do
  # Opt-in LAN access for physical-device testing: PHX_BIND_IP=0.0.0.0
  # Without this variable, the address set in config/dev.exs applies.
  if bind_ip = System.get_env("PHX_BIND_IP") do
    case :inet.parse_strict_address(String.to_charlist(bind_ip)) do
      {:ok, ip} ->
        config :pingit_server, PingitServerWeb.Endpoint, http: [ip: ip]

      {:error, _} ->
        raise "PHX_BIND_IP must be a valid IP address, e.g. 0.0.0.0 or 127.0.0.1"
    end
  end

  # Reload browser tabs when matching files change.
  config :pingit_server, PingitServerWeb.Endpoint,
    live_reload: [
      web_console_logger: true,
      patterns: [
        # Static assets, except user uploads
        ~r"priv/static/(?!uploads/).*\.(js|css|png|jpeg|jpg|gif|svg)$"E,
        # Gettext translations
        ~r"priv/gettext/.*\.po$"E,
        # Router, Controllers, LiveViews and LiveComponents
        ~r"lib/pingit_server_web/router\.ex$"E,
        ~r"lib/pingit_server_web/(controllers|live|components)/.*\.(ex|heex)$"E
      ]
    ]
end

if config_env() in [:dev, :test] do
  # Local PostgreSQL runs in Docker (infrastructure/compose.yaml). On Windows,
  # load the root .env first: .\infrastructure\load-env.ps1
  db_password =
    System.get_env("POSTGRES_PASSWORD") ||
      raise """
      environment variable POSTGRES_PASSWORD is missing.
      From the repository root, run: .\\infrastructure\\load-env.ps1
      """

  database =
    if config_env() == :test do
      # Test runs never fall back to a default database. POSTGRES_TEST_DB must be set explicitly
      # to a name ending in _test. This check runs at config load, before the test alias runs any
      # migration or the concurrency suite truncates anything. MIX_TEST_PARTITION is appended.
      test_db = System.get_env("POSTGRES_TEST_DB")
      partition = System.get_env("MIX_TEST_PARTITION", "")

      unless is_binary(test_db) and Regex.match?(~r/\A[a-z0-9_]+_test\z/, test_db) do
        raise """
        POSTGRES_TEST_DB is required for test runs and must be a database name ending in _test
        (for example pingit_ownership_mvp_test). It is not defaulted, so tests cannot run against
        an unintended database by accident.
        """
      end

      # pingit_test is the protected database and is refused even when named explicitly, both as
      # the configured name and as the final name after the partition suffix.
      if test_db == "pingit_test" or test_db <> partition == "pingit_test" do
        raise """
        POSTGRES_TEST_DB must not be pingit_test. Use a disposable database created for testing,
        for example pingit_ownership_mvp_test. That database must be created separately.
        """
      end

      test_db <> partition
    else
      System.get_env("POSTGRES_DB", "pingit_dev")
    end

  config :pingit_server, PingitServer.Repo,
    username: System.get_env("POSTGRES_USER", "pingit"),
    password: db_password,
    hostname: System.get_env("POSTGRES_HOST", "localhost"),
    port: String.to_integer(System.get_env("POSTGRES_PORT", "5432")),
    database: database
end

if config_env() == :prod do
  database_url =
    System.get_env("DATABASE_URL") ||
      raise """
      environment variable DATABASE_URL is missing.
      For example: ecto://USER:PASS@HOST/DATABASE
      """

  maybe_ipv6 = if System.get_env("ECTO_IPV6") in ~w(true 1), do: [:inet6], else: []

  config :pingit_server, PingitServer.Repo,
    # ssl: true,
    url: database_url,
    pool_size: String.to_integer(System.get_env("POOL_SIZE") || "10"),
    # For machines with several cores, consider starting multiple pools of `pool_size`
    # pool_count: 4,
    socket_options: maybe_ipv6

  # The secret key base is used to sign/encrypt cookies and other secrets.
  # A default value is used in config/dev.exs and config/test.exs but you
  # want to use a different value for prod and you most likely don't want
  # to check this value into version control, so we use an environment
  # variable instead.
  secret_key_base =
    System.get_env("SECRET_KEY_BASE") ||
      raise """
      environment variable SECRET_KEY_BASE is missing.
      You can generate one by calling: mix phx.gen.secret
      """

  host = System.get_env("PHX_HOST") || "example.com"

  config :pingit_server, :dns_cluster_query, System.get_env("DNS_CLUSTER_QUERY")

  config :pingit_server, PingitServerWeb.Endpoint,
    url: [host: host, port: 443, scheme: "https"],
    http: [
      # Enable IPv6 and bind on all interfaces.
      # Set it to  {0, 0, 0, 0, 0, 0, 0, 1} for local network only access.
      # See the documentation on https://bandit.hexdocs.pm/Bandit.html#t:options/0
      # for details about using IPv6 vs IPv4 and loopback vs public addresses.
      ip: {0, 0, 0, 0, 0, 0, 0, 0}
    ],
    secret_key_base: secret_key_base

  # ## SSL Support
  #
  # To get SSL working, you will need to add the `https` key
  # to your endpoint configuration:
  #
  #     config :pingit_server, PingitServerWeb.Endpoint,
  #       https: [
  #         ...,
  #         port: 443,
  #         cipher_suite: :strong,
  #         keyfile: System.get_env("SOME_APP_SSL_KEY_PATH"),
  #         certfile: System.get_env("SOME_APP_SSL_CERT_PATH")
  #       ]
  #
  # The `cipher_suite` is set to `:strong` to support only the
  # latest and more secure SSL ciphers. This means old browsers
  # and clients may not be supported. You can set it to
  # `:compatible` for wider support.
  #
  # `:keyfile` and `:certfile` expect an absolute path to the key
  # and cert in disk or a relative path inside priv, for example
  # "priv/ssl/server.key". For all supported SSL configuration
  # options, see https://plug.hexdocs.pm/Plug.SSL.html#configure/1
  #
  # We also recommend setting `force_ssl` in your config/prod.exs,
  # ensuring no data is ever sent via http, always redirecting to https:
  #
  #     config :pingit_server, PingitServerWeb.Endpoint,
  #       force_ssl: [hsts: true]
  #
  # Check `Plug.SSL` for all available options in `force_ssl`.

  # ## Configuring the mailer
  #
  # In production you need to configure the mailer to use a different adapter.
  # Here is an example configuration for Mailgun:
  #
  #     config :pingit_server, PingitServer.Mailer,
  #       adapter: Swoosh.Adapters.Mailgun,
  #       api_key: System.get_env("MAILGUN_API_KEY"),
  #       domain: System.get_env("MAILGUN_DOMAIN")
  #
  # Most non-SMTP adapters require an API client. Swoosh supports Req, Hackney,
  # and Finch out-of-the-box. This configuration is typically done at
  # compile-time in your config/prod.exs:
  #
  #     config :swoosh, :api_client, Swoosh.ApiClient.Req
  #
  # See https://swoosh.hexdocs.pm/Swoosh.html#module-installation for details.
end
