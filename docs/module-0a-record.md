# Module 0A — Application Foundation: implementation record

Follows `docs/module-template.md`. Status and results below are what was actually run, not expectations.

**Module name and number:** Module 0A — Application Foundation (part of Module 0 in `docs/development-plan.md`).
**Branch:** `feat/module-0-foundation` (created from `main`, uncommitted at time of writing).
**Completion status:** Implemented and verified locally. Not committed, not reviewed by the owner, not run on GitHub Actions. **Update 2026-11-27:** the proof-of-concept formerly planned as 0B no longer belongs to Module 0: geofencing moved to the Location Feasibility Gate immediately before Module 7, and time-notification device testing moved to Module 3. Module 0 stays open until its remaining acceptance items are closed (see Acceptance verification and `development-plan.md`).

## Objective
A working development baseline on both sides: a liveness endpoint, a mobile app that calls it through configurable configuration, and a CI workflow for formatting, compile, type-check, lint and unit tests.

## Existing functionality and relevant files
- Phoenix app `pingit_server` (generated skeleton, `PageController` home page, error pages). Postgres via `infrastructure/compose.yaml`.
- `.env` loading via `infrastructure/load-env.ps1`; `.env.example` at the repo root.

## Scope
- Backend: `GET /api/health`, its ConnCase test, `PHX_BIND_IP` dev opt-in for LAN access.
- Mobile: Expo SDK 58 TypeScript app in `mobile/` with one diagnostic screen, API client, central config, Jest + React Native Testing Library.
- CI: `.github/workflows/ci.yml` (backend and mobile jobs).

## Out of scope
Authentication, reminders, AI, households, geofencing, background location, notifications, the iOS PoC (geofencing is now the gate before Module 7; notification testing is in Module 3), OpenAPI generation, deployment, signing, TestFlight, Redis/Kafka.

## API contract
`GET /api/health` → `200 application/json` `{"status": "ok", "service": "PingIT"}`. Documented in `docs/API_SPEC.md` ("Infrastructure endpoint"). It is the one deliberate exception to the `/api/v1` base path.

## Frontend implementation (mobile/)
- Entry `App.tsx` → `src/screens/HomeScreen.tsx` (diagnostic screen: title, "Test backend connection" button, loading state, success/error message).
- `src/services/api.ts`: `getHealth()` calls `${origin}/api/health`, 8-second timeout covering fetch and body parse, maps failures to `config | network | http | invalid_response`.
- `src/config/env.ts`: the only reader of `EXPO_PUBLIC_API_BASE_URL`. Requires an origin only (http/https, host, no path, query or fragment); no production or localhost default.
- `src/types/api.ts`: `HealthResponse` type.

## Backend implementation (server/)
- `router.ex`: `/api` scope, `:api` pipeline, `get "/health", HealthController, :show`.
- `controllers/health_controller.ex` + `health_json.ex`: no database access, returns only the two keys.
- `config/runtime.exs`: `PHX_BIND_IP` read only in the dev block; invalid values raise (strict IP parsing). Reconciled 2026-11-27: `config/dev.exs` binds `127.0.0.1` by default again. Temporary LAN access is `$env:PHX_BIND_IP="0.0.0.0"` in one PowerShell session; see `server/README.md`.

## Database changes
None. No migrations added.

## Security and privacy
- Health endpoint returns no environment, version, host or credential data.
- No secrets committed. CI uses a throwaway Postgres password only inside the CI service container.
- No location data handled. No logging of the API base URL or response payloads in the mobile client.
- `.env` and `mobile/.env` are git-ignored (root `.gitignore` line 5).

## Error and edge-case handling
- Mobile: missing or invalid base URL shows a configuration error; network failure, non-200, invalid JSON and body that does not match the contract each show a readable message; a stalled response body times out after 8 seconds; the screen does not update state after unmount.
- Backend: unknown routes use the existing `ErrorJSON` handling; `PHX_BIND_IP` invalid value raises at config load.

## Testing plan and actual results
| Check | Command | Result |
|---|---|---|
| Backend format | `mix format --check-formatted` (in `server/`) | Passed (exit 0) |
| Backend tests | `mix test` | 7 tests, 0 failures (includes 2 health tests) |
| Backend precommit | `mix precommit` | Exit 0 (earlier run, before final edits to config) |
| Live health | `curl -i http://127.0.0.1:4000/api/health` against the already-running dev server | `200 OK`, `application/json; charset=utf-8`, `{"status":"ok","service":"PingIT"}` |
| PHX_BIND_IP | `mix run --no-start` with and without the variable, and with an invalid value | `0.0.0.0` keeps port 4000 (and a custom `PORT`); invalid value raises; unset stayed `127.0.0.1` at that time. **No longer true:** see acceptance verification below |
| Mobile typecheck | `npm run typecheck` | Passed (exit 0) |
| Mobile lint | `npm run lint` (`expo lint`) | Passed (exit 0) |
| Mobile tests | `npm test` | 3 suites, 21 tests, all passed |
| Expo health | `npx expo-doctor` | 20/20 checks passed |
| iOS bundle | `npx expo export --platform ios` (run by the mobile agent before the final fixes) | Bundled successfully (599 modules) |
| CI workflow | YAML parsed locally | Valid. **Not executed on GitHub.** |

