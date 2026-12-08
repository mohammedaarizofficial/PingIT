# PingIT – Architecture

Status: **Revision 3 — portfolio scope** · Last updated 2026-11-24
No application code existed when this revision was written (a Phoenix skeleton now exists in `server/`; see the repository structure in the root `CLAUDE.md`). Tags **[C]/[A]/[V]** are defined in PRODUCT_SPEC.md and sourced in §16.

---

## 1. Decision Register

| # | Decision | Status |
|---|---|---|
| D1 | Devices deliver time and location notifications **locally**. | Kept |
| D2 | Geofence selection/evaluation **only on the device**. No continuous tracking, no server-side location history. | Kept |
| D3 | **Modular monolith**: one Phoenix app, one PostgreSQL database. No microservices, **no Redis/Kafka** (Postgres + OTP cover queues, PubSub, rate limiting). | Kept |
| D4 | AI behind a provider behaviour; schema-constrained output; Ecto validation; **user confirmation required**. AI never outputs coordinates or registers geofences. | Kept |
| D5 | Place data behind `Places.Provider`. **Fixture provider first** (test grocery datasets); Google adapter optional; Google retention rules apply if it's enabled. | Revised |
| D6 | REST is the correctness path. **Channels carry changes in real time** (payload + `change_seq`); clients fall back to REST sync on gaps or reconnects. | Revised |
| D7 | Offline-first device store (expo-sqlite). | Kept |
| D8 | PostGIS optional; not used initially. | Kept |
| D9 | Expo development builds (EAS or local). | Kept |
| D10 | Fallback push is a **stretch goal**; duplicate risk documented. | Revised |
| D11 | Households with **atomic first-claim-wins**, Channels + Presence sync, one designated reminder device per user. | Kept, emphasised |
| D12 | OpenAPI via open_api_spex; generated TS types in `shared/`. | Kept |
| D13 | **Email + password** auth (opaque, hashed, per-device session tokens). Revised 2026-11-27 with D21–D26 (Module 1 plan). | Revised |
| D21 | Hand-written `Accounts` and `Devices` contexts. The generated browser/session code from `mix phx.gen.auth` is not used. | Decided 2026-11-27 |
| D22 | Password hashing: **Argon2id via `argon2_elixir`**, production parameters set explicitly from an OWASP-based benchmark, reduced parameters in test config only. Passwords: 12 characters minimum, 1024 bytes maximum, no 72-byte limit. A Windows and Linux native-build check is a prerequisite before any hashing code. Probe 2026-11-27: `argon2_elixir` **5.0.0** (latest on Hex) fetched and compiled its native library, and an Argon2id hash/verify round trip passed, in a disposable Linux container with Elixir 1.20.5 / OTP 29. **Windows native build verified** on 2026-11-27 (Visual Studio 2026 Build Tools, MSVC 19.52, Windows SDK 10.0.26100.0, Elixir 1.20.5 / OTP 29; dev and prod builds). Task B1 (2026-11-28) added `{:argon2_elixir, "~> 5.0"}` (lock pins 5.0.0) and set production parameters to Argon2id, m_cost 15 (32768 KiB), t_cost 2, parallelism 1. These are OWASP-minimum values, not yet benchmarked. CI run on Linux still outstanding. | Decided 2026-11-27; Linux and Windows native builds verified; CI run outstanding |
| D23 | Mobile routing: **Expo Router**, migrated from the `App.tsx` scaffold (migration documented in `module-1-authentication.md` §9.4). | Decided 2026-11-27 |
| D24 | Mobile testing: **Jest and React Native Testing Library** (formally adopted; resolves conflict C5). | Decided 2026-11-27 |
| D25 | Registration is generic: the same `202` response for new and duplicate emails; no email verification in the first slice; login errors are generic. | Decided 2026-11-27 |
| D26 | Device association on tokens is **logical session management**, not cryptographic device binding. | Decided 2026-11-27 |
| D27 | Mobile i18n: **i18next**, **react-i18next**, **expo-localization** (device locale), **intl-pluralrules** (plural rules). English resources first; per-locale resource files so languages can be added; logical start/end styles so RTL can be enabled later. Not installed yet. | Decided 2026-11-27 |
| D28 | M1-F background jobs: **Oban** for asynchronous reset-email delivery. Approved 2026-11-29; not installed. Dependency, configuration and migration belong to M1-F S1. Job arguments carry only `user_id` (`nil` for unknown accounts); raw reset tokens are never persisted in job args, logs or telemetry. | Approved 2026-11-29 |
| D29 | Production email provider **deferred** (2026-11-29). No provider or credentials selected. Production reset delivery is unavailable; the production forgot route returns `503 service_unavailable` until a provider is approved and configured. Development and test adapters must not be used in production. | Deferred |
| D30 | M1-F composite ownership FKs: `devices(user_id, id)` unique index; composite FKs from `users` and `user_tokens` to `devices`. Approved in principle 2026-11-29; migration requires existing-data validation and separate authorization (M1-F S6). Application-level checks remain mandatory. | Approved in principle |
| D14 | **Docker Compose locally**; hosting deferred. | Revised |
| D15 | A real-device iOS geofencing PoC is a **mandatory gate immediately before location reminders** (DEVELOPMENT_ROADMAP, Location Feasibility Gate); no location-reminder implementation begins until it passes. Simpler Expo implementation first; **no custom native module** unless device testing documents the need and it's approved. | Revised |
| D16 | **Async-first AI**: interpretation runs in Oban; result delivered over Channels. Sync endpoint kept for latency comparison. | New |
| D17 | **OTP showcase components**: ETS rate limiter, AI circuit breaker, Task.Supervisor fan-out, Presence, each with crash/recovery tests. | New |
| D18 | **Performance report** from real load tests (k6) against a prod-mode release in Docker. | New |
| D19 | Localisation-ready from day one (English only at first). | New |
| D20 | **Initial target platform is iOS** (decided 2026-11-27). Android may be supported later. The backend stays OS-independent. Test device and build route (EAS or Mac) are still to be confirmed (U1). | Decided |

