# PingIT – Development Roadmap

Status: **Revision 3 — portfolio scope** · Last updated 2026-11-27 (geofencing feasibility test moved to a gate before Phase 5).

**Current status (2026-11-27)**
- Previous Phase 0 (mobile feasibility PoC) has been **replaced by the Location Feasibility Gate** (below).
- **Module 0A (application foundation): implemented and locally verified; committed on `feat/module-0-foundation` (7329b4e), not merged to `main`.** Health endpoint, Expo app scaffold, CI workflow. See `docs/module-0a-record.md`. Tests that were actually run are listed in that record.
- **Location Feasibility Gate: NOT PASSED (not started).** G1–G6 have not been tested, and **no physical-device test results exist** in the repository.
- **Project-owner exception (2026-12-08):** production location-reminder implementation may proceed ahead of the gate, using fixture-based place discovery (backend M15A; Google Places deferred). The gate remains NOT PASSED. See `docs/development-plan.md`, "LOCATION FEASIBILITY GATE".
- The gate must pass before Phase 5 (location reminders) is released to users. It does **not** block Phases 1–4.
- Platform: **iOS-first** (decision D20). The geofencing build route stays open until the gate approaches.
- **Module 1 (authentication) plan approved 2026-11-27**, see `docs/module-1-authentication.md`. **B1 (Argon2 dependency and configuration): implemented, independently reviewed, committed and pushed as `4c581cf` on `feature/module-1-backend-b1`.** Windows and Linux container verification passed; GitHub Actions not yet run. Production Argon2 parameters are provisional and unbenchmarked. Redaction requirements are a documented carryover. **B2 (database layer: `users`, `devices`, `user_tokens` migrations and schemas): implemented, accepted by the owner and committed as `201dc64` on `feature/module-1-backend-b1` (contained in `origin/feature/module-1-backend-b1`; the former "not pushed" was stale).** Windows (48 tests) and Linux container (48 tests, fresh PostgreSQL 18.7 database) verification passed. Task labels below use the canonical scheme (M1-B1, M1-B2, M1-C0, M1-C1, M1-C2, M1-C4, M1-C5, M1-C6, M1-F, M1-D/E; carry-over CO1-CO5); the legacy-to-canonical mapping is in `docs/development-plan.md`, section "Canonical task labels and legacy mapping". **Canonical status:** M1-B1 (`4c581cf`), M1-B2 (`201dc64`), M1-C0 CI-1 Credo and M1-C1 contexts, tokens, sessions (`93c9a64`) are committed and on `origin/feature/module-1-backend-b1`; M1-C2 HTTP authentication endpoints is committed locally as `c45e6a6` and not pushed (the owner-acceptance and GitHub Actions status of M1-C1 and M1-C2 are not recorded). The race-safety concurrency test belongs to M1-C1 (written per commit `93c9a64`; its CI job is M1-C6). M1-C4, M1-C5, M1-C6, M1-F and M1-D/E are not started. **The M1-C2 endpoints must not be treated as safe for public exposure until M1-C4 (rate limiting) is implemented and verified.**

**Module 1 task order (approved):** M1-C2 -> M1-C4 -> M1-C5 -> M1-C6 -> M1-F -> M1-D/E -> Module 1 completion review -> Module 2. M1-C5 is not blocked by M1-C4 in code; the approved sequence places it after. **M1-F must be complete before Module 2 begins.** M1-F sequence (S0 reconciled 2026-11-29): S1 Oban foundation; S2 reset context; S3 reset email worker; S4 forgot/reset routes, rate limits and OpenAPI regeneration; S5 `PATCH /api/v1/me`; S6 composite-FK migration (separate authorization); S7 reminder device and device management. Production reset delivery is unavailable until a provider is approved (D29).

**Phase 1 carry-over schedule (approved 2026-11-27; every item is Not verified until a recorded run proves it)**
- I1 i18n setup: before the mobile login and register screens. OAS1 OpenAPI Spex, OAS2 generated TypeScript types, OAS3 drift check: M1-C5 (legacy: Module 1 task C). SQ1 SQLite foundation (CO1): before Module 2 local persistence. CI-1 Credo: M1-C0 (legacy: Module 1 task B; committed `93c9a64`, GitHub Actions not run). CI-2 Dialyzer: M1-C6 (legacy: task C). CI-3 `:concurrency` job: M1-C6 (legacy: task C). LD1 LiveDashboard verification (development only): M1-C6 (legacy: task C).
- Assignments kept: Fake AI and BreakerSupervisor (CO2) in Module 4; fake location adapters (CO3) in Module 7; TaskSupervisor (CO4) in Module 2 or 7 as allocated; Presence (CO5) in Module 5 or 8 as allocated.
- Full table and open reading of the Phase 1 bullets: `docs/module-1-authentication.md` section 16.