**Not tested:** physical iPhone (none of the device checks were performed); the CI workflow on GitHub; `mix deps.get` from a clean clone.

## Files expected to change / changed
Created: `.github/workflows/ci.yml`, `mobile/` (whole app), `server/lib/pingit_server_web/controllers/health_controller.ex`, `health_json.ex`, `server/test/pingit_server_web/controllers/health_controller_test.exs`, `docs/module-0a-record.md`.
Modified: `server/lib/pingit_server_web/router.ex`, `server/config/runtime.exs`, `server/config/dev.exs` (bind address), `server/README.md`, `docs/API_SPEC.md`, `docs/ARCHITECTURE.md` (old module names), `server/lib/pingit_server_web/controllers/page_html/home.html.heex` (whitespace-only, from `mix format`).
Also new in the working tree: `CLAUDE.md`, `docs/development-plan.md`, `docs/module-template.md`, `.claude/agents/mobile-developer.md`, `.claude/agents/backend-developer.md`.
Previously listed: `server/lib/pingit_server_web/controllers/page_html/home.html.heex` (whitespace-only, from `mix format`).

## Dependencies added
Mobile (via `npx expo install`): `jest-expo`, `jest`, `@types/jest`, `@testing-library/react-native`, `eslint`, `eslint-config-expo`; `test-renderer` (required peer, now declared). All are in `devDependencies`. Backend: none.

## Code review
A code-reviewer pass found no critical or high issues. Fixed: CI cache key now includes the Elixir and OTP versions; the request timeout now covers body parsing; base URL must be origin-only. Deliberately not changed: a missing automated test that health never touches the database (controller code does not, but no guard test); an extra mobile timeout/abort test for the signal passed to `fetch`.

## Acceptance verification (2026-11-27)
| Check | Result |
|---|---|
| `mix format --check-formatted` | Passed |
| `mix test --warnings-as-errors` | 7 passed |
| `mix compile --warnings-as-errors --force` (test env, before the fixes) | Passed |
| `mix deps.get --check-locked` | Passed locally |
| `npm run typecheck`, `npm run lint` | Passed |
| `npm test` | 3 suites, 24 passed |
| `npx expo-doctor` | 20/20 |
| `GET /api/health` on loopback and LAN address, from the PC | 200, matches contract |
| Metro iOS bundle | Served, contains the configured backend URL |
| Phone to Phoenix | **Not confirmed.** A LAN device was connected to Metro; no request from it to port 4000 was observed |
| `PHX_BIND_IP` (reconciliation run, 2026-11-27) | Unset gives `127.0.0.1`; `0.0.0.0` overrides to `0.0.0.0` and keeps port 4000; `not-an-ip` raises the configured error; `mix test` 7 passed |

Second code review: no critical findings; one high (the `dev.exs` default, **open, owner decision**). Fixed: strict IP parsing, LAN exposure documentation, CI OTP version / lock check / warnings-as-errors, dependency grouping, rejection of credentials in the base URL, three added tests, stale documentation. Open: `mobile/AGENTS.md` (C17), authentication or loopback restriction for dev tools, React Native Testing Library adoption (C5), unmount and database-independence tests.

## Handover notes
1. **Physical iPhone testing is still required** for: the app reaching the PC over LAN (depends on Wi-Fi, Windows firewall for port 4000, `PHX_BIND_IP=0.0.0.0`), and whether React Native's `URL` correctly parses the base URL (the config now relies on it).
2. **Platform decision C1 resolved 2026-11-27: iOS-first** (decision D20). The Apple Developer membership and build route (EAS or Mac) are still open until the gate approaches.
3. **Pre-existing dependency issue:** `mix compile` in dev reported "Unchecked dependencies … lock mismatch" for `daisyui` and `heroicons` (git dependencies). Not investigated or changed. Run `mix deps.get` and check the lock before relying on CI.
4. **Mobile template leftover:** `mobile/AGENTS.md` came from the Expo template and may conflict with `CLAUDE.md`. Decide whether to keep it.
5. **CI** has not been run on GitHub. The versions (`elixir 1.20.5`, `otp 29`, `postgres:18`, Node 24) match the local toolchain but have not been checked against the runner images.
6. **Health route** is `/api/health`, not `/api/v1/health`. Documented as an intentional exception.
7. Whitespace-only change to the Phoenix welcome page from `mix format`, which was needed for the format check to pass.