---

## 2. Technology Stack

| Layer | Choice |
|---|---|
| Backend | Elixir, Phoenix, Ecto, Oban, Phoenix Channels + Presence, Req, open_api_spex, argon2_elixir (Argon2id, D22), Swoosh (local mailbox in dev; production provider deferred, D29), Oban (M1-F reset-email delivery, D28; not yet installed), Phoenix LiveDashboard |
| Database | PostgreSQL (Docker Compose) |
| AI | Gemini API via Req behind `Interpretation.Provider`; Fake provider with failure injection |
| Places | `Places.Provider`: `Fixture` (default), `Google` (optional) |
| Mobile | React Native, Expo, TypeScript, Expo Router (D23), expo-location, expo-task-manager, expo-notifications, expo-sqlite, expo-secure-store, expo-crypto (random UUIDv4 device ids), i18next + react-i18next + expo-localization + intl-pluralrules (D27) |
| Auth (backend) | `argon2_elixir` (Argon2id, D22); hand-written Accounts and Devices contexts (D21); reset-email delivery via Oban (D28) |
| Testing | ExUnit, StreamData (property tests), Phoenix.ChannelTest, Oban.Testing, Req.Test stubs, Jest, React Native Testing Library (D24), k6 (load) |
| Tooling | Docker Compose, GitHub Actions, Credo, Dialyzer, ESLint, tsc |
| Optional | Sentry (with redaction), Oban Web **[V: licence/availability for the chosen version]** |

---

## 3. System Overview

```
┌──────────────────────── Mobile (Expo dev build) ────────────────────────┐
│ UI (i18n, RTL-safe) ── Domain services ── SQLite (reminders, households,│
│                                            places, regions, outbox)     │
│ Background: GEOFENCE_TASK · notification task · Planner · Scheduler     │
│ Sync: REST delta-sync + outbox │ Channel client (user + household)      │
└──────────┬─────────────────────────────────────────▲────────────────────┘
           │ HTTPS (bearer)          WSS (Channels)  │
┌──────────▼─────────────────────────────────────────┴────────────────────┐
│ Phoenix (single release)                                                │
│  Web:  REST controllers (/api/v1) · UserSocket · UserChannel ·          │
│        HouseholdChannel · Presence · OpenAPI (/api/openapi, Swagger UI) │
│  Contexts: Accounts · Devices · Households · Reminders · Scheduling ·   │
│            Interpretation · Places · Notifications · Sync               │
│  OTP: RateLimiter (ETS) · CircuitBreaker (per AI provider) ·            │
│       TaskSupervisor · PubSub · Presence                                │
│  Oban: interpret · places · notifications · scheduler · maintenance     │
└──────────┬────────────────────────────────────────┬─────────────────────┘
   PostgreSQL (data + Oban jobs)          Gemini API · (optional) Google Places · (stretch) Expo Push
```
A Mermaid version of these diagrams is planned for the README (Phase 8).

---

## 4. Device vs Backend Responsibilities