**Rules**
1. The **Location Feasibility Gate** is **mandatory immediately before Phase 5 (Location Reminders)**. Location-reminder implementation **must not begin** until the geofencing feasibility test has **passed** and you have approved `docs/GEOFENCING_FINDINGS.md`. The gate does **not** block Phases 1–4.
2. Use the plain Expo implementation first. **No custom native module** unless physical-device testing documents a limitation and you approve a module as a separate decision.
3. Backend showcase features (households, claims, Channels, Oban, OTP) come **before** the hardest mobile work, so the core portfolio evidence exists even if device limits constrain the location features.

Repository layout:
```
server/   Phoenix app (+ Dockerfile)
mobile/   Expo app (TypeScript)
shared/   openapi/ · types/ (generated TS) · test-vectors/ (recurrence) · fixtures/places/ · fixtures/ai-eval/
loadtest/ k6 scripts + results
spikes/   throwaway geofencing PoC for the Location Feasibility Gate (not reused as production code)
docs/     specs, findings, performance report
docker-compose.yml · README.md
```

---

## Phase 1: Foundations

Agreed interpretation (2026-11-27): items assigned to later modules stay in the technical roadmap, but they block Phase 1 exit only where this section names them as a prerequisite. Every original Phase 1 item is listed below. None has been removed. Status values are as of the last recorded run; nothing is marked complete without verified evidence.

**1. Phase 1 exit requirements** (all must be complete and verified before Phase 1 is marked complete)
- **E1 Docker and fresh clone.** `docker-compose.yml` (Postgres, Phoenix dev), `.env.example`, seeds; `docker compose up` and `mix test` green on a fresh clone. *Status: Postgres service and `.env.example` exist; Phoenix is run natively (conflict C10); seeds and the fresh-clone check are not done.*
- **E2 Authentication.** Email/password auth, per-device session tokens, password reset via background email (Oban, D28 in `ARCHITECTURE.md`; local mailbox in development; production delivery blocked until a provider is approved, D29), login rate limiting (`docs/module-1-authentication.md`, slices A and B). *Status: in progress. M1-B1, M1-B2, M1-C0, M1-C1 committed (`4c581cf`, `201dc64`, `93c9a64`); M1-C2 HTTP endpoints committed locally (`c45e6a6`, not pushed). Login and register rate limiting is M1-C4 (not started); password reset is M1-F (not started). Not verified end to end.*
- **E3 Supervision and contexts.** Contexts skeleton (Accounts, Devices; M1-C1) and the RateLimiter in the supervision tree (M1-C4), which E2 requires. *Status: Accounts and Devices contexts committed in `93c9a64` (M1-C1); the RateLimiter is not started.*
- **E4 Mobile authentication.** Auth screens, secure token storage (expo-secure-store), mobile login. *Status: not started.*
- **E5 i18n.** English catalogue and RTL-safe style rules, required before any mobile auth screen (decision in section 2 below). *Status: decision recorded; not installed.*
- **E6 OpenAPI.** open_api_spex + Swagger UI; TypeScript types generated into `shared/`; drift check. *Status: not started. Scheduled in M1-C5 (legacy: Module 1 task C).*
- **E7 Mobile API client from generated types.** *Status: hand-written types exist for Module 0A; generated types depend on E6.*
- **E8 CI.** Format, ESLint, tsc and Jest run in GitHub Actions (present from Module 0A). Credo (M1-C0, committed in `93c9a64`; GitHub Actions has not run it), Dialyzer (M1-C6) and the ExUnit `:concurrency` job (M1-C6) are outstanding. *Status: partly present.*
- **E9 LiveDashboard.** Mounted only in development; verified and recorded (M1-C6; legacy: Module 1 task C). *Status: dependency present and dev route exists; verification not done.*

**Exit:** `docker compose up` + `mix test` green on a fresh clone; mobile app logs in.

**2. Carry-over requirements** (scheduled for later modules; not Phase 1 exit blockers; labels CO1-CO5 replace the former C1-C5, which collided with Module 1 labels)
- **CO1 SQLite database and migration foundation** (expo-sqlite, migration runner). Originally listed in the Phase 1 mobile shell; reclassified as a prerequisite of Module 2 local persistence (agreed 2026-11-27).
- **CO2 Fake AI adapters and BreakerSupervisor.** Module 4.
- **CO3 Fake location adapters.** Module 7.
- **CO4 TaskSupervisor.** Module 2 or 7, per the existing allocation.
- **CO5 Presence.** Module 5 or 8, per the existing allocation.

