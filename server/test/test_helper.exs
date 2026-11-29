# :concurrency tests run outside the Ecto sandbox against committed data (CI-3,
# docs/ARCHITECTURE.md section 12.1). They are excluded from the default run and are
# executed with `mix test --only concurrency`.
#
# :fresh_startup tests stop the running application to start a fresh supervision tree, so they
# are excluded from the default run and executed alone with `mix test --only fresh_startup`.
ExUnit.start(exclude: [:concurrency, :fresh_startup])
Ecto.Adapters.SQL.Sandbox.mode(PingitServer.Repo, :manual)