| Concern | Device | Backend |
|---|---|---|
| NL interpretation | Submits draft text, timezone, local now, locale | Oban job calls the AI, validates, publishes the proposal |
| Reminder data | Replica + outbox | ✅ Source of truth, locking, ordering |
| Time notifications | ✅ Local scheduling | (stretch) fallback push |
| Location | ✅ Device only | ❌ Never received; only coarse area keys |
| Place discovery | Requests candidates for area keys | ✅ Provider calls, caching, limits |
| Geofencing | ✅ Planner, events, cooldowns | — |
| Household claims | Sends claim | ✅ Atomic arbitration + real-time broadcast |
| Presence | Joins household channel | ✅ Tracks online members (no location) |

---

## 5. Backend Design

### 5.1 Contexts
```
lib/pingit_server/
  accounts/        users, password hashing, session tokens, password reset
  devices/         devices, designated reminder device, capabilities, schedule acks
  households/      households, memberships, invitations, roles, demo seeding
  reminders/       reminder aggregate, sharing, assignments/claims, activity, idempotency
  scheduling/      recurrence subset (pure functions), timezone handling
  interpretation/  provider behaviour, prompts, validation, circuit breaker, logs
  places/          taxonomies, provider behaviour (Fixture, Google), area cache, subdivision
  notifications/   notification events, (stretch) push
  sync/            change feed, cursors, scopes
  infra/           rate limiter, telemetry, redaction
lib/pingit_server_web/
  controllers/api/v1 · channels/ · plugs/ (auth, rate limit, idempotency) · openapi/
```
Rules: controllers and channels call context functions only; contexts expose plain-data APIs; cross-context calls go through public functions (optionally enforced by `boundary`). Pure modules (recurrence, validation, subdivision math, claim policy) are kept side-effect free and property-tested.

### 5.2 Supervision tree
```
PingitServer.Application (one_for_one)
 ├─ PingitServerWeb.Telemetry
 ├─ PingitServer.Repo
 ├─ {Phoenix.PubSub, name: PingitServer.PubSub}
 ├─ PingitServer.Infra.RateLimiter          GenServer owning an ETS token-bucket table + periodic sweep
 ├─ PingitServer.Interpretation.BreakerSupervisor (one_for_one)
 │    └─ CircuitBreaker (per provider)     closed → open after N failures → half-open probe
 ├─ {Task.Supervisor, name: PingitServer.TaskSupervisor}   places fan-out, async side effects
 ├─ {Oban, ...}
 ├─ PingitServerWeb.Presence
 └─ PingitServerWeb.Endpoint
```
Failure behaviour (each covered by a test):
| Failure | Expected behaviour |
|---|---|
| RateLimiter crashes | Restarted by the supervisor; the ETS table is recreated empty, so limits briefly reset. The trade-off is documented (alternative: table heir). |
| CircuitBreaker crashes | Restarted in the `closed` state; requests continue. |
| AI provider down/slow | Breaker opens. Oban jobs **snooze** instead of burning attempts; the sync endpoint returns `503 provider_unavailable` immediately. |
| Places fan-out task crashes/times out | `Task.Supervisor.async_stream_nolink` with timeout. Partial results are discarded and the job retries. |
| DB connection loss | Repo pool reconnects. Oban Lifeline rescues orphaned jobs. |
| Channel process crash | The client rejoins automatically and resyncs from its cursor. |

### 5.3 Concurrency-control techniques (showcase)
| Technique | Used for |
|---|---|
| Partial unique index + `INSERT … ON CONFLICT DO NOTHING` | One active assignment per reminder (claims) |
| `SELECT … FOR UPDATE` | Reminder state checks during claim/complete |
| Optimistic locking (`lock_version`, `Ecto.Changeset.optimistic_lock/2`) | Edits from multiple devices/members |
| Idempotency keys (unique `(user_id, key)` row) | Safe retries of claims and creates, including concurrent replays |
| `pg_advisory_xact_lock(scope)` + sequence | Gap-free sync ordering per user/household |
| Oban unique jobs | No duplicate AI interpretation / place fetches |
| ETS atomic counters (`:ets.update_counter`) | Lock-free rate limiting |

---

## 6. Places and Location Data

### 6.1 Provider interface
```elixir
@callback nearby(categories :: [String.t()], circle :: %{lat: float, lng: float, radius_m: pos_integer},
                 opts :: keyword) :: {:ok, [place]} | {:error, term}
@callback search(query :: String.t(), bias :: area_key, opts :: keyword) :: {:ok, [place]} | {:error, term}
```
- **`Places.Fixture` (default):** reads `shared/fixtures/places/*.json` (curated demo stores) plus stores generated by `mix geo.places.generate --lat --lng --count --categories`. The generator gives a tester real stores near their home for the Location Feasibility Gate and field demos. Generated data is not Google content, so names are allowed. It **emulates a 20-result cap**, so the subdivision code path is exercised without Google.
- **`Places.Google` (optional):** Nearby Search (New), enabled only if an API key is configured.

