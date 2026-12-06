# Module 1 record

Implementation record for Module 1 (Authentication). Each step records real results. Nothing here is claimed beyond what was run.

Labels: this record uses the canonical task labels (M1-B1, M1-B2, M1-C0, M1-C1, M1-C2, M1-C4, M1-C5, M1-C6, M1-F, M1-D/E). Legacy "B1", "B2" and "task C" are mapped in `docs/development-plan.md`, section "Canonical task labels and legacy mapping".

**Recorded so far:** M1-B1 and M1-B2 (below) have recorded verification. M1-C0 (CI-1 Credo) and M1-C1 (contexts, tokens, sessions) are committed as `93c9a64` and present on `origin/feature/module-1-backend-b1`. M1-C2 (HTTP authentication endpoints) is committed and pushed as `c45e6a6`. M1-C4 (rate limiting, `43f6776`), M1-C5 (`aaed2b2`), M1-C6 (`8027d93`) and M1-F S0–S7 are also committed (see their sections below; S5–S7 are local only at the last fetch). **No verification run for M1-C0, M1-C1 or M1-C2 is recorded in this file**, and no owner acceptance of M1-C1 or M1-C2 is recorded. Their records are still to be added here. The M1-C2 endpoints are gated for public exposure by the production decisions listed in the M1-C4 and M1-F sections, not by M1-C4 alone.

## M1-B1 (legacy: B1) — Argon2id dependency and configuration

### Argon2 parameters (provisional)

| Setting | Production / development | Test | Source |
|---|---|---|---|
| Algorithm (`argon2_type`) | 2 (Argon2id) | 2 | `server/config/config.exs`, `server/config/test.exs` |
| `t_cost` (iterations) | 2 | 1 | same |
| `m_cost` (exponent) | 15, which is 2^15 = 32768 KiB = 32 MiB | 3, which is 2^3 = 8 KiB | same |
| `parallelism` | 1 | 1 | same |

Units were confirmed from the library source: `c_src/argon2_nif.c` computes `m_cost = 1U << m`, so `m_cost` is an exponent in KiB. The encoded hash for test parameters contains `m=8,t=1,p=1`.

**Status: provisional.** The production values have **not been benchmarked** on any target machine. They are a reasoned starting point, not a final decision. Final values must be chosen by benchmark (roughly 250–500 ms per hash on the production target, per `module-1-authentication.md` section 6) and recorded here before the module is signed off.

### Decisions and reasons
- Production and development share the values in `config/config.exs`, so dev matches production. `prod.exs` and `runtime.exs` set no Argon2 values.
- The test environment overrides the values in `config/test.exs` only, to keep the suite fast. No production value is changed by test configuration.
- The plan (`module-1-authentication.md` section 6) suggests starting from 19 MiB, t 2, p 1. The B1 implementation chose 32 MiB instead. This choice was not recorded before this document existed; it is recorded now as provisional.

### Automated checks
- `server/test/pingit_server/argon2_config_test.exs` reads `config/config.exs` with `Config.Reader.read!` for the `:prod` and `:dev` environments and asserts the production values. It also asserts that the production values are stronger than the test values.
- `server/test/pingit_server/argon2_hashing_test.exs` covers hashing format, correct and wrong passwords, passwords longer than 72 bytes, the test parameters, malformed and corrupted hashes, a tampered digest, and `Argon2.no_user_verify/0` returning `false`.
- `server/test/pingit_server/argon2_logging_test.exs` (non-async) lowers the Logger level to `:debug` and checks that hashing and verification write no password or hash. It includes a positive control that proves debug capture works.

### Known limitations
- `no_user_verify/0` is checked only as a library function. The login path that uses it for timing equalisation does not exist yet (B2).
- The logging test relies on ExUnit running async modules before sync ones, so no other test module logs during its run. Background processes outside the test could still log; this is not fully isolated.
- Ecto SQL query logging is disabled in development (`config/dev.exs`, `log: false`). Production logs at `:info` (`config/prod.exs`), so Ecto debug query lines are not emitted there.
- The `filter_parameters` list and the Logger redaction list are not yet complete against `ARCHITECTURE.md` section 11 (for example `lat`, `lng`, `raw_text`). This remains open.
- Dev and test configuration contain hardcoded `secret_key_base` values. Production reads `SECRET_KEY_BASE` from the environment. This remains open.

### Verification log

Results are recorded as they were run. Commands were run from `server/` after loading the repository `.env` with `infrastructure/load-env.ps1`. Values from `.env` were not printed.

| Check | Environment | Result |
|---|---|---|
| `mix test --warnings-as-errors` | Windows 11, Elixir 1.20.5, OTP 29, Postgres 18 (Docker) | 22 tests, 0 failures |
| `mix compile --warnings-as-errors --force` | Windows, with VS Build Tools environment | Exit 0 |
| `mix deps.compile` (argon2 NIF rebuilt with `nmake`/`cl`) | Windows, with `vcvars64.bat` | Exit 0 |
| `mix format --check-formatted` on the B1 files (LF copies) | Windows | Exit 0. The working tree is CRLF and the formatter flags it; this is a checkout artifact, not a code problem |
| Effective dev config (`mix run`, `MIX_ENV=dev`) | Windows | `repo_log: false`; `argon2 m_cost: 15` |
| Transient failure: one `mix test` run stopped with "daisyui lock mismatch" | Windows | Not reproduced. `mix.lock` unchanged; the `daisyui` checkout HEAD matches the locked commit; no git lock file present. Cause not determined. Two subsequent runs passed |
| Linux container: `deps.get --check-locked`, `deps.compile`, `compile --warnings-as-errors`, `format --check-formatted`, `test --warnings-as-errors` | `elixir:1.20.5-otp-29` Docker image, Postgres 18 on the compose network. Run on a scratch copy of `server/` (no `deps`/`_build`) with CRLF converted to LF | All steps passed. `argon2_nif.so` built. **22 tests, 0 failures** |

### Repository status and review

- Commit `4c581cf` on `feature/module-1-backend-b1` (B1 files only), pushed to `origin`. The local branch has **no upstream configured**.
- Final read-only verification: on Windows, the full suite with warnings as errors, the targeted Argon2 files, compile with warnings as errors, and the format check on the committed B1 files all passed. A Linux container run of the committed tree (`git archive HEAD`, normalised to LF) passed the same steps with 22 tests.
- Independent review verdict: APPROVE B1 COMMIT WITH DOCUMENTED LIMITATIONS. The redaction gap below is accepted as a documented carryover.

### Redaction carryover

**Status: not implemented.** The B1 config lists `password, token, reset_token, email, secret`. `ARCHITECTURE.md` §11 also requires `lat, lng, areas, raw_text, task, notes, label` and a Logger metadata filter covered by a test. Current exposure is low because no endpoint handles those fields. Phoenix `filter_parameters` matches substrings in both keys and values, so short keys have side effects. Implementation plan: awaiting approval.

### Not verified
- GitHub Actions CI. The Linux container run above is a local substitute, not the CI workflow. The branch has no upstream, so no CI run exists for it.
- Windows checkouts are CRLF while the index is LF. `mix format --check-formatted` therefore fails on a Windows working tree. This is an environment artifact; a `.gitattributes` decision is pending owner approval.
- Benchmark of the production parameters.
- Physical-device testing: not applicable to B1.

## M1-B2 (legacy: B2) — Database layer (migrations and schemas)

