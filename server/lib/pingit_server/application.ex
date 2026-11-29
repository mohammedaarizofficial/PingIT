defmodule PingitServer.Application do
  # See https://elixir.hexdocs.pm/Application.html
  # for more information on OTP Applications
  @moduledoc false

  use Application

  @impl true
  def start(_type, _args) do
    # Fails startup only when a mail provider is selected but misconfigured (M1-F S3).
    # An absent provider (Unavailable) still lets the application boot.
    :ok = PingitServer.Mailer.assert_boot_config!()

    children = [
      PingitServerWeb.Telemetry,
      PingitServer.Repo,
      {DNSCluster, query: Application.get_env(:pingit_server, :dns_cluster_query) || :ignore},
      {Phoenix.PubSub, name: PingitServer.PubSub},
      PingitServer.Infra.RateLimiter,
      # Background jobs (Oban, M1-F S1). Started after the repo; no queues run yet.
      {Oban, Application.fetch_env!(:pingit_server, Oban)},
      # Start a worker by calling: PingitServer.Worker.start_link(arg)
      # {PingitServer.Worker, arg},
      # Start to serve requests, typically the last entry
      PingitServerWeb.Endpoint
    ]

    # See https://elixir.hexdocs.pm/Supervisor.html
    # for other strategies and supported options
    opts = [strategy: :one_for_one, name: PingitServer.Supervisor]
    Supervisor.start_link(children, opts)
  end

  # Tell Phoenix to update the endpoint configuration
  # whenever the application is updated.
  @impl true
  def config_change(changed, _new, removed) do
    PingitServerWeb.Endpoint.config_change(changed, removed)
    :ok
  end
end