### 6.2 Area keys, geometry and the 20-result limit
- Area key = geohash precision 5 (~4.9 km cell at the equator; ~4.4 km wide at 25°N). It is internal only, used for caching and request coarsening.
- Queries use the cell's **circumscribed circle**; results are filtered to the cell's bounds. Google's `locationRestriction` is a circle of 0–50,000 m **[C]**.
- At most **20 results** per query (`maxResultCount` 1–20, no documented pagination) **[C]**. A saturated result triggers a quadrant split (depth ≤ 2, ≤ 21 calls), executed concurrently under `Task.Supervisor` with a per-call timeout, de-duplicated by place ID.

### 6.3 Google retention rules (apply only when the Google adapter is enabled)
| Data | Rule [C] | Handling |
|---|---|---|
| Place ID | Storable indefinitely | Stored |
| Lat/lng | Cache ≤ 30 consecutive days | Expire at 28 days; daily purge job (server + device) |
| Name/address/other content | Do not store | DB check constraint forbids it for `provider = 'google'`; live fetch for display with attribution |
| Field masks | Required | `places.id,places.location,places.types` |

The legal question of whether Google allows using its coordinates for geofencing is **not pursued** in portfolio scope. The fixture provider is the default, so the project doesn't depend on that answer.

### 6.4 Discovery flow
```
Category reminder active → device computes area key + 8 neighbours
→ POST /places/candidates {areas, place_categories}
→ cache fresh? return : enqueue FetchPlacesArea (Oban, unique per area+category+provider)
→ result returned (or "pending" + Channel event places_ready)
→ device stores candidates → Planner runs
```

---

## 7. Device Delivery

### 7.1 Platform facts
| Fact | Status |
|---|---|
| iOS 20 regions / Android 100 geofences | [C] |
| Enter/Exit events only | [C] |
| iOS relaunches a terminated app for geofence events | [C]; after force-quit [V] |
| **Android (Expo): terminated app not restarted on geofence events** | [C] |
| Behaviour after reboot | [V] |
| expo-location doesn't expose a maximum region radius | [C] |
| Background location unsupported in Expo Go → dev build required | [C] |
| Geofence task defined at module top level | [C] |

**Policy (D15):** the Location Feasibility Gate tests the plain Expo implementation first and documents its limits. A native module (e.g. an Android BroadcastReceiver-based geofence handler) is **only proposed afterwards**, as a separate decision for your approval. Without one, the documented fallback is: re-register geofences on every app launch, and tell the user that location reminders resume when the app is opened.

### 7.2 Geofence Planner (hypothesis)
```
L = iOS 19+1, Android 60+1 [A]; refresh radius cap R_max = configured (e.g. 2–3 km) [A]
1. Targets: specific/saved places + candidates for active category reminders
   (shared reminders only on the user's designated device, if opted in)
2. Merge per place; drop cooled-down / snoozed / claimed-by-others / expired
3. Nearest L-1 from one location fix
4. Refresh region at the user's position, radius clamp(farthest, 500 m, R_max), EXIT event
5. startGeofencingAsync(task, regions) (replaces the full set)
```
Background re-planning uses only local SQLite data (neighbour areas are prefetched). The planner's selection logic is a **pure function** in TypeScript, unit-tested with Jest.

### 7.3 Event handling
ENTER → look up reminders for the place → filter → one grouped local notification → cooldown + event written in one SQLite transaction (idempotent). EXIT(refresh) → re-plan.

### 7.4 Time notifications
- Repeating triggers where expressible: DAILY, MONTHLY (both platforms), WEEKLY/YEARLY (Android), CALENDAR (iOS) **[C]**. Bounded or complex rules are expanded one-off.
- iOS rolling window ≤ 50 pending (iOS keeps 64 **[C: Apple docs]**).
- Android exact alarms: optional user-granted capability, re-checked on each launch **[C]**. Best-effort otherwise.
- Deterministic delivery ID `r:{reminder}:o:{occurrence}:v:{version}`; schedule acks sent to the server.

### 7.5 Fallback push (stretch)
Ack-based push to the designated device via Expo Push. Duplicate scenario (lost ack) documented; DB unique `(device_id, delivery_id)`. Included only if time permits after Phase 6 core goals, because it demonstrates Oban receipt-polling and uniqueness.

### 7.6 Notification actions
Background action handling is Android-only in Expo **[C]**. On iOS, network actions ("I'll get it") open the app (`opensAppToForeground`) unless physical-device testing (roadmap Phase 2, N2; gate G4) shows otherwise.

