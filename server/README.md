# PingitServer

To start your Phoenix server:

* Run `mix setup` to install and setup dependencies
* Start Phoenix endpoint with `mix phx.server` or inside IEx with `iex -S mix phx.server`

Now you can visit [`localhost:4000`](http://localhost:4000) from your browser.

### Native build prerequisites (Argon2)

Password hashing uses `argon2_elixir`, which compiles a C NIF.

* Windows: run Mix from a "Developer Command Prompt for VS" (Visual Studio Build
  Tools with the C++ workload), or call `vcvars64.bat` (locate it with
  `vswhere`) in the same command prompt as the Mix command.
* Use `mix deps.compile`, not `mix deps.compile argon2_elixir` (the
  single-dependency form can report "build is outdated").
* Local troubleshooting only, never committed: if Hex reports "Unknown CA"
  because an HTTPS-inspection product re-signs traffic, export that product's
  public root certificate (no private key) to a PEM file kept outside the
  repository and set `HEX_CACERTS_PATH` to it for that terminal session only.
  Do not disable TLS verification, and do not add the file or the variable to
  the repository or `.env.example`.

Health check (liveness only, no database access): `GET /api/health` returns
`{"status":"ok","service":"PingIT"}`.

### Dev environment variables

* `PHX_BIND_IP` (optional, dev only): overrides the IP the dev server binds to.
  Default when unset: `127.0.0.1` (loopback only, set in `config/dev.exs`).
  Ignored in prod.

#### Temporary LAN access for physical-device testing (PowerShell)

Run these in the same terminal where you start the server. Do not add the
variable to `.env`.

```powershell
# 1. Allow LAN access for this terminal session only
$env:PHX_BIND_IP = "0.0.0.0"
mix phx.server

# 2. Restore loopback-only behaviour: stop the server (Ctrl+C), then clear the variable
Remove-Item Env:PHX_BIND_IP
mix phx.server
```

Check which address is listening: `netstat -ano | findstr :4000` should show
`127.0.0.1:4000` by default and `0.0.0.0:4000` while LAN access is enabled.

The existing Windows Defender rule `PingIT Phoenix Dev 4000` allows TCP 4000 on
the Private profile from the local subnet only. Do not widen it.

**LAN access also exposes the development tools without authentication:**
`/dev/dashboard`, `/dev/mailbox` and debug error pages (stack traces and
request details). Use trusted networks only and restore loopback after testing.

Ready to run in production? Please [check our deployment guides](https://phoenix.hexdocs.pm/deployment.html).

## Learn more

* Official website: https://www.phoenixframework.org/
* Guides: https://phoenix.hexdocs.pm/overview.html
* Docs: https://phoenix.hexdocs.pm
* Forum: https://elixirforum.com/c/phoenix-forum
* Source: https://github.com/phoenixframework/phoenix
