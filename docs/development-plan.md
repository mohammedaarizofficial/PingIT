# PingIT – Development Plan (Modules)

Status: **Draft for approval** · Source of phase facts: `docs/DEVELOPMENT_ROADMAP.md` (Revision 3). Product/architecture facts: `PRODUCT_SPEC.md`, `ARCHITECTURE.md`, `DATABASE_SCHEMA.md`, `API_SPEC.md`.

This plan reorganises the roadmap's Phases 0-8 into ten modules. It does not change the architecture. Where the two disagree, see **Open conflicts and decisions** (last section); nothing there has been silently resolved.

## How to use this plan

- Work on **one module at a time**. Before starting, copy `docs/module-template.md` into a per-module brief and fill it in.
- Each module is split into **Independent tasks** (can proceed without an agreed frontend/backend contract) and **Contract-dependent tasks** (need the relevant section of `docs/API_SPEC.md` agreed first; update the doc before coding either side).
- Every module status starts as **Not started**. No module is complete until all of its "Conditions required before complete" are met and recorded with real test results.
- The **Location Feasibility Gate** (before Module 7) is mandatory for Module 7 only. It never blocks Modules 1-6.
- Planning rules carried from the docs: precise location stays on device; REST is the source of truth and Channels only carry change notifications; no Redis/Kafka; Google Places is not mandatory; fallback push stays optional; no custom native module without a documented need and approval.

## Status overview

| Module | Title | Status |
|---|---|---|
| 0 | Foundation | In progress (implemented; acceptance items open) |
| 1 | Authentication | In progress (M1-B1 4c581cf, M1-B2 201dc64 and M1-C0/M1-C1 93c9a64 committed and present on `origin/feature/module-1-backend-b1`; M1-C2 c45e6a6 committed and pushed; M1-C4 (43f6776), M1-C5 (aaed2b2) and M1-C6 (8027d93) committed and pushed; M1-F S0–S4 accepted (db4fb37); S5 (7606bfe) and S6 (2246c07) accepted, committed locally, not pushed; S7 (fe917929) committed locally, owner acceptance pending; M1-D/E partly implemented on the mobile branch, not accepted; Module 1 not closed). C2 endpoints must not be treated as safe for public exposure until M1-C4 is implemented and verified |
| 2 | Core reminders | In progress (focused MVP contract approved 2026-12-08; reminder API, `change_seq` and `GET /api/v1/sync` with tombstones implemented on the backend 2026-12-08; mobile integration and owner acceptance pending) |
| 3 | Time-based notifications | Not started |
| 4 | AI interpretation | Not started |
| 5 | Households and members | Not started |
| 6 | Assignments and claiming | Not started |
| Gate | Location Feasibility Gate (immediately before Module 7) | Not started |
| 7 | Location reminders | Not started (blocked until the gate passes) |
| 8 | Offline and real-time sync | Not started |
| 9 | Reliability and hardening | Not started |

Suggested sequence: 0 -> 1 -> 2 -> (3 and 4 in either order) -> 5 -> 6 -> 8 -> **Location Feasibility Gate** -> 7 -> 9. The gate sits immediately before Module 7, with nothing scheduled between them. Module 7, including its backend place-provider work, does not start until the gate passes. Modules 1-6 do not depend on the gate.

## Mapping: old roadmap phases to new modules

| Roadmap phase | New module(s) | Notes |
|---|---|---|
| Phase 1 Foundations | Module 0 (compose, Phoenix skeleton, OpenAPI, CI, mobile shell) and Module 1 (auth, secure token storage, rate limiting on login) | |
| Phase 2 Reminders, sync, time notifications | Module 2 (reminder aggregate, idempotency, optimistic locking), Module 3 (scheduler, acks), Module 8 (outbox, delta sync, `change_seq`) | `change_seq` ordering is needed earlier than Module 8; see conflict C8 |
| Phase 3 AI interpretation with Oban | Module 4 | |
| Phase 4 Households, claims, real-time | Module 5 (households, invitations, activity), Module 6 (claim/release/assign/complete, concurrency tests), Module 8 (Channels/Presence fan-out) | |
| Location Feasibility Gate (replaces the former Phase 0) | Gate immediately before Module 7 | The former Phase 0 time-notification checks moved to Module 3 |
| Phase 5 Location reminders | Module 7 | |
| Phase 6 Reliability and failure recovery | Module 9 | Fallback push stays an optional stretch |
| Phase 7 Performance and load testing | Module 9 | k6 |
| Phase 8 Portfolio packaging | Module 9 | |

---

## Canonical task labels and legacy mapping (Module 1 and carry-over)

Recorded to remove ambiguity between Module 1 tasks and Phase 1 carry-over tasks. Module 1 labels carry the `M1-` prefix. Carry-over labels carry the `CO` prefix. Phase 1 exit items keep `E1`-`E9`. The conflict IDs `C1`-`C17` in "Open conflicts and decisions" are unrelated to either scheme and are unchanged. There is no M1-C3.

