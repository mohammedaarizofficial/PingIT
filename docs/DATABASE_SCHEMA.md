# PingIT – Database Schema

Status: **Revision 3 — portfolio scope** · Last updated 2026-11-24 · Tags [C]/[A]/[V] per PRODUCT_SPEC.md.

PostgreSQL (Docker Compose). No PostGIS: coordinates are `double precision`, looked up by area key. UUID keys are **UUIDv4** (decided 2026-11-27; the earlier "UUIDv7 preferred" is superseded). Server-generated keys use `Ecto.UUID`; client-generated IDs (for example device identifiers) use a cryptographically random UUIDv4 (`expo-crypto` on mobile), so clients can create IDs offline.

Conventions: `inserted_at`/`updated_at` (`utc_datetime_usec`) everywhere; instants as `timestamptz`; wall-clock intent as `timestamp` + IANA `timezone`.

---

## 1. Entity Overview

```mermaid
erDiagram
  users ||--o{ user_tokens : has
  users ||--o{ devices : owns
  users |o--o| devices : "reminder device"
  users ||--o{ household_members : joins
  households ||--o{ household_members : has
  households ||--o{ household_invitations : issues
  users ||--o{ reminders : owns
  reminders ||--o| reminder_schedules : has
  reminders ||--o| location_triggers : has
  location_triggers ||--o{ location_trigger_categories : targets
  reminders ||--o| shared_reminders : "shared via"
  households ||--o{ shared_reminders : contains
  reminders ||--o{ reminder_assignments : "claimed by"
  reminders ||--o{ reminder_activity : logs
  reminders ||--o{ notification_events : records
  devices ||--o{ device_reminder_acks : acks
  users ||--o{ saved_places : defines
  users ||--o{ idempotency_keys : sends
  users ||--o{ interpretation_logs : produces
  places ||--o{ place_area_entries : in
  place_areas ||--o{ place_area_entries : contains
```
(The same diagram is reproduced in the README.)

---

## 2. Accounts & Devices

### users
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| email | citext unique not null | |
| hashed_password | text not null | Argon2id encoded hash via `argon2_elixir` (decided 2026-11-27); production parameters set explicitly, reduced parameters in test config only |
| confirmed_at | timestamptz null | |
| display_name | text not null | visible to household members |
| timezone | text not null | IANA |
| locale | text not null default 'en' | localisation-ready |
| settings | jsonb not null default '{}' | quiet hours, cooldown default |
| reminder_device_id | uuid null | the one designated reminder device. Intended composite FK `(id, reminder_device_id)` → `devices(user_id, id)` with `ON DELETE SET NULL (reminder_device_id)`: approved in principle 2026-11-29; migration in M1-F S6, not yet created. The current single-column FK (migration `20261128100005`) is replaced by that migration. |

### user_tokens
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK | |
| device_id | uuid null | Intended composite FK `(user_id, device_id)` → `devices(user_id, id)` with `ON DELETE CASCADE`: approved in principle 2026-11-29; migration in M1-F S6, not yet created. `SET NULL` is not used because `user_id` is not null. |
| context | text | `session` / `reset_password` / `confirm` |
| token_hash | bytea unique | SHA-256 of a random 32-byte token |
| sent_to | text null | email for reset/confirm |
| inserted_at | timestamptz not null | added 2026-11-27 (Module 1) |
| expires_at, last_used_at, revoked_at | timestamptz | session: 60-day sliding, renewed at most once per 24 hours; reset tokens are single-use (consumed by setting `revoked_at`), expire after 1 hour, and are invalidated by a newer reset request for the same user (approved 2026-11-29) |

Token rules (approved 2026-11-27): 32 cryptographically random bytes per token; only `SHA-256(token)` is stored in `token_hash`; the raw token is never logged. `device_id` is logical session management, not cryptographic device binding. Logout revokes one session token. Password reset revokes all `session` tokens of the user in the same transaction as the password change. Reset-token generation, hashing and delivery are described in the reset-token rules below.