**Status: implemented, accepted by the owner and committed as `201dc64` on `feature/module-1-backend-b1`. `201dc64` is contained in `origin/feature/module-1-backend-b1` (checked 2026-11-28 with `git branch -r --contains`); the earlier text "not pushed" was stale.** The race-safety concurrency test is assigned to M1-C1 (legacy: task C); its CI job is M1-C6.

### Scope
- Migrations, in order: `20261128100001_enable_citext` (citext extension, reversible), `20261128100002_create_users`, `20261128100003_create_devices`, `20261128100004_create_user_tokens`, and `20261128100005_add_users_reminder_device` (the `reminder_device_id` FK, added after `devices` exists).
- Schemas, with no hashing and no context logic: `PingitServer.Accounts.User`, `PingitServer.Accounts.UserToken`, `PingitServer.Devices.Device`. `hashed_password` and `token_hash` are marked `redact: true`.
- Tests: `server/test/pingit_server/accounts_devices_database_test.exs`, 26 DataCase tests. They cover case-insensitive email uniqueness, token hash uniqueness and 32-byte length, the context and platform checks, cascades and reminder-device nilify, column defaults, and NOT NULL. Where a test checks database behaviour, it uses raw SQL, so it does not depend on the schema mapping.

### Interpretations (owner-approved)
- `app_version`, `os_version` and `model` are NOT NULL, following the `DATABASE_SCHEMA.md` convention that only columns marked `null` are nullable.
- `last_seen_at`, `last_planner_run_at` and `revoked_at` are nullable.

### Verification
| Check | Environment | Result |
|---|---|---|
| `mix test --warnings-as-errors` | Windows 11, `pingit_test` on the compose PostgreSQL 18 | 48 passed, 0 failures |
| `mix format --check-formatted` on the B2 files | Windows | Exit 0 |
| Linux container, steps 1–10: `local.hex`, `local.rebar`, `deps.get --check-locked`, `deps.compile` (native Argon2 build), `compile --warnings-as-errors --force`, format check on the B2 files, `ecto.create`, `ecto.migrate`, `ecto.migrations`, `test --warnings-as-errors` | `elixir:1.20.5-otp-29`; fresh `postgres:18.7` database | All 10 steps passed; 48 tests, 0 failures; migrations 20261128100001–20261128100005 shown as `up` |
| Migration rollback (all) and re-migrate | Throwaway database `pingit_b2_roundtrip` | Passed |
| Redaction in inspection | Scratch script, test environment | Struct inspection omits `hashed_password` and `token_hash` values; changeset inspection shows `**redacted**`; `email` stays visible |

Hex access used the host CA in `HEX_CACERTS_PATH`, mounted read-only into the container. TLS verification stayed on. The git dependencies (`heroicons`, `daisyui`) needed trust too, so the container built a scratch CA bundle from the system bundle plus the same host CA and set `GIT_SSL_CAINFO` to it. Nothing was written to the repository.

### Code review (read-only): PASS WITH FINDINGS
Resolved before acceptance:
- **M1:** `redact: true` added to `hashed_password` and `token_hash`.
- **L1:** a test whose name claimed identical-case uniqueness was renamed to describe the letter-case test it actually runs.

Deferred:
- **M2 (M1-C1; legacy: task C):** the schema changesets cast ownership and security fields (`user_id`, `reminder_device_id`, `device_id`, `token_hash`, `revoked_at`, `settings`). M1-C1 must use explicit, per-operation changesets. (Commit `93c9a64` reports explicit changesets; this finding has not been re-reviewed or closed in this record.)
- **M3 (M1-C1/M1-C2/M1-F; legacy: task C):** nothing in the database ensures that `reminder_device_id` or `user_tokens.device_id` belongs to the same user. Ownership checks belong to the endpoints (section 5.5). A composite foreign key is an option to decide. Update 2026-11-29: composite ownership FKs are approved in principle (D-FK1, `module-1-authentication.md` section 3; `ARCHITECTURE.md` D30). The composite ownership migrations were implemented in M1-F S6 and accepted by the owner (see the S6 record at the end of this file). The database-level guarantee is verified on the local test database only, not on production. Recording this finding as closed is left to the owner.
- **L2:** the suite does not cover every NOT NULL column, or index presence (verified with ad hoc queries).
- **L3:** no index on `users.reminder_device_id`.
- **L4:** rollback is verified manually, not automated.
- **L5:** no `CHECK (planned_region_count >= 0)`; it is not in the specification.

### Concurrency (assigned to M1-C1; CI job M1-C6)
Race-safe duplicate-email handling is provided by the unique index on `users.email`, which B2 implements. The concurrency test (`:concurrency`, outside the Ecto sandbox; CI-3) is assigned to M1-C1 (legacy: task C; section 16), with the CI job in M1-C6. M1-B2 does not claim race-safety by test.

### Not verified
- GitHub Actions CI. The branch has no upstream and has not been pushed.
- Repository-wide `mix format --check-formatted` on a Windows CRLF checkout still fails for pre-existing files. This is the line-ending issue recorded above and is not a B2 problem.
- The throwaway database `pingit_b2_roundtrip` remains on the local PostgreSQL server.

## M1-C4 — Rate limiting for login, registration, forgot and reset (committed)

**Status: implemented and committed as `43f6776` (2026-11-29; pushed, per the remote-tracking branch at the last fetch). Reconciled on 2026-12-05 from the commit and the tests. No separate C4 verification entry was written when the commit was made; the evidence below is from the 2026-12-05 reconciliation.**

**Commits.** `43f6776` "Add Module 1 M1-C4 rate limiting for login and registration" (10 files, +914/−2). `65c4520` reconciled the task labels and recorded the approved defaults. The forgot and reset limits were added later in M1-F S4 (`db4fb37`). Note: `c45e6a6` is the M1-C2 HTTP endpoint commit, not C4.

**Behaviour (from the code).**
- `PingitServer.Infra.RateLimiter` is a token-bucket GenServer in the supervision tree. `check_and_consume/2` takes every bucket for a request in one call and consumes nothing if any bucket is empty. If the limiter is unavailable it returns `{:error, :unavailable}`, and callers fail closed with `503 service_unavailable`.
- `PingitServerWeb.Plugs.RateLimit` handles these kinds: `:login` (client IP and the HMAC of the normalised email), `:register` (client IP), `:reset` (client IP), and `:forgot` (client IP and HMAC of the email, applied in the controller after validation).
- A `429` carries `Retry-After` as an integer number of seconds of at least 1, and does not say which bucket was exhausted.
- Limits (`config/config.exs`): login 20 per 15 minutes per IP and 10 per 15 minutes per email; register 5 per hour per IP; forgot 5 per hour per IP and 3 per hour per email; reset 20 per 15 minutes per IP. Test configuration sets these high.
- Client IP is `conn.remote_ip` only. Forwarded headers are not read. See the limitations below.

**Tests (existing files).** `test/pingit_server/infra/rate_limiter_test.exs` (20), `test/pingit_server_web/plugs/rate_limit_test.exs` (15), `test/pingit_server/accounts/password_reset_concurrency_test.exs`, `test/pingit_server/accounts/reset_concurrency_test.exs`, `test/pingit_server_web/controllers/password_reset_http_concurrency_test.exs`, the rate-limiting section of `test/pingit_server_web/api_contract_test.exs`, and `test/pingit_server_web/controllers/password_reset_controller_test.exs` (`Retry-After` cases).

**Verification (2026-12-05).** `MIX_ENV=test mix test --include concurrency` on the two rate-limit files and the three reset-concurrency files: 46 passed, 0 failed. The same files are part of the full-suite results below.