| Canonical label | Meaning | Status (evidence) |
|---|---|---|
| M1-B1 | Password foundations (Argon2id dependency and configuration) | Committed `4c581cf`, on origin |
| M1-B2 | Schemas and migrations (`users`, `devices`, `user_tokens`) | Committed `201dc64`, on origin |
| M1-C0 | CI-1 Credo | Committed `93c9a64`, on origin. GitHub Actions has not run it |
| M1-C1 | `Accounts` and `Devices` contexts, tokens, sessions | Committed `93c9a64`, on origin. Commit message: not yet accepted by the owner |
| M1-C2 | HTTP authentication endpoints (the only meaning of M1-C2) | Committed `c45e6a6` and pushed. `26da615` (LF policy for HEEx) is also committed and pushed |
| M1-C4 | Rate limiting (RateLimiter in the supervision tree, plugs, 429 handling) | Committed `43f6776` and pushed. Focused rerun on 2026-12-05: 46 passed. No separate verification record existed before the 2026-12-05 reconciliation |
| M1-C5 | OpenAPI (OAS1), generated TypeScript types (OAS2), drift checks (OAS3) | Committed `aaed2b2` and pushed. OAS1 and the spec drift check (OAS3, partly) are done; OAS2 (generated types) is not implemented |
| M1-C6 | CI-2 Dialyzer, CI-3 `:concurrency` CI job, LD1 LiveDashboard verification | Committed `8027d93` and pushed. Dialyzer and the concurrency job were verified locally; the GitHub Actions result is not recorded |
| M1-F | Remaining auth slice: password reset, device and profile endpoints (legacy slice B) | S0 documentation reconciled 2026-11-29; S1–S4 accepted (db4fb37); S5 (7606bfe) and S6 (2246c07) accepted, committed locally, not pushed; S7 (fe917929) implemented and committed locally, owner acceptance pending |
| M1-D / M1-E | Mobile (SecureStore, request core, auth state / registration and login screens) | Partly implemented on the mobile branch (auth, device and recovery clients; some uncommitted). Not accepted; device checks not recorded |
| CO1 | SQLite foundation (legacy roadmap C1, SQ1) | Not started |
| CO2 | Fake AI adapters and BreakerSupervisor (the only meaning of CO2) | Not started |
| CO3 | Fake location adapters | Not started |
| CO4 | TaskSupervisor | Not started |
| CO5 | Presence | Not started |

**Legacy label -> canonical label.**

| Legacy label | Canonical label |
|---|---|
| "B1" (task B1) | M1-B1 |
| "B2" (task B2) | M1-B2 |
| "task B" as the home of CI-1 Credo | M1-C0 |
| "Task C" / "task C", used broadly (contexts, endpoints, limiter, OpenAPI, CI, LiveDashboard); each use is mapped individually | see the next five rows |
| Task C: Accounts and Devices contexts; explicit per-operation changesets (record findings M2) | M1-C1 |
| Task C: authentication plug, `/api/v1` routes, `ErrorJSON` envelope change | M1-C2 |
| Task C: RateLimiter GenServer, its plug, rate-limit tests (E3 RateLimiter, E2 login rate limiting) | M1-C4 |
| Task C: OAS1, OAS2, OAS3 (E6) | M1-C5 |
| Task C: CI-2 Dialyzer, CI-3 `:concurrency` job, LD1 (E8, E9) | M1-C6 |
| Task C: concurrency tests (race-safe duplicate email, one live session per device) | Tests written in M1-C1 (per commit `93c9a64`; no run result recorded in this plan). The CI job for them is M1-C6 |
| Task C: ownership checks on `reminder_device_id` and device ids (record finding M3) | Login device ownership: M1-C2 (not changed). Reminder device and device endpoints: approved in principle 2026-11-29 (composite FKs, `module-1-authentication.md` D-FK1). Migration in M1-F S6; application checks in M1-F S7. Not closed. |
| Task C: "Slice A tests" | Split by owner task: M1-C1, M1-C2, M1-C4 |
| Task D / Task E (mobile) | M1-D / M1-E |
| Task F (password reset, devices, `/me` updates) | M1-F |
| Task G (integrated testing, security review, device verification) | Module 1 completion review |
| Slice A / slice B | Slice A: M1-C1, M1-C2, M1-C4, M1-D, M1-E. Slice B: M1-F |
| Roadmap carry-over C1 / C2 / C3 / C4 / C5 | CO1 / CO2 / CO3 / CO4 / CO5 |
| Carry-over names I1, SQ1, OAS1-OAS3, CI-1 to CI-3, LD1 | Unchanged names. I1 and E5 are the same item. SQ1 is CO1. OAS items are in M1-C5, CI-1 is M1-C0, CI-2, CI-3 and LD1 are in M1-C6 |

**Approved Module 1 task order:** M1-C2 (committed and pushed) -> M1-C4 -> M1-C5 -> M1-C6 -> M1-F -> M1-D/E -> Module 1 completion review -> Module 2. M1-C5 is not blocked by M1-C4 in code; the approved sequence places it after M1-C4.

**M1-F must be complete before Module 2 begins.** CO1 is a prerequisite for the Module 2 mobile local-database work. Module 4 depends on CO2 and reuses the M1-C4 limiter.

**M1-F S0 (documentation reconciliation, 2026-11-29).** Approved: Oban for asynchronous reset-email delivery (not installed; S1); composite ownership FKs in principle (migration S6, separate authorization); production email provider deferred (production forgot route returns `503` until approved); reset tokens replaced by a new request; forgot limits 5/hour per IP and 3/hour per normalized email, before lookup; reset 20/15 minutes per IP; reset errors `422 validation_failed` with `{"token": ["is invalid or has expired"]}`. Revised sequence: S1 Oban foundation; S2 reset context; S3 reset email worker; S4 forgot/reset routes, rate limits and OpenAPI regeneration; S5 `PATCH /api/v1/me`; S6 composite-FK migration; S7 reminder device and device management (atomic checks, BOLA tests). Mobile reset screen remains in M1-D/E.

**Exposure rule:** the M1-C2 endpoints must not be treated as safe for public exposure until M1-C4 is implemented and verified. The approved M1-C4 development defaults are in `docs/module-1-authentication.md` section 16.1.

---

## MODULE 0 — FOUNDATION

**Status:** In progress. The application foundation is implemented on `feat/module-0-foundation` (recorded as Module 0A in `docs/module-0a-record.md`, which lists the open acceptance items). The former 0B proof-of-concept is no longer part of Module 0; see the Location Feasibility Gate before Module 7.

### 1. Goal
A working, reproducible development baseline: application foundation, backend connectivity, API conventions, testing and CI.

### 2. Scope and functionality
- Repository and project structure (create `mobile/`; optionally `shared/` as the docs describe).
- React Native + Expo + TypeScript scaffold using a development build (not Expo Go).
- Backend configuration and a health endpoint (`GET /api/health`, see `API_SPEC.md`).
- API conventions and contract strategy (open_api_spex, error envelope, `snake_case`, versioned base path, how TS types are produced) per `API_SPEC.md` section 1.
- Dev environment and test setup (Postgres via `infrastructure/compose.yaml`, ExUnit, Jest).
- Basic CI if appropriate (GitHub Actions per roadmap Phase 1: format, tests, tsc, lint).
- **Not in Module 0:** the geofencing proof-of-concept (Location Feasibility Gate, before Module 7) and physical-device testing of time-based notifications (Module 3).

