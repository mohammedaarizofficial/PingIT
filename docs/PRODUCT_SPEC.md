# PingIT – Product Specification

Status: **Revision 3 — portfolio scope, pending final approval** · Last updated 2026-11-24

### Status legend (used in all docs)
| Tag | Meaning |
|---|---|
| **[C] Confirmed** | Stated in current vendor/platform documentation (checked 2026-11-24; sources in ARCHITECTURE.md §16). Still re-checked on real devices (time notifications in roadmap Phase 2; geofencing at the Location Feasibility Gate). |
| **[A] Assumption** | Our design hypothesis. Reasonable, but unproven for this project. |
| **[V] Verify** | Unknown or uncertain. Resolved by a physical-device test or a spike before we depend on it. |

---

## 1. Purpose and Scope

PingIT is a **portfolio and technical demonstration project**. Its primary goal is to show real engineering ability in **Elixir, Phoenix and backend engineering**, through a working mobile application. A commercial release is **not** planned.

That means:
- **In scope:** a well-architected, functional, tested system. Specifically: concurrency control, OTP fault tolerance, background processing, real-time sync, structured AI output, documented APIs, and measured performance.
- **Out of scope:** production infrastructure, commercial hosting, app-store submission, legal/compliance work, and paid third-party dependencies that aren't needed to demonstrate the functionality.
- **Kept as design discipline:** privacy-by-design (no location history on the server), provider-independent interfaces and respect for provider terms. These are part of good architecture, not only of compliance.

### What the project must demonstrate
| Capability | Where it shows |
|---|---|
| Functional programming in Elixir | Pure domain modules (recurrence, planner rules, validation) with property tests |
| Phoenix architecture | Contexts as boundaries, thin controllers/channels, adapters behind behaviours |
| Concurrent request handling | Load tests with measured throughput/latency |
| Transactions & concurrency control | Atomic claim, idempotency keys, optimistic locking, ordered sync |
| OTP supervision & fault tolerance | Supervision tree, circuit breaker, ETS rate limiter, crash/recovery tests |
| Background processing | Oban queues, retries, snoozing, uniqueness, cron cleanup, failure injection |
| Real-time communication | Phoenix Channels + Presence for household sync |
| AI integration | Gemini structured output, validation, repair, fallbacks |
| API design & testing | OpenAPI spec, generated TS types, contract checks, concurrency/failure tests |

## 2. Product Concept

The user types a reminder in natural language. The system:
1. Interprets it into a structured reminder (task, reminder category, trigger type, time/recurrence, suggested place categories).
2. Shows the interpretation for confirmation. **Nothing is activated without user confirmation.**
3. Delivers it on the device at the right time, on a recurrence, or near a relevant place, including any nearby store of a category ("buy milk" → grocery stores).
4. Optionally shares it with a household. Opted-in members may be prompted near relevant places; **the first to claim it becomes responsible**, and everyone sees this in real time.

## 3. Platforms

- **Initial target platform: iOS** (decided 2026-11-27). The mobile app is React Native + Expo (development builds). Android may be supported later; the backend must stay OS-independent so that this is possible without redesign. The geofencing build route (EAS or local Mac) stays open until the Location Feasibility Gate approaches.
- Backend runs locally with **Docker Compose**. Deployment is deferred; an optional low-cost demo deployment may be added at the end.
- **English first**, built localisation-ready (string catalogues, RTL-safe layouts) for later Arabic support.

## 4. Reminder Types

| Type | Example | Trigger |
|---|---|---|
| One-off time | "Call mum at 6pm tomorrow" | Local date-time |
| Recurring time | "Take vitamins every weekday at 8" | Supported recurrence subset |
| Specific place | "When I get to the demo store, return the shirt" | Geofence around one chosen place |
| Saved place | "When I get home, take the bins out" | Geofence around a user-defined place |
| Category place | "Remind me to buy milk" | Geofences around nearby stores of a category |
| Shared errand | "Someone needs to buy milk" | Opted-in members' devices; first claim wins |

**Reminder content (Module 2 rules, approved):** a reminder's task is at most **100 graphemes**; its notes are at most **500 graphemes**. Both fields reject C0 and C1 control characters, except tab and newline. These limits are enforced in the backend application layer; the database columns are plain `text`.

**Reminder categories (Module 2 allowlist, approved):** `shopping` (Shopping), `errand` (Errand), `health` (Health), `work` (Work), `home` (Home), `finance` (Finance), `personal` (Personal). Only active categories are returned to clients. Place categories are a separate vocabulary, defined in Module 7.