### devices
| column | type | notes |
|---|---|---|
| id | uuid PK | generated on first launch |
| user_id | uuid FK | |
| platform | text | `ios` / `android` |
| app_version, os_version, model | text | |
| push_token | text null unique | stretch |
| capabilities | jsonb | `{notifications, location, precise_location, exact_alarms}` |
| last_seen_at, last_planner_run_at | timestamptz | |
| planned_region_count | integer | |
| revoked_at | timestamptz | |

### M1-F ownership constraints (approved in principle 2026-11-29; not implemented)

Migration is **not created**. It is M1-F S6 and needs separate implementation authorization.

- **Unique index** `devices(user_id, id)`: target for the composite foreign keys below. `id` remains the primary key.
- **users → devices:** composite FK `(id, reminder_device_id)` referencing `devices(user_id, id)` with `ON DELETE SET NULL (reminder_device_id)`. Replaces the single-column FK from migration `20261128100005`. The `SET NULL` column list requires PostgreSQL 15 or later; the project uses PostgreSQL 18. Optional index on `users(reminder_device_id)` (B2 finding L3).
- **user_tokens → devices:** composite FK `(user_id, device_id)` referencing `devices(user_id, id)` with `ON DELETE CASCADE`. Replaces the single-column FK from migration `20261128100004`. `SET NULL` on `device_id` is not used because `user_id` is not null.
- **Revoked devices:** a composite FK cannot enforce `revoked_at IS NULL`. The reminder-device and token paths must check it in the application or in the same atomic statement.
- **Existing-data validation (before S6 runs):** each query must return zero rows.
  - `SELECT u.id FROM users u JOIN devices d ON d.id = u.reminder_device_id WHERE d.user_id <> u.id;`
  - `SELECT t.id FROM user_tokens t JOIN devices d ON d.id = t.device_id WHERE d.user_id <> t.user_id;`
- **Rollback:** drop the two composite FKs and the unique index, then restore the single-column FKs (`users.reminder_device_id` → `devices(id)` `ON DELETE SET NULL`; `user_tokens.device_id` → `devices(id)` `ON DELETE CASCADE`). The rollback is tested on a throwaway database, and it is not run against shared data without approval.
- **Oban table:** the `oban_jobs` table is created by `Oban.Migration` in S1. It is not part of this schema.

### Reset-token rules (M1-F, approved 2026-11-29)

- Reset tokens expire one hour after creation and are single use (`revoked_at` set on consumption).
- A new reset request invalidates earlier unused `reset_password` tokens for the same user (D-R3).
- The Oban worker generates the token and stores only its SHA-256 hash. `sent_to` is set from the stored user email, never from job args. The raw token is never persisted, logged or sent in telemetry.
- Consumption is conditional or uses a row lock, so concurrent reset attempts cannot both succeed.

### device_reminder_acks
PK (`device_id`, `reminder_id`), `lock_version` (upsert with `GREATEST`), `acked_at`.

---

## 3. Households

### households
`id`, `name`, `created_by_user_id`, `deleted_at`.

### household_members
| column | type | notes |
|---|---|---|
| household_id, user_id | uuid | PK |
| role | text | `owner` / `admin` / `member` |
| status | text | `active` / `left` / `removed` |
| monitor_shared_location | boolean not null default false | opt-in on the designated device |
| joined_at, left_at | timestamptz | |
| index (user_id) where status = 'active' | | |
| `change_seq` | bigint | sync |

### household_invitations
`id`, `household_id`, `invited_by_user_id`, `token_hash` unique, `invitee_email` null, `expires_at`, `accepted_by_user_id`, `accepted_at`, `revoked_at`.

---

## 4. Reminders

### reminder_categories (seeded allowlist)
`id` text PK (`shopping`, `errand`, `health`, `work`, `home`, `finance`, `personal`), `name`, `active`.