### 3. Frontend responsibilities
Expo scaffold, TypeScript config, Jest setup, development build instructions, and a diagnostic screen that checks backend connectivity.

### 4. Backend responsibilities
Health endpoint; JSON error rendering matching the documented envelope; config for dev/test/prod via env; OpenAPI wiring; CORS/headers as needed. No domain logic.

### 5. API/database dependencies
Health endpoint and OpenAPI document only. No migrations beyond the Phoenix/Ecto baseline.

### 6. Security considerations
`.env` stays git-ignored; no secrets in compose or CI; CI has no real API keys.

### 7. Testing requirements
- Backend: ExUnit test for the health endpoint (ConnCase); `mix precommit` clean.
- Mobile: a Jest smoke test.
- Connectivity: the app on a physical device reaches the health endpoint.
- CI: runs without API keys.

### 8. Acceptance criteria
- Fresh clone: Postgres starts, `mix test` runs, the mobile app builds as a development build and launches.
- Conventions documented and agreed.

### 9. Dependencies on earlier modules
None.

### 10. Conditions required before the module can be marked complete
Scaffold and health endpoint tested; app-to-backend connectivity confirmed; CI (if adopted) green; conventions agreed. The geofencing proof-of-concept is **not** a condition.

### Task classification
- **Independent:** repo/structure, Expo scaffold, Jest/ExUnit setup, CI, health endpoint, error-envelope rendering.
- **Requires agreed contract:** OpenAPI export and TS type generation (agree file locations and drift-check policy first).

---

## MODULE 1 — AUTHENTICATION

**Status:** In progress. Task labels: see "Canonical task labels and legacy mapping" above. M1-B1 (Argon2 dependency and configuration) is committed as 4c581cf on `feature/module-1-backend-b1`, pushed to origin, and independently reviewed. M1-B2 (database layer: migrations and schemas) implemented, accepted by the owner and committed as 201dc64 (on origin). M1-C0 (CI-1 Credo) and M1-C1 (contexts, tokens, sessions) are committed as 93c9a64 (on origin; per its commit message, M1-C1 is not yet accepted by the owner and GitHub Actions has not run). M1-C2 (HTTP authentication endpoints) is committed and pushed as c45e6a6. M1-C4 (`43f6776`), M1-C5 (`aaed2b2`), M1-C6 (`8027d93`) and the M1-F slices S5 to S7 are implemented and committed; S5 to S7 are local only at the last fetch. M1-D/E is partly implemented and not accepted. Module 1 is not closed. The C2 endpoints remain gated for public exposure by the production decisions in `docs/module-1-record.md`, not by M1-C4 itself. Redaction requirements are a documented carryover (`docs/module-1-authentication.md` section 11; `docs/module-1-record.md`).

### 1. Goal
Users can register, log in and out on a device, and every protected API call is authorized server-side.

### 2. Scope and functionality
Registration and login (email + password, min 12 chars); opaque per-device session tokens (hashed at rest, revocable); user profile basics (`/me`); device registration (`/devices`); designated reminder device; logout and session revocation; password reset via local dev mailbox; authorization plugs and policy functions.

### 3. Frontend responsibilities
Auth screens, secure token storage (expo-secure-store), API client with auth headers (`Authorization`, `X-Device-Id`), logout, handling `401`/`force_logout`, no tokens in logs.

### 4. Backend responsibilities
`accounts` and `devices` contexts, password hashing (Argon2id via `argon2_elixir`, approved 2026-11-27; native build check is a prerequisite), token issue/verify/revoke, auth plug, rate limiting on login/reset (ETS limiter; login and register limiting is M1-C4, forgot/reset limiting is M1-F; thresholds approved 2026-11-29, `module-1-authentication.md` section 16.1), non-enumerating forgot-password, redaction of `password`/`token` in logs.

### 5. API/database dependencies
`API_SPEC.md` sections 2-3. Tables: `users`, `user_tokens`, `devices`. Mailer (Swoosh dev mailbox).

### 6. Security considerations
Hashed passwords and tokens; constant-time comparison; no account enumeration; rate limiting; token revocation on reset; BOLA checks on `/devices/:id`; tokens never in URLs or logs.