**Place data:** initially from **test grocery-store datasets** (curated fixtures plus synthetic stores generated around a tester's real location). Google Places is an optional adapter behind the same interface.

## 5. Core User Flows

### 5.1 Create
Free text → saved as a draft → **interpreted asynchronously by an Oban job** → proposal pushed to the device over a Phoenix Channel → user confirms or edits → `active`. If the channel isn't connected, the result arrives via sync. A synchronous interpret endpoint also exists for comparison in latency tests.

### 5.2 Time reminder
Local notification at the scheduled time (Done / Snooze). Exact on iOS **[C]**. On Android, exact only with the optional exact-alarm permission **[C]**; otherwise approximate, with no promised bound.

### 5.3 Location reminder
Approaching a matching store → local notification (Done / Snooze / Not here). Fixture stores may show their names. Google-sourced places use generic wording, because Google names may not be stored **[C]**.

### 5.4 Household sharing
1. Register → create a household → invite members (invite link), or use **seeded demo members**.
2. Each member designates **one reminder device** and opts in to monitoring shared location reminders.
3. Share a reminder with the household.
4. Members near relevant stores may each be prompted (local, on-device).
5. **"I'll get it"** → the server accepts exactly one claim atomically; the others get "Sara is getting it".
6. Claim, completion and edits appear **in real time** on all members' devices (Channels). Presence shows who is online. Presence covers online status only, never location.
7. No continuous location tracking, and no member location ever sent to the server.

### 5.5 Accounts
Email + password registration and login; password reset via email (local dev mailbox). Social login is deferred.

## 6. Functional Requirements

- FR1 Natural-language creation via async AI interpretation, with mandatory confirmation.
- FR2 One-off and recurring time reminders delivered locally, offline-capable.
- FR3 Saved-place and specific-place reminders.
- FR4 Category-place reminders using the place-provider interface (fixture provider first).
- FR5 Actionable notifications.
- FR6 Households: create, invite/seed, share, assign, claim, release, complete, activity feed, real-time sync, presence.
- FR7 Email/password accounts; one designated reminder device per user; sync across devices.
- FR8 Cleanup jobs (expired data, stale claims, old logs).
- FR9 Developer-facing: OpenAPI docs, LiveDashboard, failure-injection switches (dev only).

## 7. Non-Functional Requirements

| Area | Requirement |
|---|---|
| Correctness under concurrency | Exactly one successful claim per shared reminder, proven by tests under real parallel transactions. |
| Fault tolerance | AI provider failures never crash request handling; jobs retry/snooze; supervised processes recover. |
| Privacy by design | No server-side location history; only coarse area keys for place discovery. |
| Offline | Time and location reminders fire without network once data is on the device. |
| Performance | Targets defined and **measured** in the performance report (ARCHITECTURE §13). |
| Testability | Every external provider has a Fake/fixture adapter; CI runs without API keys. |
| Localisation-ready | No hard-coded UI strings; RTL-safe styles; locale passed to AI and server messages. |

## 8. Non-Goals

App-store release · production hosting · legal/compliance programmes · social login · continuous location tracking · web client for end users · custom native modules (unless physical-device testing proves they're needed **and** you approve) · Redis/Kafka · microservices.

## 9. Platform Constraints (to be confirmed by physical-device testing)

| Constraint | Status |
|---|---|
| iOS max 20 monitored regions; Android max 100 | [C] |
| Android (Expo): app terminated by the user is not restarted by geofence events | [C] |
| iOS: system relaunches a terminated app for geofence events | [C]; after user force-quit [V] |
| Android exact alarms need user-granted permission (Android 14+ denied by default) | [C] |
| Background notification action handling is Android-only in Expo | [C] |
| Duplicate notifications possible if an ack is lost and fallback push is used | [A] documented |

## 10. Success Criteria (portfolio)

- A reviewer can clone the repository, run `docker compose up`, run the tests, and follow a scripted demo within ~15 minutes.
- Concurrency tests prove single-winner claims across repeated runs.
- Failure-injection demo shows retries, snoozing, circuit breaking and recovery.
- Performance report contains **actual measured numbers** with hardware and method.
- Physical-device findings document real iPhone behaviour (time notifications; geofencing from the Location Feasibility Gate), plus Android if hardware allows.
