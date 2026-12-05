defmodule PingitServerWeb.Router do
  use PingitServerWeb, :router

  pipeline :browser do
    plug :accepts, ["html"]
    plug :fetch_session
    plug :fetch_live_flash
    plug :put_root_layout, html: {PingitServerWeb.Layouts, :root}
    plug :protect_from_forgery
    plug :put_secure_browser_headers
  end

  pipeline :api do
    plug :accepts, ["json"]
  end

  pipeline :rate_limit_login do
    plug PingitServerWeb.Plugs.RateLimit, :login
  end

  pipeline :rate_limit_register do
    plug PingitServerWeb.Plugs.RateLimit, :register
  end

  pipeline :rate_limit_reset do
    plug PingitServerWeb.Plugs.RateLimit, :reset
  end

  pipeline :authenticated do
    plug PingitServerWeb.Plugs.Authenticate
  end

  pipeline :device_checked do
    plug PingitServerWeb.Plugs.RequireDevice
  end

  scope "/", PingitServerWeb do
    pipe_through :browser

    get "/", PageController, :home
  end

  scope "/api", PingitServerWeb do
    pipe_through :api

    get "/health", HealthController, :show
  end

  scope "/api/v1", PingitServerWeb do
    pipe_through [:api, :rate_limit_register]

    post "/auth/register", AuthController, :register
  end

  scope "/api/v1", PingitServerWeb do
    pipe_through [:api, :rate_limit_login]

    post "/auth/login", AuthController, :login
  end

  # Public password recovery (M1-F S4). Forgot applies its rate limits in the controller, after
  # the email has been validated. Reset applies its IP limit here.
  scope "/api/v1", PingitServerWeb do
    pipe_through [:api]

    post "/auth/password/forgot", AuthController, :forgot
  end

  scope "/api/v1", PingitServerWeb do
    pipe_through [:api, :rate_limit_reset]

    post "/auth/password/reset", AuthController, :reset
  end

  scope "/api/v1", PingitServerWeb do
    pipe_through [:api, :authenticated]

    delete "/auth/session", AuthController, :logout
  end

  scope "/api/v1", PingitServerWeb do
    pipe_through [:api, :authenticated, :device_checked]

    get "/me", MeController, :show
    patch "/me", MeController, :update

    put "/me/reminder-device", MeController, :reminder_device

    get "/devices", DeviceController, :index
    get "/devices/:id", DeviceController, :show
    put "/devices/:id", DeviceController, :update
    delete "/devices/:id", DeviceController, :delete
  end

  # Enable LiveDashboard and Swoosh mailbox preview in development
  if Application.compile_env(:pingit_server, :dev_routes) do
    # If you want to use the LiveDashboard in production, you should put
    # it behind authentication and allow only admins to access it.
    # If your application does not have an admins-only section yet,
    # you can use Plug.BasicAuth to set up some basic authentication
    # as long as you are also using SSL (which you should anyway).
    import Phoenix.LiveDashboard.Router

    # Dev-only routes accept loopback peers only (M1-C6 LD1), even when PHX_BIND_IP=0.0.0.0.
    pipeline :dev_loopback_only do
      plug PingitServerWeb.Plugs.LoopbackOnly
    end

    scope "/dev" do
      pipe_through [:dev_loopback_only, :browser]

      live_dashboard "/dashboard", metrics: PingitServerWeb.Telemetry
      forward "/mailbox", Plug.Swoosh.MailboxPreview
    end

    # OpenAPI document and Swagger UI (development only; the UI loads its assets from a CDN).
    pipeline :openapi do
      plug OpenApiSpex.Plug.PutApiSpec, module: PingitServerWeb.ApiSpec
    end

    scope "/api" do
      pipe_through [:dev_loopback_only, :openapi]

      get "/openapi", OpenApiSpex.Plug.RenderSpec, []
      get "/docs", OpenApiSpex.Plug.SwaggerUI, path: "/api/openapi"
    end
  end
end