### reminders
| column | type | notes |
|---|---|---|
| id | uuid PK | client-generated |
| owner_user_id | uuid FK | |
| raw_text | text | redacted from logs |
| task | text not null | |
| notes | text | |
| reminder_category_id | text FK null | |
| trigger_kind | text not null | `none` / `time_once` / `time_recurring` / `location_place` / `location_saved` / `location_category` |
| status | text not null | `draft` / `active` / `paused` / `completed` / `archived` |
| interpretation_status | text | `pending` / `ready` / `failed` / `manual` |
| proposal | jsonb | AI proposal awaiting confirmation |
| snoozed_until | timestamptz | |
| completed_at | timestamptz | |
| completed_by_user_id | uuid FK null | |
| lock_version | integer not null default 1 | optimistic locking |
| change_seq | bigint not null | `nextval('change_seq')` on every aggregate write |
| deleted_at | timestamptz | tombstone |
| index (owner_user_id, change_seq), index (owner_user_id, status) | | |

### reminder_schedules (1:1)
`reminder_id` PK/FK, `local_start` timestamp, `timezone`, `recurrence` jsonb null (`{freq, interval, by_day, by_month_day, count, until}`; supported subset), `next_occurrence_at` timestamptz (index where not null).

### location_triggers (1:1)
| column | type | notes |
|---|---|---|
| reminder_id | uuid PK/FK | |
| mode | text | `place` / `saved_place` / `category` |
| place_id | uuid FK places null | |
| place_label | text null | user-authored label |
| saved_place_id | uuid FK null | |
| radius_m | integer default 150 | clamp 100–500 [A] |
| transition | text default 'enter' | |
| cooldown_minutes | integer default 120 | |
| check: exactly the field required by `mode` is set | | |

### location_trigger_categories
PK (`reminder_id`, `place_category_id`).

### saved_places
`id`, `user_id`, `label`, `lat`, `lng` (from a device fix or pin), unique (`user_id`, lower(`label`)).

### shared_reminders
`reminder_id` PK/FK, `household_id` FK (indexed), `shared_by_user_id`, `notify_policy` (`all_opted_in` / `assignee_only`), `shared_at`.

### reminder_assignments
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| reminder_id | uuid FK | |
| assignee_user_id | uuid FK | |
| assigned_by_user_id | uuid FK null | null = self-claim |
| kind | text | `claim` / `assignment` |
| status | text | `active` / `released` / `completed` / `expired` / `superseded` |
| claimed_via_device_id | uuid FK null | |
| expires_at | timestamptz null | 24 h default for claims |
| ended_at | timestamptz null | |
| **unique index `one_active_assignment` ON (reminder_id) WHERE status = 'active'** | | **the single-winner guarantee** |
| index (assignee_user_id) where status = 'active' | | |

Claim statement (inside the claim transaction, see ARCHITECTURE §8.2):
```sql
INSERT INTO reminder_assignments
  (id, reminder_id, assignee_user_id, kind, status, claimed_via_device_id, expires_at, inserted_at, updated_at)
VALUES ($1, $2, $3, 'claim', 'active', $4, now() + interval '24 hours', now(), now())
ON CONFLICT (reminder_id) WHERE status = 'active' DO NOTHING
RETURNING id;
```
In Ecto: `Repo.insert(changeset, on_conflict: :nothing, conflict_target: {:unsafe_fragment, "(reminder_id) WHERE status = 'active'"})`. A `nil` id means the claim was lost. The changeset also declares `unique_constraint(:reminder_id, name: :one_active_assignment)`, so a naive insert returns a changeset error instead of raising.

### reminder_activity (append-only, no location data)
`id`, `reminder_id`, `household_id` null, `actor_user_id` null (system), `action` (`created`, `updated`, `shared`, `unshared`, `claimed`, `released`, `assigned`, `completed`, `reopened`, `expired`, `deleted`), `metadata` jsonb, `inserted_at`. Indexes: (`household_id`, `inserted_at` desc), (`reminder_id`, `inserted_at` desc).

### idempotency_keys
| column | type | notes |
|---|---|---|
| user_id | uuid FK | PK part |
| key | uuid | PK part |
| request_fingerprint | bytea | hash of method + path + body; a mismatch → `422` |
| status | text | `in_progress` / `completed` |
| response_status | integer | |
| response_body | jsonb | replayed on repeat |
| inserted_at | timestamptz | purged after 24 h |

