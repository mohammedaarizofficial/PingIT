# Module 1 record

Implementation record for Module 1 (Authentication). Each step records real results. Nothing here is claimed beyond what was run.

## B1 — Argon2id dependency and configuration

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

### Not verified
- GitHub Actions CI. The Linux container run above is a local substitute, not the CI workflow. The branch has no upstream, so no CI run exists for it.
- Windows checkouts are CRLF while the index is LF. `mix format --check-formatted` therefore fails on a Windows working tree. This is an environment artifact; a `.gitattributes` decision is pending owner approval.
- Benchmark of the production parameters.
- Physical-device testing: not applicable to B1.
