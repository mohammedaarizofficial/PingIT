# GeoReminder – Development Roadmap

Status: **Revision 3 — portfolio scope** · Last updated 2026-11-24.

**Rules**
1. Phase 0 is a **mandatory gate**. No main application code until `docs/PHASE0_FINDINGS.md` exists and you approve it.
2. Use the plain Expo implementation first. **No custom native module** unless Phase 0 documents a limitation and you approve a module as a separate decision.
3. Backend showcase features (households, claims, Channels, Oban, OTP) come **before** the hardest mobile work, so the core portfolio evidence exists even if device limits constrain the location features.

Repository layout:
```
server/   Phoenix app (+ Dockerfile)
mobile/   Expo app (TypeScript)
shared/   openapi/ · types/ (generated TS) · test-vectors/ (recurrence) · fixtures/places/ · fixtures/ai-eval/
loadtest/ k6 scripts + results
spikes/   Phase 0 throwaway PoC (not reused as production code)
docs/     specs, findings, performance report
docker-compose.yml · README.md
```

---

## Phase 0: Mobile Feasibility Proof of Concept (mandatory gate)

A minimal Expo dev build with local SQLite, **no backend**, and hard-coded test stores placed near the tester (generated coordinates).

Questions to answer:
| # | Question | Test |
|---|---|---|
| Q1 | Do local time notifications fire when the app is closed? | One-off + repeating triggers; app backgrounded, swiped away, device locked; Android with and without exact-alarm permission; Doze (`adb shell dumpsys deviceidle force-idle`) |
| Q2 | Does geofencing work when the app is backgrounded? | 5–20 test-store regions at 150 m; walk tests; record enter latency and misses |
| Q3 | Does geofencing work after the process is terminated? | Android: swipe away, system kill, `am force-stop`; iOS (if available): swipe away vs system termination. Also after reboot |
| Q4 | How do Android and iOS differ? | Same matrix on both (iOS only if a device and Apple Developer membership are available) |
| Q5 | Can nearby stores be refreshed while travelling? | Refresh region EXIT → re-plan from local SQLite in the background; verify the new region set; record the max usable radius |
| Q6 | Do notification actions work in the background? | Done / Snooze / "I'll get it" with the app backgrounded and terminated |
| Q7 | Offline? | Airplane mode with preloaded data: time and geofence notifications still fire |

Deliverable: **`docs/PHASE0_FINDINGS.md`** with a results table per question, device models and OS versions, Expo SDK version, logs/screenshots, the limitations found, and recommended fallbacks. It also updates the [C]/[A]/[V] tags in all docs, and may propose a native module (with justification) for a separate decision.

Exit: you approve the findings and the final scope.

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

**Exit:** time reminders work offline per the Phase 0 behaviour; concurrency suite green.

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

## Phase 5: Location Reminders with Fixture Places
- Places context: `Fixture` provider (curated JSON + `mix geo.places.generate`), category mappings, area cache, emulated 20-result cap + concurrent quadrant subdivision under Task.Supervisor, `FetchPlacesArea` worker.
- Saved places and specific-place reminders.
- Mobile: permission flows, geofence task, pure-function Planner (Jest-tested), refresh region, cooldowns, re-registration strategy from Phase 0, heartbeat; shared reminders included on the designated device.
- Optional: `Places.Google` adapter with field masks and the 28-day coordinate purge.

**Exit:** "buy milk" triggers near generated test stores in a field test; limitations match the Phase 0 findings.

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
- README: purpose, architecture diagram (Mermaid), supervision tree, context map, ER diagram, key Elixir/Phoenix decisions and trade-offs, how concurrency is guaranteed, Oban configuration, test strategy, measured performance summary, known limitations (from Phase 0), honest scope notes.
- Docker setup instructions; a 15-minute reviewer demo script.
- Optional: LiveView demo console (run a claim race with N simulated users, toggle fault injection, watch the activity feed and Oban queues live).
- Optional: low-cost demo deployment; short demo video.
- Arabic catalogue + RTL pass as a localisation demonstration (optional).

---

## Effort Notes
Phases 1–4 deliver the core backend portfolio evidence. Phase 5 depends most on Phase 0 results. If device limits are severe, Phase 5 ships with documented constraints instead of native work, unless you approve a native module.
