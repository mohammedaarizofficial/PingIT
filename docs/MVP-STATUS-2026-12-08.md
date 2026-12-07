# PingIT MVP status — 2026-12-08

Scope of this report: what is implemented, partially implemented, or missing, measured against
`docs/development-plan.md` (modules) and `docs/DEVELOPMENT_ROADMAP.md`. It records what the code and documents show.
It does not claim that any module is complete. Module completion requires the conditions in each module section of
`docs/development-plan.md`, with recorded test results.

## 1. Branches and state

| Area | Branch | State |
|---|---|---|
| Mobile | `feature/module-1-mobile-clean` | Pushed to origin. HEAD `2b0d7ba` "Prepare iOS geofencing feasibility spike". Not merged. |
| Backend | `feature/module-1-backend-b1` | Module 1 backend work. Some changes are **uncommitted** in the worktree (`accounts.ex`, `auth_controller.ex`, `authenticate.ex`, `router.ex`), including the idempotent logout. The reported final regression was 750 tests. |

Nothing has been merged into `main`. The Module 1 mobile and backend work have not been integrated and run together
against a local backend with a recorded result.

## 2. Module status

Legend: **Implemented** = code exists and has automated tests. **Partial** = some of the module exists. **Missing** =
no code. "Verified on device" appears only where a physical test has been recorded.

| Module | Title | Status | Evidence |
|---|---|---|---|
| 0 | Foundation | Partial (acceptance items open) | Expo app scaffold, design system, i18n, API client, health route, CI. `docs/module-0a-record.md` lists open items. |
| 1 | Authentication | Implemented on branches, not integrated | Mobile: register, login, session restore, logout with pending state and recovery, device list and revoke, reminder designation, password reset screens. Backend: auth, sessions, devices, `/me`, password reset (reported 750 tests). Integration run not recorded. |
| 2 | Core reminders | Partial | Backend: reminder CRUD routes, `lock_version` present, ownership-scoped (`reminder_controller.ex`, `reminders.ex`). Mobile: reminders are **local only** (SQLite, scoped to guest or account). Mobile does not call the reminders API. Categories and idempotency keys not found in the backend. |
| 3 | Time-based notifications | Partial | Mobile: scheduler, SQLite bookkeeping, reconciliation, tap routing, permission handling, all in `src/notifications/`. Time reminders can be set in the Record and Reminders screens. Not verified on device (N1–N3 untested). No notification actions. No snooze UI. |
| 4 | AI interpretation | Partial | Backend: `POST /reminders/interpret`, Gemini provider, contract validation, rate limit (`interpretation/`). Mobile: the Record screen **simulates** transcription and interpretation and never calls the endpoint. No circuit breaker in the backend. Fake AI adapter and breaker (C2) not found. |
| 5 | Households and members | Missing | Backend: no household contexts or routes. Mobile: placeholder screen only. |
| 6 | Assignments and claiming | Missing | None. |
| Gate | Location Feasibility Gate | Partial (core checks observed) | iOS spike observed on iPhone 15 on 7 December 2026. Formal sign-off pending. See `docs/GEOFENCING_FINDINGS.md` section 11. |
| 7 | Location reminders | Missing (blocked) | Blocked until formal gate sign-off. Only the throwaway spike exists in `mobile/spikes/geofence/`. No places provider, no planner, no saved places, no location triggers, no production geofencing. |
| 8 | Offline and real-time sync | Missing | No outbox, no delta sync, no `change_seq`, no Channels in the mobile app. Local SQLite exists but is not a sync layer. |
| 9 | Reliability and hardening | Missing | None. |

## 3. Item-level detail for the next decisions

**Implemented and tested (automated):**
- Mobile: auth, sessions, logout and recovery state machine, devices, notifications scheduling, reminder persistence and
  scope isolation, due-time validation, geofence geometry (spike). Full suite: 58 suites, 672 tests at the last run.