---

## 8. Households and Real-Time Sync

### 8.1 Model
`households`, `household_members` (role, `monitor_shared_location`), `household_invitations`, `users.reminder_device_id`, `shared_reminders`, `reminder_assignments` (≤ 1 active per reminder), `reminder_activity` (no location data). Seeds: `mix geo.seed.demo` creates a household with demo members and shared reminders.

### 8.2 Claim: first successful claim wins
```elixir
# Reminders.claim(reminder_id, user, device_id, idempotency_key)
Repo.transaction(fn ->
  lock_global_exclusive!()             # global exclusive key before row locks (§8.4, §8.5)
  reminder = lock_reminder!(reminder_id)               # SELECT ... FOR UPDATE
  :ok = Policy.can_claim?(reminder, user)              # pure: active, shared, member, not completed
  case insert_assignment(reminder, user, device_id) do # INSERT ... ON CONFLICT (reminder_id)
    {:ok, assignment} ->                               #   WHERE status = 'active' DO NOTHING
      bump_change_seq!(reminder); log_activity!(...)
      assignment
    :conflict -> Repo.rollback({:already_claimed, current_assignee(reminder_id)})
  end
end)
# after commit: broadcast "assignment_changed" to household:<id>
```
- The **partial unique index is the guarantee**; `FOR UPDATE` and policy checks give clear error semantics. Correctness doesn't depend on application-level locks, and holds across nodes.
- Broadcast happens **after commit**, so clients never see uncommitted state.
- Claims are accepted over REST (`POST /reminders/:id/claim`) **and** over the channel (`push("claim", …)` with a reply). Both call the same context function, which shows thin transport layers.
- Claim expiry: Oban cron job `ExpireClaims` releases claims older than 24 h with an activity entry.

### 8.3 Channels
| Topic | Join rule | Events (server → client) |
|---|---|---|
| `user:<user_id>` | token's user | `reminder_changed`, `interpretation_ready {reminder_id, proposal}`, `places_ready`, `force_logout` |
| `household:<id>` | active member | `reminder_changed`, `assignment_changed {reminder_id, assignment, change_seq}`, `activity_added`, Presence diffs |

- Payloads include the changed resource and its `change_seq`. If a client reconnects or is uncertain of its state, it calls `GET /api/v1/sync?cursor=`. A gap in one user's visible `change_seq` values does not by itself trigger a resync, because the sequence is global. Correctness always comes from REST.
- Presence tracks `{user_id, display_name, online_at}` only.
- Client → server over the channel: `claim`, `release`, `complete` (reply `ok`/`error`), with idempotency keys.

### 8.4 Sync ordering

**Focused Module 2 MVP (approved 2026-12-08).** The `change_seq` sequence and `GET /api/v1/sync` are Module 2 scope. The ordering rule below is part of that scope. For the MVP, allocation is performed by an application-level Elixir ChangeFeed helper in one transaction, under the same global advisory lock, with no database triggers for `change_seq` or `lock_version`. The sequence uses `CACHE 1`. Implemented 2026-12-08 in `server/lib/pingit_server/reminders/change_feed.ex`. The commit-ordering guarantee is covered by the `:concurrency` test `server/test/pingit_server/reminders_sync_concurrency_test.exs`. Outbox, Phoenix Channels and Presence stay in Module 8.
A global `change_seq` sequence (`CREATE SEQUENCE change_seq CACHE 1`, no column default). Approved Module 2 design: one **global** transaction-level exclusive advisory lock with a fixed two-integer key is taken by every synchronisation-visible write before parent and schedule row locks and before `nextval`, and held until commit or rollback. Readers (sync and list) take the shared transaction-level lock before cursor validation and page reads. *(Superseded for the implemented MVP, 2026-12-08: readers take no lock. Writer serialisation makes every committed snapshot a prefix of the allocated sequence.)* Under this design a reader's cursor should never skip a later-committed lower number. **This property is reasoned from the design. The concurrent-writer test is required and has not been run.**

### 8.5 Module 2 database enforcement (approved design)