**Limitations (unchanged by C4; see the production items in `docs/module-1-authentication.md`).**
- The limiter is in memory and per node. Counts are lost on restart and are not shared between instances.
- Behind a reverse proxy every client has the proxy's address, so one client can exhaust a bucket for everyone. No trusted-proxy design exists.
- The limiter gives no protection against distributed abuse.

## M1-C6 — Backend engineering verification

Status: implemented and verified locally on Windows (Elixir 1.20.5, OTP 29.1). **Not yet run on GitHub Actions** and pushed to origin (present on the remote-tracking branch at the last fetch). **GitHub Actions result not recorded.** E1 (fresh clone) is **BLOCKED**; E8 and E9 are not marked complete.

### CI-2 Dialyzer
- Dependency `{:dialyxir, "1.4.9", only: :dev, runtime: false}` (`erlex 0.2.9` transitive). Works on Elixir 1.20.5 / OTP 29.1.
- Configuration (`server/mix.exs`): `plt_local_path` and `plt_core_path` `priv/plts` (git-ignored), `plt_add_apps: [:mix]` (the `Mix.Tasks.*` modules), default flags.
- Before: 7 warnings, all `unknown_type` (existing `@spec`s referenced `User.t/0`, `Device.t/0`, `UserToken.t/0`, which did not exist). Fix: `@type t :: %__MODULE__{}` on the three schemas. After: 0 warnings, 0 suppressions, no ignore file.
- PLT build 58.5 s (cold, one-off, local machine); analysis 3 s. `mix dialyzer` exit 0.
- `--halt-exit-status` is a no-op in dialyxir 1.4.9 (prints a notice); the task already exits non-zero on warnings (observed exit 2 with the 7 warnings), so CI runs plain `mix dialyzer`.
- `@spec` added to the plug `call/2` callbacks (`Authenticate`, `RequireDevice`, `RateLimit`, `LoopbackOnly`). `Accounts` and `Devices.claim_for_user` already had specs.

### CI-3 Concurrency
- `config/test.exs`: `TEST_DB_POOL_SIZE` (default unchanged: `System.schedulers_online() * 2`).
- `mix test --only concurrency` selects the tests (the CLI include overrides the helper exclusion; 4 tests ran). Default `mix test` excludes them (4 excluded).
- Barrier design (database-observable blocking, not elapsed time): each of the N tasks `Repo.checkout`s its own connection, reports `pg_backend_pid()` (the test asserts the pids are distinct) and waits for a `:go` message. A test-owned gate is closed before the tasks are released; the test polls `pg_stat_activity` until every task backend shows `wait_event_type = 'Lock'` on the expected statement, then releases the gate holder (a transaction that holds the lock until told to release). All N operations are therefore provably in flight at once. Correctness is asserted on the resulting rows, never on timing.
  - Login scenario (20 tasks): a holder transaction takes `SELECT ... FOR UPDATE` on the device row, the lock `Accounts.issue_session/2` itself takes. The 20 `issue_session` transactions queue behind it; the poll waits for 20 backends with a `tuple` or `transactionid` lock wait on a `FOR UPDATE` statement.
  - Registration scenario (20 tasks) and device-claim scenario (2 tasks): the test setup creates a temporary `BEFORE INSERT` trigger on `users` or `devices` that takes a shared transaction-level advisory lock (`pg_advisory_xact_lock_shared`); the holder transaction holds the same lock exclusively. The poll waits until all task backends are blocked (`advisory` wait event) inside the `INSERT` statement, then the holder releases. The trigger and function are created by the test only (after the database allowlist check), never by a migration, are dropped in `on_exit`, and are not production behaviour. With no exclusive holder the trigger is a no-op.
  - Full login path (20 tasks): runs `authenticate` -> `claim_for_user` -> `issue_session` concurrently. The gate is at the device insert (the trigger on `devices`); the later `FOR UPDATE` row-lock contention is exercised separately by the login scenario. This test does not itself prove `FOR UPDATE` overlap.
  - Limitations: the polling relies on `pg_stat_activity` exposing wait events (same database role in CI, so the backends are visible); the poll has a fixed 15 s deadline with a 10 ms interval and fails the test if not all backends block in time; the triggers exist only as test setup; the overlap proof is database-observable blocking, not the elapsed duration of the operations.
- New test: 20 concurrent authenticate -> `claim_for_user` -> `issue_session` on one user and device: one live session, every other token revoked, one device row with the right owner. Registration test also asserts a single users row and identical results. The database guard accepts only `pingit_test`, `pingit_concurrency_test` or `POSTGRES_TEST_DB`, and the name must contain `test`.
- Local result: not re-verified in this revision. An earlier "12 of 12 runs passed" figure belonged to the previous interval-based barrier and is not evidence for the current gate-based design. The test asserts `pool_size >= tasks + 3` and fails fast with a pool-size message otherwise (pool size 44 is used by CI); that behaviour has not been re-run either.
- CI jobs `dialyzer` and `concurrency` added to `.github/workflows/ci.yml` (own postgres:18 service and `pingit_concurrency_test`, `TEST_DB_POOL_SIZE=44` on that job only).

### LD1 Development-route protection
- `PingitServerWeb.Plugs.LoopbackOnly` in pipeline `:dev_loopback_only`, applied to `/dev/*` and `/api/docs`, `/api/openapi`. Uses `conn.remote_ip` only (127.0.0.0/8, `::1`, IPv4-mapped 127.x). Others get 404 with the generic `not_found` envelope. Headers are never read.
- Live check (isolated copy, bound to 0.0.0.0, `dev_routes` enabled): from 127.0.0.1 the four routes returned 200/200/302/200; from the LAN address they returned 404 (also with a spoofed `X-Forwarded-For: 127.0.0.1`), while `/api/health` returned 200 from both.
- Production: in an isolated copy, `MIX_ENV=prod mix compile` succeeded and the router has no `/dev`, `/api/docs` or `/api/openapi` routes; the router beam has no reference to the plug. Prod without `SECRET_KEY_BASE` refuses to boot.
- Security note (limitation): `LoopbackOnly` uses `conn.remote_ip`, which assumes Phoenix receives requests directly from the client. A reverse proxy on the same machine makes remote requests arrive from loopback, so the guard is NOT sufficient behind such a proxy. Forwarded headers (`X-Forwarded-For` and similar) are deliberately not trusted and must not be used to work around this. If a proxy is introduced later, the deployment must provide an explicitly trusted access-control boundary for `/dev/*`, `/api/docs` and `/api/openapi`; that is a separate decision.

### Known environment issue: intermittent "lock mismatch" for daisyui/heroicons
Reproduced on this Windows machine (`mix deps.loadpaths`, MIX_ENV=test: 10 of 30 runs). Cause: `System.cmd("git", ...)` from a fresh BEAM intermittently returns exit status 0 with **empty output** (17 of 40 cold probes), so Mix reads an empty origin/revision and reports a mismatch. Git itself is healthy (HEAD equals the lock, 0 of 1200 shell invocations failed). Not a checkout race. Not expected on Linux CI. Workaround: re-run.

### Not verified
- GitHub Actions execution of the two new jobs.
- E1 fresh clone: no Windows Sandbox or VM available from this session.

## M1-F S0 — documentation reconciliation (planning; no implementation)

Date: 2026-11-29. Scope: documentation and API contract only. No application code, dependency, migration, test or OpenAPI JSON was changed. No M1-F verification has been run, and none is claimed.