### 7. Testing requirements
ConnCase for every endpoint; DataCase for schemas/constraints (unique email); authorization and BOLA tests (user A cannot touch user B's device); validation tests; rate-limit tests; Jest tests for the auth client/store; manual device test of secure storage persistence.

### 8. Acceptance criteria
Register, log in, call `/me`, log out (token revoked, subsequent call returns 401), reset password revokes all sessions, another user's device cannot be read or modified.

### 9. Dependencies on earlier modules
Module 0 (scaffold, health, conventions).

### 10. Conditions required before the module can be marked complete
Endpoints documented in `API_SPEC.md` and matching the implementation; backend tests green (actual run recorded); mobile login verified on a device; security checklist for auth reviewed by `code-reviewer`.

### Task classification
- **Independent:** schemas/migrations, hashing, token model, rate limiter, mobile secure-storage wrapper, auth screens (against mocks).
- **Requires agreed contract:** register/login/session payloads, device object, error codes, mobile API client wiring.

---

## MODULE 2 — CORE REMINDERS

**Status:** In progress. The focused MVP contract was approved on 2026-12-08. The reminder API, `change_seq`, `GET /api/v1/sync` and tombstones are implemented on the backend (2026-12-08). Mobile integration and owner acceptance are pending. Section 2 is the governing scope.

### 1. Goal
An authenticated user can create, view, edit, complete and delete their own time-type reminders (manual entry, no AI).

### 2. Scope and functionality
**Focused MVP scope (approved 2026-12-08; governs this module).** Owner-scoped reminder CRUD using the existing MVP endpoints and server-generated UUIDs (`API_SPEC.md` section 4, focused contract): create, get, list with the `status` filter, PATCH with `lock_version`, complete, snooze and soft delete. Plus `change_seq` and `GET /api/v1/sync` with tombstones (`API_SPEC.md` section 4 and 6; `DATABASE_SCHEMA.md` section 7). `change_seq` is allocated by an application-level Elixir ChangeFeed helper in the same transaction as the write, under the global advisory lock. No database triggers are used in the MVP. Excluded: client-generated IDs and PUT upsert, `Idempotency-Key` and the `idempotency_keys` table, categories, schedules and recurrence, drafts and confirm, household sharing, Channels and Presence, outbox and offline writes, tombstone pruning and `sync_floor`, and cursor pagination on the list endpoint.

**Mobile boundary (Module 2).** Local `reminders` table and per-account `sync_state` table. Versioned SQLite migrations. Atomic application of each sync page; the cursor advances only after a complete page applies. `lock_version` conflict handling (409). Online reminder creation and modification synchronise with the backend. Previously synchronised reminders may be viewed from the local cache when offline. Offline creation and modification queues are excluded, and no outbox is introduced in Module 2. Offline writes are not a Module 2 acceptance requirement. No Phoenix Channels. Account reminder data stays account-scoped in SQLite after logout, and guest/demo reminders stay separate and never synchronise. *Owner-approved product decision, 2026-12-08: account reminder rows remain in SQLite after logout, associated with their owning account. A different account must never read or modify them. Logout does not wipe all account reminders. Guest/demo reminders stay separate and never synchronise.* No earlier text in `docs/` records this decision.

**Previous approved scope (superseded for the MVP where it conflicts with the focused scope above; kept as history):** Reminder aggregate; manual create/replace by client-generated ID; partial update with `lock_version`; complete; delete (soft delete); list with cursor pagination (`change_seq`); `GET /api/v1/sync` (reminders and tombstones only); validation (task at most 100 graphemes, notes at most 500, control characters rejected); ownership checks; the seven-category allowlist; snooze; soft delete with idempotency-key redaction; database-controlled sync fields, triggers and advisory locks (per `ARCHITECTURE.md` section 8.5 and `DATABASE_SCHEMA.md` section 4). Complete and snooze are owner-only in Module 2; household and assignment semantics are Module 6. Status: contract approved, implementation not started. Location triggers are out of scope here.

### 3. Frontend responsibilities
Reminder list, detail and edit screens, loading/empty/error states, client-generated UUIDs *(superseded for the focused MVP: IDs are server-generated, and writes need connectivity)*, handling `409 conflict`, input validation (non-authoritative).

### 4. Backend responsibilities
`reminders` and `scheduling` contexts, Ecto changesets, idempotency key on `complete` (PUT create does not use a key) *(superseded for the focused MVP, 2026-12-08: no idempotency key)*, optimistic locking, ownership policy, JSON views, error mapping.

### 5. API/database dependencies
`API_SPEC.md` section 4 (manual paths only: `PUT/PATCH/GET/DELETE /reminders`, `/complete`, `/snooze`, `/categories`). Tables: `reminders`, `reminder_schedules`, `reminder_categories`, `idempotency_keys`.

### 6. Security considerations
Every query scoped to the owner; no IDOR on `/reminders/:id`; reminder text not logged; input validated server-side.

### 7. Testing requirements
Focused MVP tests (approved 2026-12-08): sync `cursor` and `limit` validation returning 422, cursor zero returning live reminders only, incremental sync after a cursor including tombstones, tombstones with no `task` or `notes`, owner scoping of sync, `change_seq` allocated for each sync-visible mutation kind, no allocation or `lock_version` change for no-op writes, exactly one `lock_version` and `change_seq` increment per actual mutation, no visible change from rejected or rolled-back operations, `lock_version` 409 behaviour preserved, and the concurrent-writer sync-ordering test outside the Ecto sandbox (required before Module 2 completes). Existing-data verification is required before any timestamp migration. Earlier list follows. ConnCase CRUD tests; DataCase constraints; ownership/BOLA tests; validation tests (grapheme limits, control characters, category allowlist); optimistic-lock conflict tests (PATCH, PUT, DELETE, snooze); idempotent replay test; required (not yet run): sync pagination and tombstones at cursor zero; trigger and allocation tests (one allocation per reminder per transaction, no-op no allocation, schedule change bumps parent, direct DML rejected, hard delete rejected); role and grant tests; `MigrationRepo` and test-cleanup allowlist tests; the concurrent-writer and sync-ordering test outside the sandbox; idempotency takeover, fencing and redaction tests; Jest tests for list/edit logic.

### 8. Acceptance criteria
CRUD works end to end between app and local server; another user's reminder returns 404 (not 403); a deleted reminder returns 404; stale `lock_version` returns 409 with the current resource. Online creation and modification synchronise with the backend, and previously synchronised reminders can be viewed from the local cache offline. Offline writes are not an acceptance requirement.

### 9. Dependencies on earlier modules
Module 0, Module 1. **M1-F must be complete before Module 2 begins**, and Module 1 must pass its completion review. CO1 (SQLite foundation) is a prerequisite for the Module 2 mobile local-database work; CO4 (TaskSupervisor) if allocated to Module 2.

### 10. Conditions required before the module can be marked complete
Contract section agreed and in sync with code; Module 2 timestamp columns use `timestamptz` (C8-R), and Ecto schema compatibility is still to be verified before implementation; backend and mobile tests run and recorded; code review completed; no unresolved ownership gaps.

### Task classification
- **Independent:** schema/migrations, changesets, ownership policy, recurrence pure functions, mobile list/edit UI against mocks.
- **Requires agreed contract:** reminder resource shape, error codes, pagination, `lock_version` semantics, mobile API client.

---

## MODULE 3 — TIME-BASED NOTIFICATIONS

**Status:** Not started

### 1. Goal
Time reminders fire on the device at the right time, locally, and stay correct after edits, completion and deletion.

### 2. Scope and functionality
Local notification scheduling (one-off and the supported recurrence subset); permission request and denial handling; rescheduling on edit; cancellation on complete/delete; notification actions (Done/Snooze); deterministic delivery IDs; schedule acks to server.

### 3. Frontend responsibilities
expo-notifications scheduler, iOS rolling window (pending-notification cap), permission UX, action handlers, re-sync of schedules on launch, optional notification event reporting.

### 4. Backend responsibilities
Recurrence expansion as pure functions (shared test vectors), `device_reminder_acks`, `notification_events` ingestion (idempotent), snooze endpoint.

### 5. API/database dependencies
`API_SPEC.md` sections 3 (`/devices/:id/acks`), 4 (`/snooze`, `/complete`), 8. Tables: `device_reminder_acks`, `notification_events`.

### 6. Security considerations
Notification content shown on lock screen is user text: allow user-controlled privacy; no reminder text in logs; ack/event endpoints scoped to the caller's own devices.

### 7. Testing requirements
Jest tests for scheduler/window logic; ExUnit + StreamData properties for recurrence; ConnCase for ack/event endpoints. **Physical iPhone** testing of local time-based notifications on an Expo development build (roadmap Phase 2, N1-N3): one-off and repeating triggers with the app backgrounded, swiped away and the device locked; after edit, after complete and after reboot; Done/Snooze with the app backgrounded and terminated, recording whether an action must open the app; airplane mode. Simulator results do not count. Android checks only if hardware is available.

### 8. Acceptance criteria
Scheduled notification arrives at the expected time on a real iPhone with the app closed; edit changes it; complete/delete cancels it; permission denial is handled gracefully.

### 9. Dependencies on earlier modules
Module 0, Module 2. No dependency on the Location Feasibility Gate.

### 10. Conditions required before the module can be marked complete
Physical iPhone results for N1-N3 recorded in the Module 3 record (device model, iOS version, Expo SDK version); recurrence property tests run; known OS limits documented.

### Task classification
- **Independent:** recurrence pure functions and vectors, mobile scheduler logic, permission flow.
- **Requires agreed contract:** acks, notification-event payloads, snooze semantics, schedule shape in the reminder resource.

---

## MODULE 4 — AI INTERPRETATION

**Status:** Not started

### 1. Goal
Natural-language input becomes a validated, structured proposal that the user must confirm; the AI never writes to the database directly.

### 2. Scope and functionality
Free-text draft creation; asynchronous interpretation via Oban (sync endpoint for comparison); structured output: task, `reminder_category`, trigger kind, time/recurrence, suggested `place_categories`, confidence, clarification; provider abstraction with Fake and Gemini adapters; schema validation and one repair attempt; retry/backoff/snooze/circuit breaker; mandatory user confirmation. "Priority" and "assignee" inference are **not** in scope until conflicts C3 and C4 are decided.

### 3. Frontend responsibilities
Free-text input, pending/ready/failed states, proposal review and edit screen, confirm/reject, clarification prompt.

### 4. Backend responsibilities
`interpretation` context, `Provider` behaviour, prompts (versioned), allowlist validation via Ecto, Oban `InterpretDraft` worker, circuit breaker, rate limiter, interpretation logs (no sensitive data), channel event `interpretation_ready` (needs Module 8 channel basics or REST polling in the interim).

### 5. API/database dependencies
`API_SPEC.md` section 4 (`/reminders/drafts`, `/interpret`, `/confirm`), channel event `interpretation_ready`. Tables: `interpretation_logs`, reminder fields for drafts/proposal. Env: Gemini API key (server only).

### 6. Security considerations
Never send unnecessary personal data to the provider; AI output validated against a fixed schema and allowlists; AI never outputs coordinates or geofence instructions; AI output never executes DB operations; keys only in env; rate limit the endpoints; prompt-injection treated as untrusted input.

### 7. Testing requirements
`Req.Test` failure matrix (timeout, 429, 5xx, malformed); breaker transition tests; Oban worker outcome tests; validation tests with hostile output; ConnCase for endpoints; the English evaluation set run only on demand against the real provider; Jest tests for proposal UI.

### 8. Acceptance criteria
With the Fake provider: a draft becomes a proposal, the user confirms, the reminder becomes active; provider failure never crashes request handling; jobs retry/snooze as documented.

### 9. Dependencies on earlier modules
Modules 0, 1, 2. **CO2 (Fake AI adapters and BreakerSupervisor)** is carried into this module and Module 4 depends on it. Module 4 reuses the **M1-C4** limiter for AI limits. Real-time delivery of results depends on Module 8; until then clients poll `GET /reminders/:id` or `/sync`.

### 10. Conditions required before the module can be marked complete
Failure matrix tests run and recorded; evaluation results recorded only if actually run; conflicts C3 and C4 resolved or explicitly deferred; code review done.

### Task classification
- **Independent:** provider behaviour, Fake provider, validation schema, breaker, Oban worker, prompts and eval fixtures.
- **Requires agreed contract:** proposal JSON shape, draft/confirm endpoints, `interpretation_status` values, channel event payload, mobile review screen.

---

## MODULE 5 — HOUSEHOLDS AND MEMBERS

**Status:** Not started

### 1. Goal
Users can form a household, invite members, and share reminders with it, with correct permissions and an activity feed.

### 2. Scope and functionality
Create/rename/delete household; invitations (link token; seeded demo members for demos); accept invitation; leave/remove members; roles (owner/admin/member); per-member opt-in `monitor_shared_location` flag (a preference only; no location data); share/unshare a reminder; shared reminder visibility; household activity feed.

### 3. Frontend responsibilities
Household screens, invite flow, member list, share toggle on a reminder, activity feed, handling loss of membership.

### 4. Backend responsibilities
`households` context, role policies (pure functions), invitation lifecycle and expiry, sharing, activity log (append-only, no location), `scope_reset` on membership change.

### 5. API/database dependencies
`API_SPEC.md` section 5 (households, invitations, sharing). Tables: `households`, `household_members`, `household_invitations`, `shared_reminders`, `reminder_activity`.

### 6. Security considerations
Membership checked on every household/reminder-visibility query; invite tokens random, expiring, single-purpose; removed members lose access immediately; BOLA tests across households; no location data in activity or member payloads.

### 7. Testing requirements
ConnCase and DataCase; policy unit tests; cross-household BOLA tests; invitation expiry/reuse tests; Jest tests for household screens.

### 8. Acceptance criteria
Two accounts can join one household and see a shared reminder; a non-member cannot; removed member loses access.

### 9. Dependencies on earlier modules
Modules 1, 2.

### 10. Conditions required before the module can be marked complete
Policies tested for owner/admin/member/non-member; contract synchronized; review completed.

### Task classification
- **Independent:** schemas, role policies, invitation lifecycle, demo seeding.
- **Requires agreed contract:** household/member/invitation payloads, `scope_reset` semantics, activity item shape, mobile screens.

---

## MODULE 6 — ASSIGNMENTS AND CLAIMING

**Status:** Not started

### 1. Goal
Exactly one household member can be responsible for a shared reminder at a time, guaranteed by the database under simultaneous requests.

### 2. Scope and functionality
Assign to a member (owner/admin); claim ("I'll get it") first-wins; release; complete an assigned task; claim auto-expiry (cron); idempotency keys; real-time notice of changes (via Module 8 where available).

### 3. Frontend responsibilities
Claim/release/complete actions, handling `409 already_claimed` and `request_in_progress`, showing the current assignee, sending `Idempotency-Key`.

### 4. Backend responsibilities
`Reminders.claim/release/assign/complete` in transactions; partial unique index allowing at most one active assignment per reminder; idempotency table; `ExpireClaims` Oban cron; activity entries; broadcasts after commit.

### 5. API/database dependencies
`API_SPEC.md` section 5 (claim/release/assign) and channel `claim`/`release`/`complete`. Tables: `reminder_assignments` (unique partial index), `idempotency_keys`, `reminder_activity`.

### 6. Security considerations
Only household members may claim; only assignee may release; only owner/admin may assign; a claim on an unshared/completed reminder is rejected; no reliance on app-level checks for exclusivity.

### 7. Testing requirements
Concurrency tests **outside the Ecto sandbox** (`docs/ARCHITECTURE.md` section 12.1): two-user simultaneous claim repeated, claim storm, mixed operations, idempotent replay race, naive check-then-insert negative control, HTTP-level race. Tests for duplicate operations and competing requests. Authorization/BOLA tests.

### 8. Acceptance criteria
Across repeated runs, exactly one claim wins; losers get `already_claimed`; replayed idempotency key returns the stored response.

### 9. Dependencies on earlier modules
Modules 1, 2, 5. Live updates depend on Module 8; REST-only behaviour must be complete without it.

### 10. Conditions required before the module can be marked complete
Concurrency suite run repeatedly with results recorded (not assumed); the unique index verified as the final guarantee; contract synchronized; review done.

### Task classification
- **Independent:** migrations and unique index, context functions, concurrency test harness, idempotency store.
- **Requires agreed contract:** claim/release/assign responses and error bodies, idempotency semantics, mobile action handling.

---

## LOCATION FEASIBILITY GATE (mandatory, immediately before Module 7)

**Status:** Not started. It has not been run, so it has not passed. **The formal gate is NOT PASSED.**

**Project-owner exception (2026-12-08).** The owner authorised production location-reminder implementation before this gate is run, on these terms: the first MVP uses fixture-based place discovery (`Places.Fixture`, backend M15A); Google Places, saved places and specific-place reminders are deferred; the phone owns geofence monitoring, region selection and local notifications; precise user coordinates are never sent to or stored by the backend. This exception does not mark the gate as passed. The gate's device evidence (`docs/GEOFENCING_FINDINGS.md`) is still required before a release claims that geofencing works on iOS.

- **When:** immediately before Module 7 (after Module 8 in the suggested sequence). It does not block Modules 1-6 or 8.
- **What:** throwaway geofencing proof-of-concept in `spikes/` (isolated, no backend), on an Expo development build on a **physical iPhone**. Questions G1-G6, privacy rules and pass/fail rules are in `DEVELOPMENT_ROADMAP.md`, "Location Feasibility Gate".
- **Constraints carried over:** plain Expo implementation first, no custom native module without a documented need and approval; iOS limit of 20 monitored regions; coordinates are never transmitted and not logged beyond local test output; simulator results do not count.
- **Pass:** criteria agreed before testing (minimum: G1), results in `docs/GEOFENCING_FINDINGS.md`, and the owner approves an explicit PASS.
- **Rule:** **location-reminder implementation (Module 7, backend and mobile) must not begin until this gate passes.** If it fails, Module 7 stays blocked.
- **Agent:** `mobile-developer`; the owner performs or witnesses the device runs.

---

## MODULE 7 — LOCATION REMINDERS

**Status:** Not started. **Blocked:** no location-reminder implementation, backend or mobile, begins until the Location Feasibility Gate passes.

### 1. Goal
Location-based reminders fire as local notifications near a chosen place or any nearby place of a category, with precise location never leaving the device.

### 2. Scope and functionality
`Places.Provider` abstraction; **fixture-based discovery first** (curated JSON plus generated test stores); optional Google Places adapter only if enabled and following its policies; saved places and specific-place reminders; device-side geofence registration within platform limits (iOS 20 regions); dynamic refresh region and planner; nearby category triggers; local notification delivery with cooldowns; permission, background and offline handling; privacy checks.

### 3. Frontend responsibilities
Permission flows (When In Use then Always, with rationale), geofence task, pure-function planner (Jest-tested), refresh region, cooldowns, local SQLite place store, re-registration strategy chosen from the gate findings, graceful denial/revocation.

### 4. Backend responsibilities
`places` context, taxonomy and category mapping, Fixture provider, area cache keyed by coarse area key, optional Google adapter, `FetchPlacesArea` worker, saved places CRUD, coordinate retention/purge where applicable.

### 5. API/database dependencies
`API_SPEC.md` section 7 (`/places/candidates`, `/places/search`, `/saved-places`, `/categories`). Tables: `places`, `place_areas`, `place_area_entries`, `place_categories`, `location_triggers`, `saved_places`. Note: the candidates call sends coarse area keys (geohash precision 5); see conflict C9.

### 6. Security considerations
Precise GPS never sent to the server and never logged; only the documented coarse area keys may be transmitted; saved-place coordinates are user-entered data and stored per documented schema only; no member location sharing; no coordinates in query strings; Google data retention rules apply if enabled.

### 7. Testing requirements
Backend: provider contract tests with fixtures, ConnCase for places endpoints, area-key validation. Mobile: Jest tests of planner selection, cooldown, dedupe. **Physical iPhone** field tests for background enter events, post-termination behaviour, refresh, permission revocation, airplane mode. Simulated locations do not prove background reliability.

### 8. Acceptance criteria
"Buy milk" triggers a local notification near generated test stores on a real iPhone, within the limits documented in `GEOFENCING_FINDINGS.md`; the server never receives precise coordinates.

### 9. Dependencies on earlier modules
**Location Feasibility Gate passed** (mandatory); Module 0; Modules 1, 2, 3; Module 4 for natural-language category inference; Module 8 recommended for reliable data refresh.

### 10. Conditions required before the module can be marked complete
Device field-test results recorded; privacy audit (network traffic and logs checked for coordinates) done; known limitations documented; contract synchronized; review done.

### Task classification
- **Independent:** Fixture provider, fixture generator, taxonomy, area-key math, planner pure functions, Jest planner tests.
- **Requires agreed contract:** `/places/candidates` and `/places/search` shapes, location trigger resource fields, saved-place payloads, `places_ready` event. All Module 7 tasks, including the independent ones, also require the Location Feasibility Gate to have passed.

---

## MODULE 8 — OFFLINE AND REAL-TIME SYNC

**Status:** Not started

### 1. Goal
The app works offline, converges with the server after reconnect, and shows live changes from other devices and household members.

### 2. Scope and functionality
Local persistence (expo-sqlite); offline reads; queued writes (outbox) and reconciliation; REST `GET /sync` as the source of truth with a `change_seq` cursor; Phoenix Channels (`user:` and `household:` topics, Presence for online status only) delivering changes; reconnect handling; duplicate-event tolerance; ordering and conflict handling (`lock_version`, idempotency).

### 3. Frontend responsibilities
SQLite schema and migrations, outbox with retries, delta sync, channel client with auto-rejoin, apply-if-in-sequence else resync, conflict UI, `scope_reset` and `full_resync_required` handling, `force_logout`.

### 4. Backend responsibilities
`sync` change feed projection (the global `change_seq` ordering and `GET /api/v1/sync` belong to Module 2; Module 8 adds outbox and Channels), channel authorization on join, broadcasts after commit, Presence (no location), per-topic rate limiting.

### 5. API/database dependencies
`API_SPEC.md` sections 6 and 10. Tables: `change_seq` column/sequence, plus all synced entities. Device-side SQLite contract in `DATABASE_SCHEMA.md` section 9.

### 6. Security considerations
Channel join authorization (user topic equals token user; household members only); events carry only data the member may see; no location in Presence; tokens not in logs; sync scopes enforced server-side.

### 7. Testing requirements
Phoenix.ChannelTest for join authorization and events; channel and reconnect tests (the sync-ordering concurrency test is owned by Module 2); Jest tests for outbox, reconciliation, dedupe; manual two-device test; airplane-mode and reconnect tests on a physical device.

### 8. Acceptance criteria
Edits made offline apply after reconnect; a change on device A appears on device B live; after dropping the socket and reconnecting, state matches the server; duplicate/out-of-order events do not corrupt state.

### 9. Dependencies on earlier modules
Modules 1, 2; meaningful with Modules 5-6. Module 2 owns `change_seq`, the global ordering and basic `GET /api/v1/sync` (approved, conflict C8 Option A). Module 8 adds the durable outbox, Phoenix Channels, Presence and offline writes.

### 10. Conditions required before the module can be marked complete
Module 2 sync-ordering test run and recorded (owned by Module 2); reconnect scenarios verified on a device; contract synchronized; review done.

### Task classification
- **Independent:** SQLite layer and migrations, outbox logic, channel authorization policy, change-feed query design.
- **Requires agreed contract:** `/sync` response shape, channel event payloads, conflict semantics, client apply-or-resync rule.

---

## MODULE 9 — RELIABILITY AND HARDENING

**Status:** Not started

### 1. Goal
The system is secure, observable, fault tolerant and measured, and is packaged for portfolio review.

### 2. Scope and functionality
Security review; error handling and recovery; rate limiting review; dependency vulnerability checks; k6 load testing (sync reads, writes, claim storm with correctness assertion, channel fan-out, AI pipeline); DB/API performance tuning with before/after numbers; logging and monitoring with redaction; failure-recovery demo; final E2E testing (tooling per conflict C5); portfolio documentation and demo script. Optional: fallback push, LiveView demo console, demo deployment, Arabic/RTL pass.

### 3. Frontend responsibilities
Error/empty/offline states review, accessibility and localisation pass, E2E flows on a physical iPhone, log audit for coordinates and tokens.

### 4. Backend responsibilities
Redaction filter and test, telemetry and LiveDashboard metrics, maintenance crons, Oban Lifeline/Pruner configuration, failure-injection dev switches, k6 scenarios, index and pool tuning.

### 5. API/database dependencies
All prior contracts; dev-only endpoints (`API_SPEC.md` section 9); indexes from `EXPLAIN ANALYZE` findings (migrations to be reviewed).

### 6. Security considerations
Full authorization sweep for BOLA/IDOR; secrets scan; dependency audit; verify no coordinates, tokens or reminder text in logs; rate limits on auth, AI and sync; dev-only endpoints not compiled into prod.

### 7. Testing requirements
Run the full backend suite including `:concurrency`; Jest suite; k6 runs against a prod-mode release (hardware, versions, method recorded); failure-injection and supervised-restart tests; final E2E on a physical iPhone. Report only numbers actually measured.

### 8. Acceptance criteria
Security review findings addressed or documented; `docs/PERFORMANCE_REPORT.md` contains measured results; a reviewer can follow the documented demo; limitations stated honestly.

### 9. Dependencies on earlier modules
All earlier modules, as applicable.

### 10. Conditions required before the module can be marked complete
All measured results and test runs recorded with environment details; outstanding issues listed; docs updated to match the final system.

### Task classification
- **Independent:** security review, dependency audit, redaction, k6 scripts for already-stable endpoints, README and demo documentation.
- **Requires agreed contract:** E2E flows spanning mobile and backend, any new endpoint or index that changes the contract.

---

## Open conflicts and decisions

None of these has been resolved by this plan. Each needs an owner decision.

| # | Conflict / decision | Where | Recommendation (not adopted) |
|---|---|---|---|
| C1 | **Platform order. Resolved 2026-11-27: iOS-first.** Recorded as decision D20 (`ARCHITECTURE.md`), `PRODUCT_SPEC.md` section 3 and `CLAUDE.md`. Android may be supported later; the backend stays OS-independent. Still open, separately: the Apple Developer membership and iOS build route (EAS or a Mac), needed before the first iPhone development build (ARCHITECTURE U1). | PRODUCT_SPEC section 3; ARCHITECTURE D20, U1 | Confirm the membership and build route before the gate's device work. |
| C2 | **Numbering.** Modules 0-9 differ from Phases 0-8. Mapping table above. | This plan vs roadmap | Keep the roadmap as phase history or mark it superseded for sequencing once approved. |
| C3 | **"Priority" inference** (Module 4) is not in `DATABASE_SCHEMA.md` or `API_SPEC.md`; the schema has only `reminder_category`, trigger, confidence. | Module 4 | Decide whether priority exists. If yes, extend schema, API and AI output schema in the docs first. Otherwise drop it. |
| C4 | **"Interpret names and assignments"** (Module 4) overlaps Module 6 and contradicts the AI schema, which does not output assignments; assignment is a manual/claim operation. | Module 4 vs ARCHITECTURE section 9.2 | Keep AI out of assignments, or define an AI "suggested assignee" field that the user must confirm and that the backend validates against household membership. |
| C5 | **Maestro** (E2E) appears in `mobile-developer.md` but not in the documented stack (`ARCHITECTURE.md` section 2). Unadopted proposal. Also React Native Testing Library is named in the agent file but not in the docs stack. | Agent definition vs ARCHITECTURE section 2 | Resolved 2026-11-27: React Native Testing Library adopted (ARCHITECTURE D24). Maestro remains unadopted; decide in Module 9 if E2E is needed. |
| C6 | **Push fallback.** Docs: stretch goal (D10, U5). Plan keeps it optional. | ARCHITECTURE | Stays optional unless an explicit requirement is added. |
| C7 | **Phase 0 gate scope.** *Resolved 2026-11-27 (owner):* the blanket Phase 0 gate is removed. A mandatory Location Feasibility Gate sits immediately before Module 7 and blocks only location reminders. | Roadmap rule 1 and gate section | None needed. |
| C8 | **Sync timing.** Roadmap Phase 2 introduces `change_seq`, ordered sync and `user:` channel events with reminders; here sync is Module 8. Reminder resources already carry `change_seq` and `lock_version`. | Roadmap Phase 2 vs Module 8 | Decide whether Module 2 includes the `change_seq` column and a basic `/sync`, with Module 8 adding the outbox and channels. **Resolved 2026-12-08:** Module 2 includes `change_seq` and a basic `GET /api/v1/sync`. Module 8 adds the outbox, Channels and Presence. The client-ID upsert, idempotency keys and channel events in roadmap Phase 2 are not Module 2 MVP. |
| C9 | **Approximate area sent to server.** `/places/candidates` sends geohash5 areas (about 4.9 km cells). Consistent with the docs, but it is location-derived data leaving the device. | API_SPEC section 7; ARCHITECTURE section 6 | Confirm acceptable; keep to the documented contract only. |
| C10 | **Environment drift.** `ARCHITECTURE.md` section 14 says `docker compose up` runs `postgres` and `server`; the actual `infrastructure/compose.yaml` runs only Postgres and Phoenix runs natively on Windows (U2 was left open). Roadmap lists `docker-compose.yml` at the repo root; actual file is `infrastructure/compose.yaml`. | ARCHITECTURE 14, ROADMAP layout | Update docs to the actual setup once decided. |
| C11 | **Planned directories not yet present:** `shared/`, `loadtest/`, `spikes/` (`mobile/` was created in 0A). The roadmap layout assumes them. | ROADMAP layout | Create each when first needed (`spikes/` at the Location Feasibility Gate). |
| C12 | **Mix task naming.** Docs use `mix geo.ai.eval`, `mix geo.seed.demo`, `mix geo.places.generate`; these are leftovers of the old "geo" prefix and were not renamed (they are task names, not the product name). | ARCHITECTURE, ROADMAP | Decide on a `pingit.*` prefix before implementing. |
| C13 | **Stale statement.** `ARCHITECTURE.md` stated "No application code exists"; a Phoenix skeleton now exists. The sentence was minimally amended. | ARCHITECTURE header | None needed. |
| C14 | **Doc date stamps** ("Last updated 2026-11-24", "checked 2026-11-24") were left unchanged. Platform facts tagged [C] should be re-verified in physical-device testing (Module 3 and the gate) as the docs themselves require. | All docs | None needed. |
| C15 | **Mobile agent vs docs on notification actions.** Docs state background action handling is Android-only in Expo and iOS actions open the app; if iOS is primary (C1), the "I'll get it" flow differs from the Android-oriented text. | ARCHITECTURE 7.6 | Verify in Module 3 device testing (N2) and, for geofence-triggered notifications, in the gate (G4). |
| C16 | **Expo Go vs development build.** Module 0 scope requires a development build, not Expo Go; `mobile/README.md` accepts Expo Go for the 0A diagnostic screen. | Module 0 section 2 vs mobile README | Accept Expo Go for the diagnostic screen only; require a development build for Module 3 device testing and the gate. Whether Module 0 completion still needs one (its acceptance criterion) is the owner's decision. |
| C17 | **`mobile/AGENTS.md`** (Expo template) requires Expo Router in `src/app/` and promotes EAS. The app uses `App.tsx` and `src/screens/`; Expo Router is not a dependency. | mobile/AGENTS.md vs app and CLAUDE.md | Resolved 2026-11-27: Expo Router adopted (ARCHITECTURE D23). Migration documented in `module-1-authentication.md` section 9.4; not executed yet. |
