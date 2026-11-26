defmodule PingitServer.Repo do
  use Ecto.Repo,
    otp_app: :pingit_server,
    adapter: Ecto.Adapters.Postgres
end