**Approved decisions** (recorded in `module-1-authentication.md` section 3, `ARCHITECTURE.md` D28–D30, `DATABASE_SCHEMA.md`):
- D1 / D-P2: Oban for asynchronous reset-email delivery. Not installed. Dependency, configuration and migration belong to S1.
- D2 / D-FK1: composite ownership FKs approved in principle, then implemented in S6 (accepted by the owner). Each target requires existing-data validation before migration. Application-level ownership checks remain mandatory.
- D3 / D-P3: production email provider deferred. No provider or credentials selected. Production reset delivery is unavailable.
- D4 / D-R3: a new reset request invalidates earlier unused reset tokens.
- D5 / D-RL1: forgot 5/hour per IP and 3/hour per normalized email, before lookup; reset 20/15 minutes per IP only.
- D6 / D-R4: unusable reset token returns `422 validation_failed`, `{"token": ["is invalid or has expired"]}`.
- D7: API defaults (see `API_SPEC.md` sections 2, 2.1 and 3).
- D8: production forgot route returns `503 service_unavailable` until a provider is approved. It never returns `202` when delivery is unavailable.
- C3: reset validates password policy first, then token.
- C4: device-management endpoints return `404` for foreign, missing and revoked devices. The login claim flow keeps `422`.

**Oban job design (for S1 implementation):** job arguments contain only `user_id`, or `nil` for unknown accounts. No email, token, token hash or link is ever stored in job args. The worker generates the token and stores only its SHA-256 hash. Retries may replace an earlier token, so only the latest valid token works. Exactly-once delivery is not claimed. Retry counts and pruning are S1 decisions. S1 must test that Oban logs and telemetry expose no args or tokens.

**Implementation sequence:** S0 documentation (this entry). S1 Oban foundation. S2 reset context. S3 reset email worker. S4 forgot/reset routes, rate limits and OpenAPI regeneration. S5 `PATCH /api/v1/me`. S6 composite-FK migration (separate authorization). S7 reminder device and device management.

**Blockers and open items:**
- Production email provider (D3): blocks production reset delivery and the production forgot route.
- Composite FK migration (S6): implemented and accepted by the owner, verified on `pingit_test` only. Production migration has not been executed. Per-target existing-data validation is required before each production run.
- Oban installation and migration (S1): implemented and accepted (`db4fb37`); this item is kept for history only.
- Device field list, `PUT` response shape and `DELETE` semantics are approved as documented in `API_SPEC.md` section 3 but are not yet verified by any test.
- Retry counts and Oban pruning settings: S1 decisions.
- OpenAPI regeneration: S4.
- Physical-device tests and a fresh-clone run remain outstanding for Module 1.

## M1-F S1 — Oban foundation (implementation and acceptance fixes, 2026-11-29)

Scope: infrastructure only. No worker, token, email, route, rate limit, queue, Lifeline or composite-FK migration was added.

**Dependency and migration.** `oban` 2.24.2 (`mix.lock`, `{:oban, "~> 2.24"}`). Migration `20261129100001_add_oban_jobs`: `Oban.Migration.up(version: 14)` / `down(version: 1)`. Round trip verified on the throwaway database `pingit_s1_roundtrip_test`: up, rollback one step, up.

**Retention (approved 2026-11-29).**
- Plugin: `Oban.Pruner`, `max_age: 604800` seconds (7 days), set in `config/config.exs`. The deprecated name `Oban.Plugins.Pruner` was replaced. Oban maps it to `Oban.Pruner` at normalisation (`deps/oban/lib/oban/config.ex`, `normalize_plugins`, `rename_plugin`), so the running module is `Oban.Pruner`.
- Eligible states and the timestamp each uses (`deps/oban/lib/oban/engines/basic.ex`, `prune_jobs/3`):

| State | Age measured from |
|---|---|
| `completed` | `scheduled_at` (not completion time) |
| `cancelled` | `cancelled_at` |
| `discarded` | `discarded_at` |

- Never deleted by age: `suspended`, `scheduled`, `available`, `executing`, `retryable`.
- Not a completion-time guarantee: a completed job whose scheduled time is more than 7 days old is deleted on the next pruning pass after it completes. Completion time is not used. Do not describe the retention as "7 days after completion".
- Schedule and limits (Oban defaults, not overridden): pruning every 30 seconds (`deps/oban/lib/oban/pruner.ex`, `interval`), at most 10,000 rows per pass, and only on the Peer leader (`Oban.Peers.Database` in dev and prod). The Pruner's `check_leadership_and_delete_jobs/1` calls `Oban.Engine.prune_jobs/3`.
- Test mode: `testing: :manual` clears plugins, so the Pruner does not run in tests.
- Not claimed: that every job row is deleted seven days after it is created or completed.

**Job argument privacy.** S1 stores job arguments as supplied. It does not enforce the future reset-job restriction. Future reset jobs may carry only `user_id` or `nil`. Raw tokens, token hashes, email addresses and reset links must never be persisted in job arguments. S3 must enforce this in code and tests, for example by overriding the generated `new/2`, which Oban marks overridable (`deps/oban/lib/oban/worker.ex`, `defoverridable`), and by testing every worker module.

**Retry-exhaustion logging (`oban_privacy_test.exs`).**
- `Oban.Repo.transaction/3` retries `Postgrex.Error`, `DBConnection.ConnectionError` and `UndefinedFunctionError` (`deps/oban/lib/oban/errors.ex`, `@retryable_errors`). With `on_exhausted: :log`, it logs `inspect(error)` (`deps/oban/lib/oban/repo.ex`, `exhausted/3`).
- The characterisation test shows that the logged error includes Postgrex constraint `detail` text, which can contain the offending value (for example `Key (email)=(...)`).
- Assessment: the Pruner's delete raises no constraint errors, so this path is low risk for the Pruner. The log is not safe for arbitrary transactions. S1 application code does not use `Oban.Repo.transaction`, so no current path logs such detail. S3 must not add one without review.

**Debug-level Ecto query logging (`oban_privacy_test.exs`).**
- The test repo sets `log: false`. The production repo sets no `log` option, so ecto_sql defaults to `:debug` (`deps/ecto_sql/lib/ecto/adapters/sql.ex`, around line 883).
- Production silences that default only through its Logger level, `config :logger, level: :info` (`config/prod.exs`).
- Characterisation: one query run with `log: :debug` writes its bound parameters to the log, including job arguments. Debug query logging must stay off in production. Enabling `:debug` globally, or per repo, would expose job arguments.
- The test lowers the global Logger level to `:debug` for that module only and restores it on exit. A process-level override does not work here, because the test config's global `:warning` level filters messages first.

**Configuration and production.**
- Production mailer: `PingitServer.Mailer.Unavailable` (fail-closed; no provider approved, D3). Config inspection confirms no Local adapter; no production boot was performed.
- Production boot requires `DATABASE_URL` and `SECRET_KEY_BASE` (`config/runtime.exs`). Not verified with a boot.

**Tests added or revised in the acceptance fixes.**
- `test/pingit_server/mailer_oban_config_test.exs`: asserts the normalised Oban configuration (`Oban.Config.new/1`). Dev and prod run `[{Oban.Pruner, [max_age: 604800]}]`. Test is manual with no plugins. The source file must not name `Oban.Plugins.Pruner`.
- `test/pingit_server/oban_retention_test.exs`: the state and timestamp table above, run through `Oban.Engine.prune_jobs/3`. This function is `@doc false`. The coupling is accepted because oban is pinned to `~> 2.24`; any upgrade must re-run this file.
- `test/pingit_server/oban_privacy_test.exs`: the two characterisation tests above, plus a positive control and a negative control for query logging.

