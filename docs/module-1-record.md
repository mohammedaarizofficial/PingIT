# Module 1 record

Implementation record for Module 1 (Authentication). Each step records real results. Nothing here is claimed beyond what was run.

Labels: this record uses the canonical task labels (M1-B1, M1-B2, M1-C0, M1-C1, M1-C2, M1-C4, M1-C5, M1-C6, M1-F, M1-D/E). Legacy "B1", "B2" and "task C" are mapped in `docs/development-plan.md`, section "Canonical task labels and legacy mapping".

**Recorded so far:** M1-B1 and M1-B2 (below) have recorded verification. M1-C0 (CI-1 Credo) and M1-C1 (contexts, tokens, sessions) are committed as `93c9a64` and present on `origin/feature/module-1-backend-b1`. M1-C2 (HTTP authentication endpoints) is committed locally as `c45e6a6`, not pushed. **No verification run for M1-C0, M1-C1 or M1-C2 is recorded in this file**, and no owner acceptance of M1-C1 or M1-C2 is recorded. Their records are to be added here. The M1-C2 endpoints must not be treated as safe for public exposure until M1-C4 (rate limiting) is implemented and verified.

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
- **M3 (M1-C1/M1-C2/M1-F; legacy: task C):** nothing in the database ensures that `reminder_device_id` or `user_tokens.device_id` belongs to the same user. Ownership checks belong to the endpoints (section 5.5). A composite foreign key is an option to decide. Not closed in this record.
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

## M1-C6 — Backend engineering verification

Status: implemented and verified locally on Windows (Elixir 1.20.5, OTP 29.1). **Not yet run on GitHub Actions** (branch not pushed with these changes). E1 (fresh clone) is **BLOCKED**; E8 and E9 are not marked complete.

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