- Backend: auth, devices, reminder CRUD with ownership and `lock_version`, interpretation contract and provider.

**Partially implemented:**
- Reminders: the mobile app and the backend are not connected. Guest and account reminders are stored only on the device.
- Notifications: local scheduling works. Device verification of background delivery was done only for the geofence
  spike. Time-based notifications (N1–N3) have not been tested on a device.
- AI: the backend endpoint exists. The mobile Record flow does not use it.

**Missing:**
- Households, claims, assignments, Channels, Presence.
- Places context, planner, saved places, location triggers, production geofencing.
- Outbox, delta sync, `change_seq`, idempotency keys.
- Circuit breaker, fake AI adapter, TaskSupervisor allocation.
- Production hardening, observability, performance testing.

**Known conflicts and open decisions (not resolved here):**
- `docs/module-1-authentication.md` §25 now records the reminder ownership model (updated 2026-12-08). The earlier
  shared-list statement is superseded. The demo separation rule is now decided (demo reminders are visible only in the
  guest/demo experience). The current source still shows the demo overlay in authenticated scopes in development builds,
  so the rule is not yet implemented in code.
- Notification text shows the reminder title on the lock screen. Confirm this privacy choice.
- `mobile/eas.json` contains a machine-specific LAN address. It is not committed.
- The backend idempotent logout and the mobile recovery flow depend on backend changes that are not yet committed.
- The geofencing spike results contain an unexplained second entry notification for spike-4 (see the findings document).

## 4. Dependencies between modules

```
0 Foundation ──► 1 Authentication ──► 2 Core reminders ──► 3 Time notifications
                        │                    │                    │
                        │                    ▼                    │
                        │              4 AI interpretation        │
                        │                    │                    │
                        ▼                    ▼                    ▼
                  5 Households ──► 6 Assignments ──► 8 Offline & real-time sync
                                                                │
                                              Location Feasibility Gate (formal sign-off)
                                                                │
                                                                ▼
                                                  7 Location reminders (needs 2, 3, 4 and, recommended, 8)
                                                                │
                                                                ▼
                                                           9 Hardening
```

Key dependencies:
- Module 2 needs Module 1 complete (authenticated sessions, mobile session handling).
- Module 3 needs Module 2 (reminders to schedule).
- Module 7 needs the gate, Module 2, Module 3 and Module 4 (category inference). Module 8 is recommended.
- Module 5 needs Module 1. Module 6 needs Module 5. Module 8 needs Modules 2 and 5/6 (for Channels).
- Modules 1–6 do not depend on the gate.

## 5. Recommended next implementation slice

**Slice: Module 1 integration, then Module 2 slice A (authenticated reminders over the API).**

1. **Integrate Module 1 first.** Commit the backend idempotent logout change on its branch. Run the mobile app against
   the local backend and record the results for registration, login, restore, logout, recovery, device revoke and
   reminder designation. Merging to `main` is a separate decision for you.
2. **Module 2 slice A (authenticated users only):**
   - Update `docs/API_SPEC.md` section 4 for the manual reminder paths first (contract-first rule).
   - Mobile: an authenticated reminder API service, with list, create, edit (`lock_version`), complete and delete.
     Authenticated reminders are stored on the server. The local store stays for guest data only.
   - Guest and demo reminders never sync to the backend.
   - Keep the existing scheduler: time notifications for server reminders are scheduled from the same reconciliation.
   - Add the 409 conflict and 404 handling the module specifies.
3. **Not in this slice:** AI wiring, households, sync, location, notification actions.

Why this slice: it is the smallest step that makes the MVP core work for real accounts. The backend routes already
exist, so the work is mostly contract, mobile client and tests. It does not depend on the gate, and it keeps guest data
local as the privacy and product decisions require.

## 6. Files

This report is new: `docs/MVP-STATUS-2026-12-08.md`. Other documents changed in this task are listed in the
completion report.