**Outstanding for S3 planning (not implemented in S1).**
- No queue is configured, so jobs inserted in dev or prod would not run.
- Lifeline is not configured, so jobs stuck in `executing` after a crash are never rescued.
- Retry counts and worker-specific policies are not decided.
- The argument-enforcement tests are not written.
- The throwaway databases `pingit_s1_roundtrip_test` and `pingit_b2_roundtrip` still exist; removing them needs owner approval.

## M1-F S2 — password-reset context: verification notes and outstanding issues

Scope: `Accounts.create_password_reset_token/2`, `Accounts.reset_password/2`, `User.password_reset_changeset/2`, the stale-authentication check in `Accounts.issue_session/2`, and the partial unique index migration `20261129100002`.

**Fault-injection trigger (`reset_rollback_test.exs`).** The test creates a `BEFORE UPDATE` trigger and its function on `user_tokens` to make session revocation fail after the password update. Both are created inside the test's sandbox transaction, so PostgreSQL's transactional DDL discards them at sandbox rollback, including when the test fails. Verified after a passing run: `pingit_test` and `pingit_concurrency_test` each contain zero non-internal triggers and zero test functions (`test_fail%`, `pingit_concurrency_gate%`). The failure-path cleanup is argued from sandbox semantics, not tested by forcing a failure during cleanup.

**Concurrency pool size.** Configured, not merely documented: `config/test.exs` reads `TEST_DB_POOL_SIZE` (default `schedulers × 2`). The CI concurrency job sets it to 44 (`.github/workflows/ci.yml`). Both concurrency test modules check the pool size and fail with a clear message if it is too small. Local reproduction:

    TEST_DB_POOL_SIZE=44 POSTGRES_TEST_DB=pingit_concurrency_test mix test --only concurrency --warnings-as-errors

**Clock.** Reset-token expiry uses the database clock. `create_password_reset_token/2` sets `expires_at` to `(now() AT TIME ZONE 'UTC') + 1 hour`. `reset_password/2` accepts only rows with `expires_at > (now() AT TIME ZONE 'UTC')`. The columns are `timestamp without time zone` (verified in `information_schema`), so the UTC conversion matches. `now()` is the transaction start time, so expiry is judged at the start of the reset transaction. The difference is milliseconds and consistent between creation and consumption. Revocation timestamps (`revoked_at`) still come from the application clock. This is a minor inconsistency to tidy later, not a correctness defect.

**Verification (S2 final, current on-disk code).** Full suite with warnings as errors: 389 passed, 8 excluded. Concurrency on `pingit_concurrency_test`: 8 passed. Rollback test alone: 1 passed. Dialyzer (dev): 0 errors. Format check: exit 0. Credo: no issues. OpenAPI drift check: exit 0 (earlier in S2).

**Outstanding issue: DaisyUI lock mismatch (separate from S2, not fixed).** Mix sometimes reports `Unchecked dependencies ... daisyui ... lock mismatch` on a cold start, even when `mix.lock` and the checkout agree. It recurred at least four times during S2 (focused run, full suite twice, Credo), and every run passed on retry. No dependency state was changed to work around it. Cause, from the M1-C6 record: `System.cmd("git", ...)` from a fresh BEAM intermittently returns empty output. Still unexplained for this machine. Action needed: make the cold start deterministic (for example, run `mix deps.loadpaths` once before tests, or investigate the Git probe), and verify on Linux CI, where it has not been observed. Owner to decide priority.

## M1-F S3 — password-reset email delivery (implemented 2026-11-29)

Scope: the Oban worker, its enqueue function, the reset-email builder, mailer delivery detection, boot validation, Oban queue and Lifeline configuration, and minimal Accounts helpers. No HTTP route, OpenAPI change, mobile screen, production provider, or migration.

**Implementation.**
- `PingitServer.Accounts.PasswordResetWorker` (queue `:password_reset`, `max_attempts: 5`, `timeout/1` = 2 minutes). Uniqueness: `period: :infinity, fields: [:worker, :args], keys: [:user_id], states: :incomplete`.
- Job arguments are `%{"user_id" => uuid | nil}` only. The recipient is read from the database. A `nil` job performs no lookup and sends nothing.
- Flow for a known user: check out one connection; `pg_try_advisory_lock(hashtextextended('password_reset:' || user_id, 0))`; if not acquired, return `{:snooze, 20}` without creating a token. If acquired: create the token (`Accounts.create_password_reset_token/2`), send the email, release the lock in `after`, and return the connection.
- Every failed attempt revokes exactly its own token (`Accounts.revoke_reset_token/1`, matched by hash).
- `PingitServer.Accounts.PasswordResetEmail`: plain text, token for manual entry, one-hour expiry stated, no URL, sender from `:mail_from` (unset in dev and production; test value `noreply@example.test`).
- `PingitServer.Mailer.delivery_mode/0` and `configured?/0`: `:local`, `:test`, `:provider` or `:unavailable`. A provider is `:provider` only when `validate_config/1` passes and a sender is set. `assert_boot_config!/0` runs at startup and fails only when a provider is selected but misconfigured. An absent provider lets the application boot. Error text never includes configuration values.
- `PasswordResetWorker.enqueue/2` returns `{:ok, :enqueued}` or `{:ok, :coalesced}`. Coalescing is expected behaviour, detected from `conflict?`.

**Failure classification.**

| Outcome | Worker return | Token |
|---|---|---|
| Provider unavailable (`Unavailable`) | `{:cancel, :provider_not_configured}` | revoked |
| Sender missing (`:from_not_set`) | `{:cancel, :sender_not_configured}` | revoked |
| Adapter configuration invalid (`ArgumentError`) | `{:cancel, :adapter_misconfigured}` | revoked |
| Any other provider error or exception | `{:error, :delivery_failed}` (retried) | revoked |
| Revocation fails | `{:error, :revoke_failed}` (retried) | not revoked; retry creates a newer one |
| Database unavailable | `{:error, :database_unavailable}` (retried) | none created |
| Unknown user | `{:cancel, :user_not_found}` | none |
| Malformed arguments | `{:cancel, :invalid_arguments}` | none |

Provider error terms and exception messages are discarded, never inspected, returned, logged, or persisted. Persisted Oban errors therefore hold only these atoms. Retry exhaustion: the final attempt revokes its token before returning the error.

**Oban and Lifeline.** Queue `password_reset: 2`. `{Oban.Lifeline, rescue_after: {10, :minutes}}` (the deprecated name `Oban.Plugins.Lifeline` is not used). `rescue_after` is far longer than the 2-minute timeout, so a live execution is not rescued.

**Verified dependency behaviour (installed versions: Oban 2.24.2, Ecto SQL 3.14.0, Postgrex 0.23.0, Swoosh 1.30.0, PostgreSQL 18.7).**
- Insert-time uniqueness uses `pg_try_advisory_xact_lock` **only when the Oban instance runs with `testing: :disabled`**. The `:manual` test mode returns `:ok` without locking (`deps/oban/lib/oban/engines/basic.ex`, `acquire_lock/2`). The default test instance therefore cannot exercise insert-time serialization. The race test uses a dedicated `:disabled` instance without queues or plugins.
- Snooze, completion and discard all update only rows still in `executing` with a matching `attempted_at` (`ack_query/2`). Snooze decrements `attempt`, so snoozes consume no attempts.
- Session advisory locks survive `COMMIT` and are released when the holding session ends (verified read-only with three psql sessions against PostgreSQL 18.7).
- Swoosh delivery telemetry metadata contains the email and the adapter configuration (`deps/swoosh/lib/swoosh/mailer.ex`). No handler is attached (tested), and any future telemetry integration must redact `email`, `config`, `result` and `error`.

