# PingIT – Development Roadmap

Status: **Revision 3 — portfolio scope** · Last updated 2026-11-27 (geofencing feasibility test moved to a gate before Phase 5).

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
- `docker-compose.yml` (Postgres, Phoenix dev), `.env.example`, seeds.
- Phoenix app with contexts skeleton, supervision tree (RateLimiter, BreakerSupervisor, TaskSupervisor, Presence), Fake adapters, LiveDashboard.
- Email/password auth, per-device session tokens, password reset via the local mailbox, login rate limiting.
- open_api_spex + Swagger UI; TS type generation into `shared/`; drift check.
- GitHub Actions: format, Credo, Dialyzer, ExUnit (sandboxed + `:concurrency` job), ESLint, tsc, Jest.
- Mobile shell: auth screens, secure token storage, SQLite migrations, i18n setup (English catalogue, RTL-safe style rules), API client from generated types.

**Exit:** `docker compose up` + `mix test` green on a fresh clone; mobile app logs in.

## Phase 2: Reminders, Sync and Time Notifications
- Reminder aggregate, client-ID upsert, optimistic locking, idempotency keys, `change_seq` + advisory-lock ordered sync, `user:` channel events.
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

**Exit:** time reminders work offline, with N1–N3 results from a physical iPhone recorded (device model, iOS version, Expo SDK version) and limitations documented; concurrency suite green.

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