- **Mutation functions** own sync-visible writes. Each acquires the exclusive key first, then locks the parent reminder row, then writes the schedule row if needed, then writes the reminder row. The database assigns `change_seq`, `lock_version`, `change_txid` and `schedule_revision`.
- **Focused Module 2 MVP (approved 2026-12-08):** database triggers for `change_seq` and `lock_version` are not used in the MVP. The application ChangeFeed performs allocation inside the mutation transaction. The trigger design below is deferred.
- **Triggers** are a backstop. They verify that the current backend holds the granted exclusive two-integer lock (by reading `pg_locks`); they never acquire it. They allocate at most once per reminder per transaction (using `change_txid`), and they reject hard deletes.
- **Roles:** `pingit_app` (runtime) has no direct INSERT, UPDATE or DELETE on reminder or schedule tables and cannot allocate sequence values. `pingit_owner` owns schema objects, runs migrations and performs allowlisted test cleanup. Owner credentials are not part of the runtime release.
- **Repositories:** `PingitServer.Repo` (runtime) and `PingitServer.MigrationRepo` (migrations and cleanup).
- **Timestamps (approved design, C8-R):** new Module 2 tables use PostgreSQL `timestamptz` for absolute instants, created with `timestamps(type: :timestamptz)` or an equivalent definition; database-generated timestamps use `now()`. Module 1 tables keep their existing `timestamp` columns, and no retroactive migration is authorised. *Unresolved (2026-12-08): the focused Module 2 MVP targets `timestamptz` for the existing `reminders` table. That table is an MVP table, not a new Module 2 table, so this sentence needs an owner decision before a migration. See `DATABASE_SCHEMA.md` section 4.* Ecto schema-to-column compatibility is a **requirement to verify before implementation**; it is not claimed as verified.
- **Not yet implemented.** Module 2 has not started; these rules are the approved design, and each needs verification and tests before it is relied on.

---

## 9. AI Interpretation

### 9.1 Async-first flow (D16)
```
POST /reminders/drafts {id, raw_text, timezone, local_now, locale}  → 202
  → Oban InterpretDraft (queue :interpret, unique by reminder_id)
      → RateLimiter.check(:gemini)  → over limit: {:snooze, seconds}
      → CircuitBreaker.call(:gemini, fn -> Provider.interpret(...) end)
           open: {:snooze, cooldown}
      → validate (Ecto embedded schema) → invalid: one repair attempt → still invalid: "manual" proposal
      → persist proposal + interpretation_log
      → broadcast interpretation_ready on user:<id>
Device shows the proposal → POST /reminders/:id/confirm → active
```
`POST /reminders/interpret` (sync) uses the same pipeline inside the request. It exists to compare latency and behaviour in the performance report.

### 9.2 Responsibilities and output
Extract task · classify `reminder_category` (allowlist) · determine trigger kind · suggest `place_categories` (allowlist) · structured JSON. Never coordinates or geofence instructions.
```json
{ "task": "Buy milk", "reminder_category": "shopping",
  "trigger": { "kind": "location_category", "place_categories": ["groceries"],
               "saved_place": null, "place_query": null, "local_datetime": null, "recurrence": null },
  "confidence": 0.92, "clarification": null }
```