**Tests executed and results.**
- Full sandboxed suite, `mix test --warnings-as-errors`: **421 passed, 0 failures, 14 excluded** (concurrency).
- Concurrency suite, `TEST_DB_POOL_SIZE=44 POSTGRES_TEST_DB=pingit_concurrency_test mix test --only concurrency --warnings-as-errors`: **14 passed, 0 failures** (4 earlier login and registration races, 4 S2 reset races, 6 S3).
- S3 concurrency cases: simultaneous insert (4 requests → 1 enqueued, 3 coalesced, on the `:disabled` instance); lock contention snoozes with no token, and succeeds after release; a different user is not blocked; a slow provider holds one user's lock, the same user snoozes, another user proceeds, and the blocked send completes with one token; a killed lock holder releases the lock through connection close; an exception releases the lock and leaves no token.
- Format (`mix format --check-formatted`): exit 0. Credo (`mix credo`): "found no issues". Dialyzer (dev): 0 errors. OpenAPI drift check: exit 0.
- Not separately rerun after the last format-only change: the full suite (its last run preceded a formatting-only change to one test file).

**Residual delivery risks (owner-approved; documented, not eliminated).**
- At-least-once delivery. If a provider accepts an email and the worker loses the response, a retry sends another email with a newer token. The earlier link then fails. Exactly-once is not claimed.
- Lost PostgreSQL session during an in-flight send. The advisory lock ends with the session, so another execution may create a newer token while an older email is still being sent. The older link may then be invalid. No token is exposed.
- A crash on the final attempt, before revocation, leaves one unused token valid until its one-hour expiry.
- Oban's stored `errors` hold only the returned atoms (verified by construction and return-value tests). The tests did not inspect a persisted `oban_jobs.errors` row after a real failed run.

**Owner-supplied configuration still required.**
- `:pingit_server, :mail_from`: the production sender (no domain exists in the repository). Unset means delivery fails with `:sender_not_configured`. Development also needs a sender for the mailbox.
- A production provider (none selected, per D3). Until then the forgot route (S4) must return 503 when `Mailer.configured?/0` is false.

