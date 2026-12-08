# PingIT

**An AI reminder app that knows *where* a reminder is useful, without telling a server where you are.**

Say "buy milk". PingIT works out that this is a grocery errand, finds grocery stores around you, and notifies you when you walk up to one. You never pick a store, drop a pin or set a time.

> This README describes the code as of **9 December 2026**. See [Where the code lives](#where-the-code-lives) before you clone: `main` does not contain the application yet.

---

## Contents

- [The problem](#the-problem)
- [What makes PingIT different](#what-makes-pingit-different)
- [What works today](#what-works-today)
- [How it works](#how-it-works)
- [Architecture](#architecture)
- [Tech stack and why](#tech-stack-and-why)
- [Privacy and security](#privacy-and-security)
- [API](#api)
- [Running it locally](#running-it-locally)
- [Testing and CI](#testing-and-ci)
- [Development workflow](#development-workflow)
- [Project history](#project-history)
- [Where the code lives](#where-the-code-lives)
- [Limitations and roadmap](#limitations-and-roadmap)

---

## The problem

Most reminders are tied to a time, but many errands depend on a place. "Buy milk at 6 pm" is useless if at 6 pm you are nowhere near a shop. Location reminders usually ask you to choose one specific address in advance, which does not help when *any* grocery store or pharmacy would do.

## What makes PingIT different

| | USP | What it means |
|---|---|---|
| 1 | **Category-based location reminders** | The reminder is attached to a *kind* of place (grocery store, pharmacy, fuel station and so on), not one address. Any nearby match triggers it. |
| 2 | **Plain language in, structured reminder out** | Speak or type naturally. AI decides whether it is a time or a place reminder, and asks a short question if something is missing instead of guessing. |
| 3 | **Your precise location stays on your phone** | The server only ever receives a coarse map cell (about 5 km wide) and a category. It stores no location history. Geofencing runs entirely on the device. |
| 4 | **Nothing is saved without your confirmation** | AI proposes; you confirm. The AI never writes to the database and never produces coordinates. |
| 5 | **On-device speech recognition** | Your audio is transcribed on the phone and is never uploaded. |
| 6 | **Shared errands, first claim wins** *(planned)* | "Someone needs to buy milk": household members near a store are prompted, and exactly one can claim it. |

### Who it is for

People who run errands on the go and forget them until after they have passed the shop.

### Purpose of the project

PingIT is a **portfolio and engineering demonstration project**. Its main goal is to show real backend engineering in Elixir and Phoenix (concurrency control, fault tolerance, background jobs, structured AI output, documented APIs) through a working mobile app. A commercial release and App Store submission are not planned.

---

## What works today

| Feature | Status |
|---|---|
| Register, log in, log out, password reset | Built (reset email works in development only) |
| Device management and one designated "reminder device" | Built |
| Guest mode (reminders stored only on the phone) | Built |
| Create, edit, complete, snooze, delete reminders | Built |
| Voice and text capture with AI interpretation | Built (AI needs a signed-in account) |
| Time reminders as local notifications | Built, not yet verified on a physical device |
| Location reminders by place category | Built; core entry notifications observed on an iPhone 15 |
| Nearby places from Google Places | Built (needs an API key) |
| Reminder details with a nearby-places map | Built (iOS) |
| Pull sync of account reminders across devices | Built |
| Households, sharing and claiming | **Not built** (placeholder screen) |
| Real-time sync (Phoenix Channels) | **Not built** |
| Recurring reminders | **Not built** |
| Offline write queue for account reminders | **Not built** |
| Android | **Untested** (iOS first) |

---

## How it works

### The core loop

```
 Speak / type ──► Interpret (AI) ──► Confirm ──► Save ──► Watch ──► Notify
```

1. **Capture.** Hold the mic button and speak, or type. Speech is turned into text on the phone.
2. **Interpret.** The app sends the text and your time zone to the backend, which asks Gemini for a strictly structured answer.
3. **Validate.** The backend checks the AI output against a fixed contract: only known fields, only allowed categories, times in the future with an explicit offset. Anything else is rejected.
4. **Clarify or confirm.** If a date or time is missing, you get one focused question. Otherwise you see a preview and confirm it.
5. **Save.** Signed-in reminders are saved on the server and mirrored into the phone's database. Guest reminders stay on the phone.
6. **Deliver.** The phone schedules a local notification (time) or registers geofences (place).

| You say | PingIT creates |
|---|---|
| "Call the bank tomorrow at 10 AM" | A time reminder |
| "Buy milk" | A location reminder for grocery stores |
| "Get my prescription" | A location reminder for pharmacies |
| "Remind me to call the bank" | A question: *when should I remind you?* |

### How a location reminder fires

```
PHONE                                          BACKEND                 GOOGLE
─────                                          ───────                 ──────
Read position once
Convert to coarse "geohash" cells
Throw the coordinates away
        ── cells + categories ───────────────► Validate request
                                               Search each cell ─────► Places API
        ◄─ up to 20 candidate places ───────── (nothing stored) ◄─────
Plan which places to watch (max 20 on iOS)
Register geofences with iOS
        ... later, you walk near one ...
iOS wakes the app
Re-check: completed? snoozed? cooling down?
Show a local notification
```

Details that matter:

- **Region limit.** iOS monitors at most 20 regions per app. A pure, deterministic planner prefers places that serve the most reminders, then places already being watched.
- **Cooldown.** A reminder notifies at most once every 10 minutes, even if you pass several matching shops.
- **Cost control.** Place searches repeat only after 15 minutes, or after 6 hours for Google results while you stay in the same area. The server also enforces a per-user rate limit and a daily call budget.
- **Foreground discovery.** New places are searched for only while the app is open. Triggering works in the background.

### How sync works

Every server-side reminder change gets an increasing sequence number (`change_seq`). The phone asks `GET /api/v1/sync?cursor=N` for everything newer, including deletions, and applies each page in a single database transaction. Edits carry a `lock_version`, so a stale device cannot silently overwrite a newer change.

---

## Architecture

One mobile app, one backend, one database. No microservices.

```
┌────────────────────── iPhone (Expo / React Native) ──────────────────────┐
│ Screens ─ Auth ─ Reminders ─ SQLite ─ Sync                               │
│ On-device speech ─ Local notifications ─ Geofence planner + task         │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ REST + bearer token
┌───────────────────────────────▼──────────────────────────────────────────┐
│ Phoenix (modular monolith)                                               │
│ Accounts · Devices · Reminders · Interpretation · Places                 │
│ Rate limiter (ETS) · Oban jobs · OpenAPI                                 │
└──────────┬──────────────────────┬──────────────────────┬─────────────────┘
      PostgreSQL              Gemini API          Google Places API
```

| Concern | Phone | Backend |
|---|---|---|
| Speech to text | Yes | Never receives audio |
| Understanding the text | Sends text | Calls AI and validates |
| Reminder data (signed in) | Local copy | Source of truth |
| Precise location | Yes | Never received |
| Place discovery | Asks by coarse area | Calls the provider |
| Geofencing and notifications | Yes | No |

### Repository layout

```
server/          Elixir / Phoenix API
  lib/pingit_server/       accounts, devices, reminders, interpretation, places, infra
  lib/pingit_server_web/   router, controllers, plugs, OpenAPI spec
mobile/          Expo (TypeScript) app
  src/app/       screens (file-based routing)
  src/features/  auth, home, record, reminders, devices, profile
  src/geofence/  planner, discovery, background task
  src/sync/      pull synchronisation
shared/          OpenAPI document and demo place fixtures
infrastructure/  Docker Compose for local PostgreSQL
docs/            product spec, architecture, API spec, schema, roadmap, findings
```

---

## Tech stack and why

### Backend

| Technology | Role | Why it was chosen |
|---|---|---|
| **Elixir** | Language | Demonstrating Elixir is the project's primary goal. Its process model suits concurrent requests and isolating failures. |
| **Phoenix 1.8** | Web framework | Clear domain boundaries ("contexts"), and built-in Channels and PubSub for the planned real-time household sync. |
| **PostgreSQL 18** | Database | Transactions, constraints, partial unique indexes and advisory locks provide the concurrency guarantees. It also stores background jobs. |
| **Ecto** | Data layer | Explicit changesets, so server-owned fields can never be set by a client. |
| **Oban** | Background jobs | Reliable, retryable jobs inside PostgreSQL, so no separate queue service is needed. Used today for password-reset email. |
| **Argon2id** | Password hashing | Memory-hard, with no 72-byte password limit. |
| **Req** | HTTP client | Calls Gemini and Google Places, and can be stubbed in tests. |
| **OpenApiSpex** | API contract | The API is documented in code, exported to `shared/openapi/`, and checked in CI. |
| **Bandit** | HTTP server | Phoenix's default pure-Elixir server. |

**Deliberately left out: Redis, Kafka and microservices.** PostgreSQL and Elixir's own runtime (OTP) already cover queues, publish/subscribe and rate limiting at this scale, so extra services would add operating cost without benefit.

### Mobile

| Technology | Role | Why it was chosen |
|---|---|---|
| **React Native + Expo + TypeScript** | App framework | One typed codebase that can reach Android later, with native features available through Expo modules and development builds. |
| **Expo Router** | Navigation | File-based routing. |
| **expo-location + expo-task-manager** | Geofencing | OS-level region monitoring that can wake the app, without writing a custom native module. |
| **expo-notifications** | Alerts | Local notifications that need no push server. |
| **expo-sqlite** | Local storage | Reminders and geofence state are available without a network, including on a background launch. |
| **expo-secure-store** | Secrets | Session tokens are kept in the iOS Keychain. |
| **expo-speech-recognition** | Voice input | Supports on-device-only recognition. |
| **react-native-maps** | Map | Google's terms require Google place results to be shown on a Google map. |
| **i18next** | Translations | English only today, ready for more languages (Arabic and right-to-left are planned for). |

### External services

| Service | Role | Why |
|---|---|---|
| **Google Gemini** (`gemini-3.5-flash-lite`) | Understanding reminders | Structured JSON output. It sits behind a provider interface, so it can be replaced. |
| **Google Places (New)** | Finding nearby places | Real-world place data, behind the same kind of interface. Synthetic Abu Dhabi fixtures can be used in development instead. |

### Tooling

ExUnit, Jest, React Native Testing Library, Credo, Dialyzer, ESLint, GitHub Actions and Docker Compose.

---

## Privacy and security

**Location**
- The phone converts its position to coarse cells and discards the coordinates before calling the server.
- The places endpoint rejects any extra field, including `lat` and `lng`.
- Place searches are not stored or logged. Google coordinates cached on the phone expire after 29 days.

**What does leave the phone**
- Reminder text and time zone go to the backend and to Gemini for interpretation.
- Coarse area keys and categories go to the backend; searches centred on those cells go to Google.

**Accounts and API**
- Opaque session tokens, stored only as hashes, one live session per device.
- Registration and login errors do not reveal whether an email exists.
- Every protected query is scoped to the signed-in user.
- Rate limits on login, registration, password reset, logout, AI interpretation and place search.
- Request logs show parameter names only; values are redacted.

---

## API

All routes are under `/api/v1` except the health check. Protected routes need a bearer token and an `X-Device-Id` header.

| Area | Endpoints |
|---|---|
| Health | `GET /api/health` |
| Auth | `POST /auth/register`, `POST /auth/login`, `DELETE /auth/session`, `POST /auth/password/forgot`, `POST /auth/password/reset` |
| Profile | `GET /me`, `PATCH /me`, `PUT /me/reminder-device` |
| Devices | `GET /devices`, `GET /devices/:id`, `PUT /devices/:id`, `DELETE /devices/:id` |
| Reminders | `GET /reminders`, `POST /reminders`, `GET /reminders/:id`, `PATCH /reminders/:id`, `DELETE /reminders/:id`, `POST /reminders/:id/complete`, `POST /reminders/:id/snooze` |
| AI | `POST /reminders/interpret` |
| Places | `POST /places/candidates` |
| Sync | `GET /sync` |

In development, Swagger UI is at `http://localhost:4000/api/docs` (accessible from the same machine only).

**Supported place categories:** `grocery_store`, `pharmacy`, `hardware_store`, `bank`, `post_office`, `fuel_station`, `restaurant`, `cafe`, `electronics_store`, `pet_store`.

---

## Running it locally

**You need:** Elixir 1.20 / Erlang OTP 29 (what CI uses), Docker, Node 24, and for iPhone builds a Mac with Xcode and a physical iPhone.

### 1. Database and backend

```bash
cp .env.example .env        # set POSTGRES_PASSWORD, GEMINI_API_KEY, GOOGLE_PLACES_API_KEY
docker compose --env-file .env -f infrastructure/compose.yaml up -d

set -a; source .env; set +a  # Windows: .\infrastructure\load-env.ps1
cd server
mix setup
PHX_BIND_IP=0.0.0.0 mix phx.server   # the bind address lets your phone reach it
```

Without `GEMINI_API_KEY`, interpretation is unavailable. Without `GOOGLE_PLACES_API_KEY`, place search returns `503`; set `PLACES_PROVIDER=fixture` to use demo places instead.

`PHX_BIND_IP=0.0.0.0` exposes the development server to your local network. Use it only on a network you trust.

### 2. Mobile app

```bash
cd mobile
cp .env.example .env         # set EXPO_PUBLIC_API_BASE_URL to your computer's LAN IP
npm ci
npx expo run:ios --device
```

- Use your computer's LAN address, not `localhost`.
- Expo Go is not enough: background location needs a native build.
- `GOOGLE_MAPS_IOS_API_KEY` is optional. Without it, Google places are listed without a map. Use a key restricted to the app's bundle id, not the backend's Places key.
- With a free Apple Personal Team, the installed build expires after 7 days.

---

## Testing and CI

```bash
# Backend
cd server
mix test                      # unit and integration tests
mix test --only concurrency   # real race tests; use a disposable database
mix credo
mix dialyzer
mix openapi.export --check

# Mobile
cd mobile
npm run typecheck && npm run lint && npm test
```

GitHub Actions runs four jobs (backend, Dialyzer, concurrency, mobile) on pull requests and on pushes to `main`.

Concurrency tests run outside Ecto's SQL sandbox because the sandbox cannot reproduce real races. **Simulators do not count** for background location or notifications; those need a physical iPhone.

---

## Development workflow

1. **Plan in documents first.** `docs/` holds the product spec, architecture decisions, API spec, database schema and roadmap. Approved documents outrank assumptions.
2. **Contract before code.** Change `docs/API_SPEC.md` first, then implement backend and mobile.
3. **One module at a time.** The work is split into small, reviewable modules (`docs/development-plan.md`).
4. **Separate branches and worktrees** for backend and mobile, so they can progress in parallel.
5. **AI-assisted development** with Claude Code, using the rules in `CLAUDE.md` and specialised agents in `.claude/agents/` (backend developer, mobile developer, project explorer, code reviewer).
6. **Verify before claiming.** Tests are reported only if run, and device behaviour only if observed on hardware.

---

## Project history

| Date (2026) | Backend | Mobile |
|---|---|---|
| 24–26 Nov | Architecture documents, Phoenix skeleton, PostgreSQL | |
| 28 Nov | Health endpoint and CI; Argon2id, database layer, auth endpoints | Expo app, router, design system, auth state, Home/Record/Profile |
| 29–30 Nov | Rate limiting, OpenAPI, password reset, profile, ownership constraints | UI refinements, hold-to-record with voice levels |
| 5–6 Dec | Device management, reminder CRUD, Gemini interpretation | Geofencing feasibility spike |
| 7 Dec | | First physical iPhone geofence test |
| 8 Dec | Change-feed sync, place candidates (demo data) | Account sync, AI clarification, on-device speech, production geofencing, location reminders |
| 9 Dec | Google Places provider with budget and rate limit; log privacy fix | Google results, reminder details and editing, nearby-places map, UI refresh |

---

## Where the code lives

| Branch | Contains |
|---|---|
| `main` | Planning documents and the Phoenix skeleton only |
| `feature/module-1-backend-b1` | The current backend (`server/`, `shared/`) |
| `feature/module-1-mobile-clean` | The current mobile app (`mobile/`) |

The two feature branches have diverged and are **not yet merged**. To run the full app, check out each one in its own folder:

```bash
git worktree add ../PingIT-backend feature/module-1-backend-b1
git worktree add ../PingIT-mobile  feature/module-1-mobile-clean
```

The `mobile/` folder on the backend branch, and the `server/` folder on the mobile branch, are older copies. Do not use them. Some documents also differ between the branches, and some status notes in `docs/` are older than the code.

---

## Limitations and roadmap

**Known limitations**
- The iOS **Location Feasibility Gate has not formally passed.** Entry notifications were observed on an iPhone 15, but timing, exit events and the full trial protocol are not confirmed. Location work went ahead under a recorded exception.
- Force-quitting the app stops background location reminders until it is reopened.
- No new places are discovered while the app is closed, so after travelling, open the app to refresh.
- Reminder titles appear in notifications, including on the lock screen.
- Whether Google's terms allow circular geofencing on its place coordinates is unresolved and must be settled before any public release.
- No production email provider or hosting.

**Next**
1. Merge the backend and mobile branches into `main`.
2. Finish the physical-device tests and sign off the location gate.
3. Households, shared errands and atomic claiming.
4. Real-time sync with Phoenix Channels and an offline write queue.
5. Recurring reminders, notification actions, saved and specific places.
6. Hardening: AI circuit breaker, load tests and a measured performance report.

---

## Further reading

In `docs/`: `PRODUCT_SPEC.md`, `ARCHITECTURE.md`, `API_SPEC.md`, `DATABASE_SCHEMA.md`, `DEVELOPMENT_ROADMAP.md`, `development-plan.md`, and (mobile branch) `GEOFENCING_FINDINGS.md`.