### 9.3 Error handling (each tested with Req.Test stubs)
| Provider result | Behaviour |
|---|---|
| Timeout / connection error | Retry with backoff; counts towards the breaker |
| HTTP 429 | `{:snooze, retry_after}` (doesn't consume an attempt) |
| HTTP 5xx | Retry with exponential backoff; counts towards the breaker |
| HTTP 400 / safety block | `{:cancel, reason}` → manual proposal |
| Malformed JSON / schema-invalid | One repair attempt → manual proposal |
| Valid but past datetime / unknown category | Validation error → clarification or manual |

### 9.4 Provider terms
Gemini paid tier: prompts not used for product improvement **[C]**. **Free tier**: data may be used to improve Google products **[C]**. For portfolio use, the free tier is acceptable **only with synthetic/demo data**, and the README states this.

### 9.5 Evaluation
~100 English fixture phrases with expected outputs; `mix geo.ai.eval` runs them against the real provider on demand and writes an accuracy/latency table into the README. CI uses the Fake provider.

---

## 10. Background Jobs (Oban)

```elixir
config :pingit_server, Oban,
  repo: PingitServer.Repo,
  queues: [interpret: 5, places: 5, notifications: 10, scheduler: 2, maintenance: 1],
  plugins: [
    {Oban.Plugins.Pruner, max_age: 7 * 24 * 3600},
    {Oban.Plugins.Lifeline, rescue_after: :timer.minutes(30)},
    Oban.Plugins.Reindexer,
    {Oban.Plugins.Cron, crontab: [
      {"*/5 * * * *", PingitServer.Reminders.ExpireClaims},
      {"0 3 * * *",   PingitServer.Places.PurgeExpiredCoordinates},
      {"30 3 * * *",  PingitServer.Maintenance.PurgeOldRecords},
      {"0 4 * * *",   PingitServer.Accounts.PurgeExpiredTokens}
    ]}
  ]
```
| Worker | Queue | max_attempts | Backoff | Unique | Notes |
|---|---|---|---|---|---|
| InterpretDraft | interpret | 8 | exponential + jitter | `keys: [:reminder_id]`, incomplete states | 429/breaker open → snooze; permanent → cancel |
| FetchPlacesArea | places | 5 | exponential | `keys: [:area, :category, :provider]`, 10 min | fan-out via Task.Supervisor |
| ExpireClaims | scheduler | 3 | default | cron | conditional updates; activity entries |
| PurgeExpiredCoordinates / PurgeOldRecords / PurgeExpiredTokens | maintenance | 10 | default | cron | batched deletes |
| (stretch) SendPush / CheckPushReceipts | notifications | 3 / 10 | default | `(device, delivery_id)` | |

Concurrency is per node. Provider quotas are enforced by the RateLimiter, which is per node; that's fine for a single-node demo, and the limitation is documented.

**Retry demonstration:** in dev, the Fake AI provider reads failure-injection settings (`fail_rate`, `latency_ms`, `rate_limit_rate`, `malformed_rate`), changeable at runtime via a dev-only endpoint/mix task. The demo script shows jobs retrying, snoozing, the breaker opening/closing, and final outcomes in LiveDashboard (and Oban Web if adopted).

---

## 11. Security

- **Auth:** email + password hashed with **Argon2id** (D22); no email verification in the first slice (D25); password reset is delivered by an Oban background job (D28) through Swoosh: test adapter in tests, local mailbox in development. Job arguments carry only `user_id`; raw tokens are never persisted, logged or sent in telemetry. **Production delivery is deferred (D29):** no provider is selected, and the production forgot route returns `503 service_unavailable` until one is approved and configured. Login returns an **opaque session token per device** (random 32 bytes, stored as SHA-256 hash, 60-day sliding expiry renewed at most once per 24 hours, revocable). The device association is logical session management, not cryptographic device binding (D26). Socket connect uses the same token.
- **Login protection:** RateLimiter on login and reset by IP + email.
- **Authorisation:** policy functions per context (pure, unit-tested): owner, household role, membership.
- **Keys:** Gemini/Places keys only in server env (`.env` excluded from git; `.env.example` provided).
- **Redaction:** Phoenix `filter_parameters` + a Logger metadata filter for `password`, `token`, `lat`, `lng`, `areas`, `raw_text`, `task`, `notes`, `label`, `email`. The same list is used by the optional Sentry `before_send`. Covered by a test.

---

## 12. Testing Strategy (core portfolio evidence)

### 12.1 Concurrency tests (tagged `:concurrency`)
The Ecto SQL sandbox runs a test's processes inside **one** connection/transaction, so it **cannot reproduce real races**. Concurrency tests therefore run **outside the sandbox** (`Ecto.Adapters.SQL.Sandbox.unboxed_run/2`, or a dedicated non-sandboxed test), commit real data, and clean up by truncation afterwards. They are excluded from the default `mix test` and run in a separate CI step.

| Test | Method | Assertion |
|---|---|---|
| **Simultaneous claim (2 users)** | Two members; two processes block on a barrier, then call `Reminders.claim/4` at the same instant; repeated 200× | Every iteration: exactly one `{:ok, _}`, one `{:error, {:already_claimed, winner}}`; DB has exactly 1 active assignment |
| **Claim storm (N users)** | 50 members × concurrent claims via `Task.async_stream(max_concurrency: 50)` | Exactly one winner; 49 `already_claimed`; no exceptions, no deadlocks |
| **Mixed operations** | Concurrent claim + release + complete + edit | Final state valid (invariants checked); `lock_version` conflicts surface as `409`, never as lost updates |
| **Idempotent replay race** | Same `Idempotency-Key` sent concurrently 10× | One assignment; all 10 responses identical |
| **Guarantee is in the database** | Calls a test-only naive "check-then-insert" implementation concurrently | Losers fail on the **unique index** (`Ecto.ConstraintError` / changeset error) instead of creating duplicates. This proves the index is the final guarantee |
| **HTTP-level race** | Two authenticated HTTP clients claim via the real endpoint (Bandit server started in test) | One `200`, one `409` |
| **Channel race** | Two channel clients `push("claim")` at the same time | One `ok` reply, one `error` reply; both sockets receive one `assignment_changed` |
| **Sync ordering** | Concurrent writers in one household while a reader pages `/sync` by cursor | Reader eventually sees every change exactly once; a no-advisory-lock variant is included as a documented negative experiment |

### 12.2 Failure tests
AI provider timeouts/429/5xx/malformed via `Req.Test`; breaker transitions; Oban `perform_job` outcomes (`:ok`, `{:error,_}`, `{:snooze,_}`, `{:cancel,_}`); supervised process kill → restart → service continues; DB constraint errors mapped to API errors; channel join authorisation failures.

### 12.3 Other
Property tests (StreamData) for recurrence expansion and subdivision math · shared recurrence test vectors run by ExUnit and Jest · OpenAPI drift check · Jest for planner/scheduler/dedupe · device behaviour via the physical-device matrices (time notifications in roadmap Phase 2; geofencing in the Location Feasibility Gate).

---

## 13. Performance and Load Testing

- **Tool:** k6 (HTTP + WebSocket scenarios), run from a container against a **`MIX_ENV=prod` release** in Docker Compose, with the Fake AI provider configured for fixed latency so external services don't skew results.
- **Scenarios:**
  1. Read/sync throughput: `GET /sync` with realistic data volume.
  2. Write path: reminder create/update with idempotency keys.
  3. **Claim storm**: 500 virtual users claiming 50 shared reminders. Correctness (exactly 50 winners) is asserted alongside latency.
  4. Channel fan-out: N connected sockets in households; broadcast-to-receive latency.
  5. AI pipeline: sync vs async interpretation under load; Oban queue depth and drain time with the 429 failure injection.
- **Report:** `docs/PERFORMANCE_REPORT.md` with hardware/OS/Docker resources, versions, configuration, p50/p95/p99 latency, throughput, error rates, DB pool usage, and BEAM metrics (schedulers, memory, process count), with observations and tuning changes before/after. **Only measured results are reported.**

---

## 14. Local Environment

- `docker compose up`: `postgres` and `server` (Phoenix dev). `k6` and `mailbox` access are documented. The mobile app runs via an Expo dev build on a physical device pointing at the host IP.
- Windows host: Docker Desktop with WSL2 backend; Elixir toolchain inside the container or WSL2 **[A, decided in Phase 1]**.
- Seeds: demo users, a demo household, fixture stores, sample reminders.
- Hosting: **deferred**. Optional at the end: a low-cost single-instance demo deployment.

---

## 15. Unresolved Decisions (for approval)

| # | Decision | Recommendation |
|---|---|---|
| U1 | **Which test devices are available?** iOS on a physical device needs an Apple Developer Program membership (for EAS internal distribution), and local iOS builds need a Mac **[A]** | Revised 2026-11-27: time-notification testing and the geofencing gate require a **physical iPhone**; Android checks run only if hardware is available, otherwise Android behaviour stays [V]. Membership and build route still to be confirmed |
| U2 | Elixir toolchain on Windows: Docker container vs WSL2 | Postgres in Docker; Elixir dev in WSL2 or a dev container. Update 2026-11-27: the `argon2_elixir` native build was verified in a Linux container (Elixir 1.20.5 / OTP 29). Update 2026-11-28: the Windows native build is verified with Visual Studio 2026 Build Tools (MSVC x64). The VS developer environment (`vcvars64.bat`) must be initialised in the same command prompt as each Mix command. Developers behind an HTTPS-inspection product may need a local, uncommitted CA workaround (see `server/README.md`). Linux CI verification remains outstanding. |
| U3 | Gemini tier | Free tier with synthetic/demo data only; paid tier only if quota blocks the load or eval demos |
| U4 | Google Places adapter | Implement the interface and fixture provider; Google adapter optional (needs a key and billing) |
| U5 | Fallback push | Stretch goal |
| U6 | Oban Web for the retry demo | Use it if the chosen version is open source **[V]**; otherwise LiveDashboard + telemetry |
| U7 | Optional LiveView "demo console" (run a claim race, toggle failure injection, watch activity live) | Recommended for portfolio impact, as part of Phase 8 |
| U8 | Native module if device testing shows termination failures | Decide after the gate findings (not before) |
| U9 | Claim auto-expiry | 24 h (cron) |
| U10 | Expo SDK version | Pin the latest stable at mobile scaffold (SDK 58 in the current app); record the version in device findings |

Resolved by the portfolio scope: auth = email/password; market/legal/hosting = deferred; languages = English first, RTL-ready; multiple devices = one designated device per user; duplicate push = documented risk (stretch only).

---

## 16. Sources (checked 2026-11-24)
- Google Places policies: https://developers.google.com/maps/documentation/places/web-service/policies
- Nearby Search (New): https://developers.google.com/maps/documentation/places/web-service/nearby-search
- Expo Notifications: https://docs.expo.dev/versions/latest/sdk/notifications/
- Expo Location: https://docs.expo.dev/versions/latest/sdk/location/
- Gemini API data handling: https://ai.google.dev/gemini-api/docs/zdr