**Acceptance audit corrections (2026-11-29).** Verified by a second, independent pass:
- **Timeout.** The earlier text said the 30-second provider timeout was enforced by the adapter or client. That was not true: Swoosh enforces no timeout (`deps/swoosh/lib/swoosh/mailer.ex` contains none), and the only other bound is Req's 15-second socket `receive_timeout` in the production API client. The worker now bounds every send at 30 seconds with a linked task that is shut down on expiry (`PasswordResetWorker.deliver_message/1`). A timeout returns `{:error, :delivery_timeout}` and revokes the attempt's token. The two-minute Oban worker timeout still applies to the whole job. Tested by a controlled blocking adapter with a short bound.
- **ArgumentError.** Only a failed adapter-configuration check is permanent. The worker runs `Mailer.adapter_config_valid?/0` (the adapter's own `validate_config/1`, reporting pass or fail only) first, and maps only that failure to `:adapter_misconfigured`. Any other `ArgumentError` is `{:error, :delivery_failed}`, which is retryable. Tested with an unrelated `ArgumentError` from the adapter.
- **Persisted Oban errors.** Verified through the real executor (`test/pingit_server/accounts/password_reset_executor_test.exs`, dedicated `testing: :disabled` instance with one queue and a leader for staging). A failed attempt is persisted as Oban records it, and no sentinel appears in `errors`, `args`, `meta` or `tags`, or in captured logs. Persisted values contain only the safe atom `delivery_failed`.
- **Final attempt.** Verified through the real executor, with the stager moving each retry: five attempts are recorded, the job ends `discarded`, five tokens were created, and all five are revoked.
- **Startup.** Scenario A (no provider) passes the start path, and the mailer reports `:unavailable`. Scenario B (provider misconfigured) raises from `PingitServer.Application.start/2` before any supervisor is created, and the message contains no configuration or sender values. Both tested with the real start function.
- **Defect found and fixed during the audit.** The bound read a configuration key that a test had restored to `nil`, so `Task.yield/2` received `nil` and the failure was misreported as `:database_unavailable`. The fix uses the default for an unset or `nil` value, and tests restore environment keys by deleting them when they were unset.
- **Finding, not fixed:** Oban records raised exceptions in full (`Exception.format`, `deps/oban/lib/oban/job.ex` `format_attempt/1`). The worker converts every exception it catches to an atom, so none reaches Oban. An exception that escapes the worker would be recorded, but none is expected.

**Final acceptance checks (2026-11-29).**
- **Fresh startup without a provider.** `test/pingit_server/fresh_startup_test.exs` (tag `:fresh_startup`, excluded from the default run; `mix test --only fresh_startup`). It stops the running application, calls the real `PingitServer.Application.start/2`, and verifies a fresh supervisor is registered, Oban and the repo are alive, the mailer reports `:unavailable`, and no credential or sender value is logged. It then stops that supervisor and restarts the application. It runs with a small repo pool, because the stopped pool's connections were still closing and exhausted PostgreSQL's `max_connections` (100) when the full-size pool started. **This is a fresh supervision tree in the test environment, not a production release boot.** A production boot still needs `DATABASE_URL` and `SECRET_KEY_BASE` and is not verified.
- **Unexpected exceptions, exits and throws through the real executor.** Before the fix, an `exit` or a `throw` raised by the send escaped the worker's `rescue`. Oban recorded the full reason, so the persisted `oban_jobs.errors` held the raw token, the address, the body and the credential (verified by the failing regression run). The worker now catches exits, throws and exceptions at each boundary it controls, so only fixed atoms leave it. An exception was already safe, because the rescue caught it. `test/pingit_server/accounts/password_reset_executor_test.exs` covers all three through the real executor: the job is `retryable`, the safe atom is recorded, and no sentinel appears in persisted fields or logs.

**Not verified.** Real provider behaviour and error classification. A production release boot. GitHub Actions.

## M1-F S4 — password-reset HTTP integration (implemented 2026-11-29)

Routes (both public, `security: []`): `POST /api/v1/auth/password/forgot` and `POST /api/v1/auth/password/reset`.

**Forgot order (fixed).** (1) validate the email (missing, non-string or malformed returns 422 keyed by `email`); (2) apply the forgot IP limit (5 per hour) and the per-email limit (3 per hour, HMAC of the normalized email, never the plaintext), returning 429 with integer `Retry-After`, or 503 fail-closed when the limiter is unavailable; (3) 503 when `Mailer.configured?/0` is false, before any lookup; (4) look up the account (`Accounts.find_user_id_by_email/1`, the same normalization and validity rule as `authenticate/2`); an unknown account enqueues the nil-user job; (5) `PasswordResetWorker.enqueue/2`, where a coalesced enqueue is success; (6) 202 `{"status":"accepted"}`, identical for known and unknown accounts. Enqueue failure is 503 with no detail.

**Why the forgot limits run in the controller, not the router.** The approved order validates before limiting. A router pipeline runs before any controller code, so it could not validate first. `PingitServerWeb.Plugs.RateLimit.consume/3` is called by the controller after validation. The reset limit stays a router pipeline, because it needs no validation first.

**Reset.** `Accounts.reset_password/2` performs every check and change; the controller only reads `token` and `password` and ignores every other key. 204 with no body on success. An invalid, expired, reused or revoked token returns the same 422 `details: {"token": ["is invalid or has expired"]}`. A password that fails the policy returns 422 keyed by `password`. Reset works while the mailer is unavailable, and has no 503 for that condition.

**Rate limits (approved; process-local).** `forgot_ip` 5 per 3600 s, `forgot_email` 3 per 3600 s, `reset_ip` 20 per 900 s. The limiter is per node and lost on restart, so limits are not global across instances. This is accepted until multi-instance deployment and must be revisited before then. No shared store, dependency or migration was added.

**Fallback.** Added `{:error, :invalid_token}` (generic 422), `{:error, :invalid_password, changeset}` (422 keyed by `password`), and `{:error, :mailer_unavailable | :enqueue_failed}` (generic 503). Before this, the first two fell through to a function-clause crash.

**Enumeration.** Known and unknown forgot requests return the same status and body, and perform the same lookup and enqueue pattern. Timing is structurally similar but **not proven equal**. Global conditions (mailer, enqueue, limiter) cannot depend on account existence. No email, user identifier, token or job detail appears in responses or logs.

**OpenAPI.** Two new paths, `ForgotPasswordRequest`, `ResetPasswordRequest` and `ForgotAccepted`. The 1024-UTF-8-byte password limit is described in words, not as `maxLength`, because JSON Schema counts characters rather than UTF-8 bytes. `shared/openapi/openapi.json` was regenerated with `mix openapi.export`.

**Verification (executed).** Full sandboxed suite with warnings as errors: 459 passed, 20 excluded. Concurrency suite on `pingit_concurrency_test` with `TEST_DB_POOL_SIZE=44`: 19 passed. Fresh-startup test alone: 1 passed. Format check, Credo ("found no issues", 497 modules and functions), Dialyzer (0 errors) and `mix openapi.export --check` all passed. No test-only trigger or function remains in either test database.

**Limitations.** The concurrency race for forgot is covered at the worker and limiter levels, not by an HTTP-level race test. Timing equivalence is not proven. The limiter is process-local. The DaisyUI cold-start retry was used where it occurred, with no dependency change. The DaisyUI cold-start issue recurred in earlier steps and was handled by retry only, without dependency changes.

## M1-F S5 — profile update `PATCH /api/v1/me` (implemented and accepted by the owner)

**Status: implemented and accepted.** At the time of S5 acceptance, S6 and S7 remained pending. Module 1 is not complete.

**Behaviour.**
- Allowed fields: `display_name`, `timezone`, `locale`. They use the same rules as registration: at most 100 graphemes for `display_name`, control characters rejected, IANA time-zone validation, and `en` as the only supported locale.
- Restricted fields (`settings`, `email`, `user_id`, `hashed_password`, `confirmed_at`, `reminder_device_id`) and any other unknown field are rejected with `422 validation_failed` (owner-approved), and nothing is changed.
- An empty body returns `200` with the current user and performs no database write.
- A valid update returns `200` with the `{"user": …}` envelope.
- A request without valid authentication, or failing the device check, returns the generic `401`.
- The response contains only the six user fields. `hashed_password` and `settings` are never returned.

**Implementation.** `User.profile_changeset/2` (restricted and unknown keys are compared with fixed lists, never converted to atoms); `Accounts.update_profile/2`; `MeController.update/2`; route `patch "/me"` in the existing `:authenticated` and `:device_checked` scope; OpenAPI `patch` operation and `ProfileUpdateRequest` schema; `shared/openapi/openapi.json` regenerated.

**Verification (as reported).**
- Full sandboxed suite with warnings as errors: 472 passed, 21 excluded.
- Credo: no issues.
- Dialyzer: 0 errors.
- Format check and `mix openapi.export --check`: passed.
- The concurrency suite and the fresh-startup suite were not run for this slice.

**Known issue (unresolved).** The DaisyUI dependency lock mismatch recurred during this slice in both the dev and test environments. Retrying cleared it. No dependency was changed, and `mix deps.get` was not run. The root cause remains unestablished.

## M1-F S6 — composite device-ownership constraints (implemented and accepted by the owner)

**Status: implemented and accepted by the owner. Verified on the local test databases only. Production migration has not been executed.** S7 remains pending. Module 1 is not complete.

**Behaviour.**
- A reminder device must belong to the user who designates it: `users(id, reminder_device_id)` references `devices(user_id, id)` with `ON DELETE SET NULL (reminder_device_id)` (constraint `users_reminder_device_owner_fkey`).
- A session token's device must belong to the same user: `user_tokens(user_id, device_id)` references `devices(user_id, id)` with `ON DELETE CASCADE` (constraint `user_tokens_device_owner_fkey`).
- Deleting a user removes its devices and device-bound tokens. Deleting a reminder device clears only the reminder designation, and removes tokens bound to that device.
- Device claims: an insert with `ON CONFLICT DO NOTHING` (no conflict target) absorbs any unique conflict. The claim then reads the row back. If no row exists, the claim is refused with `:device_unavailable`. A revoked device or a platform mismatch is refused as before.

**Migrations.**
- `20261130100001_add_device_owner_indexes_concurrently`: plain unique index `devices_user_id_id_index` on `(user_id, id)`, and `users_reminder_device_id_index`. Created `CONCURRENTLY`, with `@disable_ddl_transaction true`. Migration coordination stays enabled through `migration_lock: :pg_advisory_lock` in `config/config.exs`. `@disable_migration_lock` is not used.
- `20261130100002_add_device_owner_composite_constraints_not_valid`: adds both composite foreign keys as `NOT VALID`, so new and updated rows are checked immediately and existing rows are not yet validated.
- `20261130100003_validate_device_owner_composite_constraints`: validates both constraints, then drops `users_reminder_device_id_fkey` and `user_tokens_device_id_fkey`. The drops use no `IF EXISTS`.
- Rollback: the `down/0` functions of migrations 2 and 3 deliberately raise. Automatic rollback is unsupported. Reversal requires a separately reviewed and explicitly authorized manual plan (`DATABASE_SCHEMA.md`, M1-F ownership constraints).

**Changesets.** `User.server_changeset/2` and `UserToken.server_changeset/2` keep the default foreign-key declarations and add the explicit composite constraint names, so cross-user references return changeset errors.

**Verification (local test databases only).**
- Focused ownership tests on `pingit_test` (`device_owner_constraints_test.exs`): 6 passed. The database-level tests assert SQLSTATE `23503` and the exact constraint names.
- Full backend suite on `pingit_test` with warnings as errors: 478 passed, 21 excluded.
- Full concurrency selection on `pingit_concurrency_test` with `TEST_DB_POOL_SIZE=44`: 20 passed, 479 excluded.
- Targeted reproduction of the same-user, same-device race (`concurrency_test.exs:308`), seeds 101–110: 10 of 10 passed.
- Format check, development compile with warnings as errors, Credo (no issues), Dialyzer (0 errors) and `mix openapi.export --check` (up to date): all passed.

**Earlier findings, recorded for history.** The first run of the concurrency suite failed once at `concurrency_test.exs:308` with an unhandled `Ecto.ConstraintError` on `devices_user_id_id_index`. The cause was the claim insert's arbiter-only `ON CONFLICT (id)` clause, which does not absorb a conflict on the new composite index. The correction is in `devices.ex`. One of the later reruns in this session (iteration 7, seed 107) produced no output. The log cannot show its cause, and the run was not retried with different settings. The cause is unconfirmed. The same seed passed in a later run.

**Limitations and remaining work.**
- Production PostgreSQL version: the owner confirmed PostgreSQL 15 or later, which the column-list `SET NULL` requires. This confirmation is not a migration run.
- Production and every other non-test database: migrations 1–3 have not been executed. Each target needs existing-data validation before migration 2, and separate authorization.
- The DaisyUI dependency lock mismatch recurred during these runs and is not resolved. Its root cause is unestablished.
- The two-user claim race in `concurrency_test.exs` is not affected by the composite index, because the two claims carry different `user_id` values. The same-user race is the test at line 308.

## M1-F S7 — reminder device and device management (verified; owner acceptance pending)

**Status: implemented and verified on the local test database (`pingit_test` and `pingit_concurrency_test`). Committed as `fe917929fee2bf41f5cd388a9671a506cf1d6918` (local; not on origin at the last fetch). Owner acceptance pending. Module 1 is not complete: the completion review (G) and the physical-device checks are outstanding.**

**Behaviour.**
- `GET /api/v1/devices`: the caller's active devices only, newest first. Revoked and foreign devices are excluded.
- `GET /api/v1/devices/{id}`, `PUT /api/v1/devices/{id}`, `DELETE /api/v1/devices/{id}`: foreign, missing, revoked and malformed ids return the same `404 not_found`, with identical bodies for each method.
- `PUT /api/v1/devices/{id}`: update-only. All three of `app_version`, `os_version` and `model` are required. Any other key, including `id`, `platform`, `push_token`, `capabilities`, `last_seen_at` or `user_id`, is refused with `422`, and nothing changes. There is no device create route; creation stays in the login claim flow.
- `DELETE /api/v1/devices/{id}`: soft-revokes the device, revokes its session tokens, and clears the user's reminder designation if it points at this device. All three happen in one transaction. Returns `204`.
- `PUT /api/v1/me/reminder-device` with `{device_id}`: designates an active device of the caller. A foreign, missing or revoked device returns `404`. A missing, null, malformed or extra key returns `422`.

**Concurrency and locking.** Designation, revocation and `issue_session/2` take the user row first, then the device row, then the token rows. `update_metadata/3` takes only the device row. The lock order is therefore consistent, and the metadata path cannot deadlock with the others. A revoked device cannot be reactivated by login (`claim_for_user/2` refuses it), cannot authenticate (`find_active_session/1` joins on `revoked_at IS NULL`), and cannot be designated.

**Code.** `server/lib/pingit_server/devices.ex` (`list_active/1`, `get_active/2`, `update_metadata/3`, `revoke_device/2`, `designate_reminder_device/2`), `server/lib/pingit_server_web/controllers/device_controller.ex`, `device_json.ex`, `me_controller.ex` (`reminder_device/2`), the S7 routes in `router.ex`, the S7 clause in `fallback_controller.ex`, and the OpenAPI operations and schemas in `api_spec.ex`.

**Verification run (2026-12-05).** Environment: Docker Postgres 18 (`pingit-postgres`, healthy), `.env` loaded into each command's environment with values not printed, Windows, Elixir 1.20.5 / OTP 29. Each command was re-run on the known intermittent `daisyui` lock-check message, as recorded above.

Commands:
```
MIX_ENV=test mix test --only concurrency
MIX_ENV=test mix test --only concurrency --trace        (test-name confirmation)
MIX_ENV=test mix test test/pingit_server/devices_management_test.exs \
  test/pingit_server/devices_rollback_test.exs \
  test/pingit_server_web/controllers/device_controller_test.exs \
  test/pingit_server_web/controllers/reminder_device_test.exs
MIX_ENV=test mix format --check-formatted <the 12 files below>
```

Results:
- Concurrency selection: **23 passed, 0 failed, 693 excluded** (excluded by the `:concurrency` selection, not skipped). The 23 include the three S7 race tests, each confirmed by name in the `--trace` output:
  - `designating and revoking one device at once cannot leave a revoked device designated`
  - `login and reminder-device designation at once complete without deadlock`
  - `login and device revocation at once leave the device revoked with no usable session` (added in this round)
- Four S7 files: **43 passed, 0 failed, 0 excluded** (`devices_management_test` 17, `devices_rollback_test` 3, `device_controller_test` 19, `reminder_device_test` 4).
- Formatting: `mix format --check-formatted` passed (exit 0) on the 12 S7-related files: `devices.ex`, `device_controller.ex`, `device_json.ex`, `me_controller.ex`, `fallback_controller.ex`, `router.ex`, `api_spec.ex`, `concurrency_test.exs`, `devices_management_test.exs`, `devices_rollback_test.exs`, `device_controller_test.exs`, `reminder_device_test.exs`.
- Failures: none.

**Review conclusion (read-only code review, 2026-12-05).** S7 meets its documented acceptance criteria in `module-1-authentication.md` §17 S7 and §18: atomic ownership checks, device listing, update-only metadata, revocation that clears the designation, identical `404` for foreign, missing and revoked devices, rollback on failure, and BOLA coverage. No Critical or High findings.

Findings:
- **Medium (addressed):** login versus revocation had no dedicated concurrency test. The test is now present and passes.
- **Low (open):**
  - `devices.ex` `claim_for_user/2` → `refresh/3`: the login refresh updates device metadata without the device row lock that `update_metadata/3` takes. A concurrent metadata update can be overwritten silently (last write wins). No authorization impact.
  - `devices.ex` `parse_device_id/1`: a malformed `device_id` in `PUT /me/reminder-device` returns `422`, while a malformed path id returns `404`. This is documented and does not reveal ownership.
  - `devices.ex` `revoke_locked/2`: the device update's `WHERE` clause has no `user_id` predicate, and the `lock_user/1` result is unchecked. Both are safe today because the row was locked through an owner-filtered query first. This is a defence-in-depth gap.
  - `accounts/user.ex` `server_changeset/2`: designation requires `email`, `hashed_password`, `display_name` and `timezone` to be present on the user row, and the changeset casts a broader field set. Not reachable from request parameters.

**Not verified in this run.** The `api_contract_test.exs` section "device management (M1-F S7)" was not part of the verification commands above. It is uncommitted and should be run before the commit.

**Remaining before owner acceptance.** Commit S7 separately from the reminder and interpretation work. Run the `api_contract_test.exs` S7 section. Record the owner's acceptance. Run the Module 1 completion review (G) and the physical-device checks.

## Module 1 committed-state and working-tree test results (reconciled 2026-12-05)

These results were run in this session. Earlier entries in this record remain as recorded at the time.

- **Full suite, committed HEAD `fe917929fee2bf41f5cd388a9671a506cf1d6918`:** `MIX_ENV=test mix test --warnings-as-errors` in a scratch copy of the index (sources checked against HEAD): **526 passed, 0 failed, 24 excluded.**
- **Concurrency selection, committed HEAD:** `MIX_ENV=test mix test --only concurrency`: **23 passed, 527 excluded.**
- **Full suite, working tree (uncommitted; includes Module 2 and Module 4 code):** `MIX_ENV=test mix test --warnings-as-errors`: **691 passed, 1 failed, 24 excluded.** The failure is `test/pingit_server/interpretation/date_time_test.exs:181`. Its fixture time `2026-12-04T10:00:00+01:00` has passed, so the real-clock service correctly returns a past-time clarification. It is a Module 4 test defect, not a Module 1 failure. It has not been fixed.
- **Fresh-startup test, working tree:** `MIX_ENV=test mix test --only fresh_startup test/pingit_server/fresh_startup_test.exs`: **1 passed.**
- **M1-F S6 full suite (recorded earlier, above):** 478 passed, 21 excluded.

**Not run:** the mobile suite; Dialyzer and Credo on the committed state in this session (Dialyzer was recorded under M1-C6); GitHub Actions; the fresh-clone check (E1).