**3. Prerequisites that must be complete before each later module begins**
- **Before any mobile screen after Module 1:** E5 (i18n) in place.
- **Before Module 2:** Module 1 complete, which includes **M1-F complete** (auth context, endpoints, remaining auth slice, mobile session handling) and the Module 1 completion review; CO1 (SQLite foundation) as a prerequisite of the Module 2 mobile local-database work; CO4 if allocated to Module 2.
- **Before Module 4:** CO2 (Fake AI adapter and BreakerSupervisor); the M1-C4 RateLimiter (E3) reused for AI limits.
- **Before Module 5:** Module 1 complete (devices and auth); CO5 if allocated to Module 5.
- **Before Module 7:** the Location Feasibility Gate passed (rule 1); CO3 (fake location adapter); CO4 if allocated to Module 7.
- **Before the Phase 1 exit check:** E1–E9 verified, with recorded evidence.

**i18n decision (recorded 2026-11-27).** Library stack: **i18next**, **react-i18next**, **expo-localization** (device locale), **intl-pluralrules** (plural rules). English resources first. Structure resources per locale so languages can be added later. Styles use logical start/end properties so RTL layouts can be enabled later. Not installed; to be installed in the approved step (ARCHITECTURE D27).

## Phase 2: Reminders, Sync and Time Notifications
- Reminder aggregate, client-ID upsert, optimistic locking, idempotency keys, `change_seq` + advisory-lock ordered sync, `user:` channel events. *(Focused Module 2 MVP, 2026-12-08: client-ID upsert, idempotency keys and channel events are not Module 2. `change_seq` and advisory-lock ordered sync are Module 2. See `development-plan.md` Module 2.)*
- Recurrence subset as pure functions + StreamData properties + shared vectors (ExUnit and Jest).
- Mobile: outbox, delta sync, repeating-trigger + rolling-window scheduler, exact-alarm capability flow, acks, actionable notifications, notification events.
- Tests: optimistic-lock conflicts, idempotent replay race, sync-ordering concurrency test.
- **Physical iPhone tests of local time-based notifications** (simulator results don't count), using an Expo development build:

| # | Question | Test |
|---|---|---|
| N1 | Do local time notifications fire when the app is closed? | One-off + repeating triggers; app backgrounded, swiped away, device locked; also after reboot, after edit and after completion |
| N2 | Do notification actions work? | Done / Snooze with the app backgrounded and terminated; record whether an action must open the app (this also affects "I'll get it", ARCHITECTURE §7.6) |
| N3 | Offline? | Airplane mode with preloaded data: time notifications still fire |

Android equivalents (with and without exact-alarm permission; Doze via `adb shell dumpsys deviceidle force-idle`) run only if Android hardware is available.

**Exit:** time reminders work offline *(focused Module 2 MVP, 2026-12-08: offline writes are excluded from Module 2, clarified 2026-12-08: offline viewing of previously synchronised reminders from the local cache is in scope; offline creation and modification are excluded; no outbox in Module 2)*, with N1–N3 results from a physical iPhone recorded (device model, iOS version, Expo SDK version) and limitations documented; concurrency suite green.

## Phase 3: AI Interpretation with Oban
- Interpretation context, Gemini adapter (Req + structured output), versioned prompts, allowlists, Ecto validation, repair attempt.
- Async drafts: `InterpretDraft` worker (uniqueness, backoff, snooze on 429, cancel on permanent errors) → `interpretation_ready` channel event. Sync endpoint for comparison.
- CircuitBreaker + RateLimiter integration; Fake provider fault injection + dev endpoint.
- Tests: Req.Test failure matrix, breaker transitions, Oban outcome tests, supervised crash/restart tests.
- `mix geo.ai.eval` against ~100 English phrases.

**Exit:** retry/snooze/breaker demo script works; eval results recorded.

## Phase 4: Households, Claims and Real-Time Sync (core showcase)
- Households, invitations (local mailbox), seeded demo members (`mix geo.seed.demo`), roles/policies.
- Sharing, atomic claim / release / assign / complete, `ExpireClaims` cron, activity feed.
- `household:` channel with Presence; channel `claim`/`release`/`complete` request-reply.
- Mobile: household screens, live assignment updates, "I'll get it" action, presence indicators.
- **Concurrency tests** (ARCHITECTURE §12.1): two-user simultaneous claim ×200, 50-user claim storm, mixed operations, idempotent replay race, naive-implementation negative control, HTTP-level race, channel race.

**Exit:** concurrency suite reliably green across repeated CI runs; two-phone demo of a live claim.

## Location Feasibility Gate (mandatory, immediately before Phase 5)

Runs after Phase 4 and any other work scheduled before location reminders. **No Phase 5 implementation, backend or mobile, begins until this gate passes.**

A minimal throwaway Expo **development build** (not Expo Go) with local SQLite, **no backend**, and hard-coded test stores placed near the tester (generated coordinates), run on a **physical iPhone**. Simulator or simulated-location results don't count.

Privacy: the PoC must not transmit coordinates anywhere and must not log them beyond local test output. Coordinates, including the tester's home area, must not appear in committed files, findings, logs or screenshots.

Questions to answer:
| # | Question | Test |
|---|---|---|
| G1 | Does geofencing work when the app is backgrounded? | 5–20 test-store regions at 150 m; walk tests; record enter latency and misses |
| G2 | Does geofencing work after the process is terminated? | Swipe away vs system termination; also after reboot |
| G3 | Can nearby stores be refreshed while travelling? | Refresh region EXIT → re-plan from local SQLite in the background; verify the new region set stays within the iOS limit of 20; record the max usable radius |
| G4 | Do actions on geofence-triggered notifications work? | Done / Snooze / "I'll get it" with the app backgrounded and terminated |
| G5 | Offline? | Airplane mode with preloaded data: geofence notifications still fire |
| G6 | How does Android differ? | Same matrix, including swipe away, system kill and `am force-stop`, only if Android hardware is available; otherwise Android behaviour stays marked [V] |

Deliverable: **`docs/GEOFENCING_FINDINGS.md`** with a results table per question, device model and iOS version, Expo SDK version, logs/screenshots (no coordinates), the limitations found, recommended fallbacks, and an explicit **PASS** or **FAIL**. It also updates the location-related [C]/[A]/[V] tags in all docs, and may propose a native module (with justification) for a separate decision.

**Pass:** the pass criteria are agreed with you and written down **before** testing. As a minimum, a backgrounded app on a physical iPhone must deliver a local notification on entering a monitored test region (G1). You must approve the PASS result, including a fallback for every limitation found.

**Fail:** Phase 5 does not start. Fix and retest, or bring a proposal (changed scope or approach, or a native module) for a separate decision; the gate must still pass.

## Phase 5: Location Reminders with Fixture Places
- Places context: `Fixture` provider (curated JSON + `mix geo.places.generate`), category mappings, area cache, emulated 20-result cap + concurrent quadrant subdivision under Task.Supervisor, `FetchPlacesArea` worker.
- Saved places and specific-place reminders.
- Mobile: permission flows, geofence task, pure-function Planner (Jest-tested), refresh region, cooldowns, re-registration strategy from the gate findings, heartbeat; shared reminders included on the designated device.
- Optional: `Places.Google` adapter with field masks and the 28-day coordinate purge.

**Exit:** "buy milk" triggers near generated test stores in a field test; limitations match the gate findings.

## Phase 6: Reliability and Failure Recovery
- Maintenance crons (batched purges), Lifeline/Pruner configuration demo, telemetry events + LiveDashboard metrics.
- Chaos demo script: AI outage → breaker opens → jobs snooze → recovery → queue drains; kill RateLimiter/Breaker → restart; DB restart → reconnect + Lifeline rescue.
- Redaction filter + test; optional Sentry.
- Stretch: fallback push (ack-based) with receipts and duplicate guard.

**Exit:** recorded failure-recovery demo with logs/metrics.

## Phase 7: Performance and Load Testing
- k6 scenarios (ARCHITECTURE §13) against a prod-mode release in Docker Compose: sync reads, writes, claim storm with correctness assertions, channel fan-out latency, sync vs async AI pipeline under injected latency/429s.
- Tuning pass (DB pool size, Oban concurrency, indexes via `EXPLAIN ANALYZE`) with before/after numbers.

**Exit:** `docs/PERFORMANCE_REPORT.md` with **measured** results, environment details and conclusions.

## Phase 8: Portfolio Packaging
- README: purpose, architecture diagram (Mermaid), supervision tree, context map, ER diagram, key Elixir/Phoenix decisions and trade-offs, how concurrency is guaranteed, Oban configuration, test strategy, measured performance summary, known limitations (from physical-device testing), honest scope notes.
- Docker setup instructions; a 15-minute reviewer demo script.
- Optional: LiveView demo console (run a claim race with N simulated users, toggle fault injection, watch the activity feed and Oban queues live).
- Optional: low-cost demo deployment; short demo video.
- Arabic catalogue + RTL pass as a localisation demonstration (optional).

---

## Effort Notes
Phases 1–4 deliver the core backend portfolio evidence. Phase 5 depends on the Location Feasibility Gate. If the gate passes with limitations, Phase 5 ships with those documented constraints and approved fallbacks instead of native work, unless you approve a native module. If the gate fails, Phase 5 does not start.