Concurrent replays: the first request inserts `in_progress` (the PK conflict decides the owner). Concurrent duplicates wait briefly and replay the stored response, or get `409 request_in_progress`.

---

## 5. Places

### place_categories (seeded allowlist)
`id` text PK (`groceries`, `convenience`, `pharmacy`, `atm`, `post_office`, `hardware`, `pet_store`, `fuel`, `laundry`), `name`, `active`.

### place_category_provider_types
PK (`place_category_id`, `provider`, `provider_type`). Providers: `fixture`, `google`.

### places
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| provider | text | `fixture` / `google` |
| provider_place_id | text | |
| lat, lng | double precision null | Google: purged at `coords_expire_at` [C 30-day rule] |
| coords_fetched_at, coords_expire_at | timestamptz null | Google: fetched + 28 d; fixture: null (no expiry) |
| name, address | text null | allowed for `fixture` only |
| provider_types | text[] | |
| unique (provider, provider_place_id) | | |
| **check (provider <> 'google' OR (name IS NULL AND address IS NULL))** | | Google storage rule |

### place_areas
`id`, `area_key` (geohash 5), `place_category_id`, `provider`, `status` (`fresh`/`fetching`/`failed`), `saturated` bool, `api_calls` int, `fetched_at`, `expires_at`; unique (`area_key`, `place_category_id`, `provider`).

### place_area_entries
PK (`place_area_id`, `place_id`).

---

## 6. Notifications & AI

### notification_events (append-only)
`id` (client-generated), `user_id`, `reminder_id`, `device_id` null, `delivery_id`, `channel` (`local_time` / `local_geofence` / `push_fallback`), `event` (`scheduled` / `delivered` / `opened` / `done` / `snoozed` / `not_here` / `claimed` / `dismissed` / `failed`), `occurrence_at` null, `place_id` null, `occurred_at`, `metadata`. Indexes on (`reminder_id`, `occurred_at` desc), (`user_id`, `occurred_at` desc).

### push_deliveries (stretch)
`id`, `device_id`, `delivery_id`, `kind`, `provider_ticket_id`, `status`, `error`; **unique (`device_id`, `delivery_id`)**.

### interpretation_logs
`id`, `user_id`, `reminder_id` null, `mode` (`async` / `sync`), `provider`, `model`, `prompt_version`, `input_text`, `output` jsonb, `outcome` (`valid` / `repaired` / `invalid` / `error` / `timeout` / `circuit_open`), `attempt`, `accepted_without_edit` null, `latency_ms`, `input_tokens`, `output_tokens`, `inserted_at`.

---

## 7. Sync

- `CREATE SEQUENCE change_seq;`. Reminder aggregate writes, sharing, assignments and household membership bump `change_seq`.
- Visible set: `owner_user_id = me` ∪ reminders shared to households where I'm an active member.
- Writers take `pg_advisory_xact_lock(hashtext(scope))` (scope = `user:<id>` or `household:<id>`) before `nextval`, so commits within a scope are ordered [A, verified by a concurrency test].
- Membership change → `scope_reset: [household_id]` in the next sync response.
- Tombstones kept 30 days; older cursor → `full_resync_required`.

---

## 8. Cleanup Jobs (Oban cron, maintenance queue)

| Data | Rule |
|---|---|
| Google coordinates | null at `coords_expire_at` (daily) |
| Expired claims | released after 24 h (every 5 min, `scheduler` queue) |
| idempotency_keys | delete after 24 h |
| user_tokens | delete 7 days after expiry |
| notification_events | delete after 90 d |
| interpretation_logs.input_text | null after 30 d |
| tombstones | hard-delete after 30 d |

Deletes run in batches (e.g. 1,000 rows per statement, looping) to show safe bulk maintenance.

---

## 9. Device-Side SQLite (contract reference)

`reminders` (incl. schedule/trigger JSON, sharing, active assignment) · `households`, `household_members` · `sync_state` · `outbox` · `candidate_places(place_id, provider, lat, lng, name, categories, area_key, coords_expire_at)` · `planned_regions` · `trigger_cooldowns` · `scheduled_notifications` · `delivered_ids` · `locks`.
