# :concurrency tests run outside the Ecto sandbox against committed data (CI-3,
# docs/ARCHITECTURE.md section 12.1). They are excluded from the default run and are
# executed with `mix test --only concurrency`.
#
ExUnit.start(exclude: [:concurrency])
Ecto.Adapters.SQL.Sandbox.mode(PingitServer.Repo, :manual)
