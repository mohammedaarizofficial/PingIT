# PingIT – Database Schema

Status: **Revision 3 — portfolio scope** · Last updated 2026-11-24 · Tags [C]/[A]/[V] per PRODUCT_SPEC.md.

PostgreSQL (Docker Compose). No PostGIS: coordinates are `double precision`, looked up by area key. UUID keys are **UUIDv4** (decided 2026-11-27; the earlier "UUIDv7 preferred" is superseded). Server-generated keys use `Ecto.UUID`; client-generated IDs (for example device identifiers) use a cryptographically random UUIDv4 (`expo-crypto` on mobile), so clients can create IDs offline.

Conventions (timestamps):
- **Module 1 tables (existing, unchanged):** Ecto `:utc_datetime_usec` columns, which are PostgreSQL `timestamp without time zone` as created by the existing migrations. This is an intentional schema difference. No retroactive migration of these tables is authorised.
- **Module 2 tables (approved, C8-R):** absolute instants use PostgreSQL `timestamptz`, created with Ecto `timestamps(type: :timestamptz)` or an equivalent column definition. Database-generated timestamps use `now()`. Ecto schema field types must match the resulting column types; compatibility is **to be verified before implementation** and is not claimed as verified.
- **Wall-clock intent** (for example `reminder_schedules.local_start`) stays `timestamp` together with an IANA `timezone`.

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
| confirmed_at | timestamp (`utc_datetime_usec`) null | Module 1 migration type; unchanged (see Conventions) |
| display_name | text not null | visible to household members |
| timezone | text not null | IANA |
| locale | text not null default 'en' | localisation-ready |
| settings | jsonb not null default '{}' | quiet hours, cooldown default |
| reminder_ownership_id | uuid null | the one designated reminder device, stored only as its active ownership in `device_ownerships`. The reminder device is derived as `device_ownerships.device_id` (M7b removed the stored `reminder_device_id`). FK `(id, reminder_ownership_id)` â `device_ownerships(user_id, id)` (`users_reminder_ownership_fkey`, `NO ACTION`) guarantees the designation belongs to the same user. Cleared when that ownership is released or revoked. |

### user_tokens
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK | |
| device_id | uuid null | No foreign key since M6. The session binding is `ownership_id`, whose composite FK `(ownership_id, user_id, device_id)` also checks this value (`user_tokens_ownership_fkey`). |
| context | text | `session` / `reset_password` / `confirm` |
| token_hash | bytea unique | SHA-256 of a random 32-byte token |
| sent_to | text null | email for reset/confirm |
| inserted_at | timestamp (`utc_datetime_usec`) not null | added 2026-11-27 (Module 1); Module 1 migration type, unchanged |
| expires_at, last_used_at, revoked_at | timestamp (`utc_datetime_usec`) | session: 60-day sliding, renewed at most once per 24 hours; reset tokens are single-use (consumed by setting `revoked_at`), expire after 1 hour, and are invalidated by a newer reset request for the same user (approved 2026-11-29) |

Token rules (approved 2026-11-27): 32 cryptographically random bytes per token; only `SHA-256(token)` is stored in `token_hash`; the raw token is never logged. `device_id` is logical session management, not cryptographic device binding. Logout revokes one session token. Password reset revokes all `session` tokens of the user in the same transaction as the password change. Reset-token generation, hashing and delivery are described in the reset-token rules below.

### devices
| column | type | notes |
|---|---|---|
| id | uuid PK | generated on first launch |
| platform | text | `ios` / `android` |
| app_version, os_version, model | text | |
| push_token | text null unique | stretch |
| capabilities | jsonb | `{notifications, location, precise_location, exact_alarms}` |
| last_seen_at, last_planner_run_at | timestamp (`utc_datetime_usec`) | Module 1 migration type; unchanged |
| planned_region_count | integer | |
| revoked_at | timestamp (`utc_datetime_usec`) | Module 1 migration type; unchanged |

### M1-F ownership constraints (approved 2026-11-29; implemented in M1-F S6, accepted by the owner)

> **Superseded.** The composite keys below were removed by M6 (`20261206100002`). The legacy columns they referenced were removed by M7b (`20261206100006`, implemented, not applied). The text is kept as history.

The three S6 migrations exist: `20261130100001_add_device_owner_indexes_concurrently`, `20261130100002_add_device_owner_composite_constraints_not_valid` and `20261130100003_validate_device_owner_composite_constraints`. They have been applied and verified on the local test database `pingit_test` through the test alias. They have **not** been executed against production or any other non-test database; per-target existing-data validation and separate authorization remain required for each such target. The owner has confirmed that production uses PostgreSQL 15 or later, which the column-list `ON DELETE SET NULL` requires.

- **Unique index** `devices(user_id, id)`: target for the composite foreign keys below. `id` remains the primary key.
- **users → devices:** composite FK `(id, reminder_device_id)` referencing `devices(user_id, id)` with `ON DELETE SET NULL (reminder_device_id)`. Replaces the single-column FK from migration `20261128100005`. The `SET NULL` column list requires PostgreSQL 15 or later; the project uses PostgreSQL 18. Optional index on `users(reminder_device_id)` (B2 finding L3). **Dropped by M6 (migration `20261206100002`).**
- **user_tokens → devices:** composite FK `(user_id, device_id)` referencing `devices(user_id, id)` with `ON DELETE CASCADE`. Replaces the single-column FK from migration `20261128100004`. `SET NULL` on `device_id` is not used because `user_id` is not null. **Dropped by M6 (migration `20261206100002`).**
- **Revoked devices:** a composite FK cannot enforce `revoked_at IS NULL`. The reminder-device and token paths must check it in the application or in the same atomic statement.
- **Existing-data validation (before S6 runs):** each query must return zero rows.
  - `SELECT u.id FROM users u JOIN devices d ON d.id = u.reminder_device_id WHERE d.user_id <> u.id;`
  - `SELECT t.id FROM user_tokens t JOIN devices d ON d.id = t.device_id WHERE d.user_id <> t.user_id;`
- **Rollback:** automatic rollback is deliberately unsupported. The `down/0` functions of migrations `20261130100002` and `20261130100003` raise, so they never remove the composite constraints or restore the single-column keys. No rollback procedure has been tested. Any reversal requires a separately reviewed and explicitly authorized manual migration or recovery plan. Restoring single-column keys would remove the ownership guarantee.
- **Oban table:** the `oban_jobs` table is created by `Oban.Migration` in S1. It is not part of this schema.

### Device identity and account ownership (current model after M7b)

A device is a permanent identity with no owner column. Account ownership is a separate record in `device_ownerships`, which is the only authoritative ownership relationship. This section describes the state after migrations `20261205100001` to `20261206100006`. Migrations `20261206100002` (M6) to `20261206100005` (M7a-2) are applied on the scratch database `pingit_ownership_mvp_test`. Migration `20261206100006` (M7b) is implemented in code and in its migration file, and it is **not applied** to any database.

- **`devices`:** identity (`id`, `platform`), installation metadata (`app_version`, `os_version`, `model`, `push_token`, `capabilities`, `last_seen_at`, `last_planner_run_at`, `planned_region_count`), `revoked_at`, and `inserted_at` / `updated_at`. There is no owner column. `devices.user_id` was removed by M7b. A revoked device can never be claimed again, by any account.
- **`device_ownerships`:** who holds a device and when. `released_at` and `release_reason` (`logout` or `revoked`) end an ownership. At most one row per device is active: partial unique index `device_ownerships_one_active_owner` on `device_id WHERE released_at IS NULL`. `device_id` is `ON DELETE RESTRICT`, so a device with ownership history cannot be deleted directly. Deleting a user cascades to its ownership rows.
- **`user_tokens.ownership_id`:** every session token references the ownership it was issued under: FK `(ownership_id, user_id, device_id)` to `device_ownerships(id, user_id, device_id)`, `ON DELETE CASCADE` (`user_tokens_ownership_fkey`). Check `user_tokens_session_ownership_check`: a session token must have both `device_id` and `ownership_id`. A session whose ownership is released is not authorised, even if its token row is not revoked.
- **Reminder designation (M7b, implemented, not applied):** the only stored designation is `users.reminder_ownership_id`. The reminder device is derived from it: `device_ownerships.device_id`. The public API's `reminder_device_id` is that derived value, so the external contract is unchanged. The same-user guarantee is `users_reminder_ownership_fkey` `(id, reminder_ownership_id)` → `device_ownerships(user_id, id)` with `NO ACTION`, which the M6 migration (`20261206100002`) set up. No second, independently stored device designation exists. Releasing or revoking the ownership clears the designation in the same transaction.
- **Tombstone protection:** `devices_tombstone_scrub_check` requires every scrubbed field to be NULL or empty for a revoked device. M7a-2 (`20261206100005`) introduced it with `user_id` in its condition. M7b drops and recreates it without `user_id`, NOT VALID then VALIDATE, in the same transaction, keeping every other condition. `devices_live_metadata_check` (M7a-1b) requires `app_version`, `os_version`, `model` and `updated_at` for a live device.
- **Cross-account reuse:** a released device can be claimed by a second account. A claim is refused only while another account holds an active ownership, or when the device is revoked. The first account's sessions were revoked on logout and stay invalid.

**Migration history and status**

- **M6 (`20261206100002`), applied on the scratch database:** drops the composite keys `users_reminder_device_owner_fkey` and `user_tokens_device_owner_fkey`, and replaces `users_reminder_ownership_fkey` with the `NO ACTION` version. Preconditions refuse inconsistent data without repairing it.
- **M7a-1 (`20261206100003`), applied:** `devices.user_id`, `app_version`, `os_version`, `model` and `updated_at` become nullable. Revoked devices are scrubbed. `devices_live_metadata_check` is added.
- **M7a-1b (`20261206100004`), applied:** relaxes `devices_live_metadata_check` so a live device no longer needs `user_id`. R2 claims leave `devices.user_id` NULL. R1 rows that still write it remain valid.
- **M7a-2 (`20261206100005`), applied:** re-scrubs every revoked device and adds `devices_tombstone_scrub_check`.
- **M7b (`20261206100006`), implemented, not applied:** in one transaction under an ACCESS EXCLUSIVE lock on `devices`, `users`, `user_tokens` and `device_ownerships`:
  1. refuses, without repairing, if a reminder designation references a released ownership, if its device differs from the ownership's device, or if only one of its two columns is set;
  2. drops and recreates `devices_tombstone_scrub_check` without `user_id`, NOT VALID then VALIDATE;
  3. drops `devices_user_id_fkey`, drops `devices_user_id_index`, and drops `devices.user_id`;
  4. drops `users_reminder_pairing_fkey`, drops `users_reminder_pairing_check`, drops `users_reminder_device_id_index`, and drops `users.reminder_device_id`.
  No `CASCADE` is used. A dependency not handled above makes the drop fail and roll back the whole migration. No trigger is added. Its `down/0` refuses. The legacy `devices.user_id` values were non-authoritative and are discarded, not archived. Recovery from M7b is a separately reviewed restore from a backup taken before the migration (`docs/DATABASE_BACKUP_RESTORE.md`).
- **Deployment gate for M6 and later:** every R1 instance must be stopped before M7a-2 and M7b are applied. R1 still writes `devices.user_id` and `users.reminder_device_id`, and after M7b it would fail. A mixed-version rollout is not safe for either migration.

**Account deletion: not enabled.** There is no account-deletion endpoint, and the cleanup service is not implemented. Deleting a user row directly removes its ownership rows, session tokens and designation. It does not remove device identities. Account deletion must stay disabled until the cleanup service below exists.

**Account-deletion policy (approved; orphan cleanup rules decided 2026-12-06):**

- Deleting a user removes that user's personal ownership history: every `device_ownerships` row owned by the user, active or released, and the session tokens bound to those ownerships.
- A device that another account still holds an active ownership of is preserved. Its identity and that other account's ownership are unaffected.
- A non-revoked device identity that becomes orphaned (no active ownership by any account) is deleted, together with all of its ownership history, including released rows that belong to other accounts. The cleanup deletes these ownership rows first, in the same transaction, so `device_ownerships.device_id ON DELETE RESTRICT` is preserved and is not bypassed.
- A revoked device is retained as a tombstone after account deletion. Only the deleting account's ownership rows are removed. Other accounts' ownership history on that tombstone is retained. Tombstones are kept indefinitely. A tombstone keeps only: device ID, platform, `revoked_at` and `inserted_at`. Its account-specific metadata is cleared. The permanent revocation block means the same device ID can never be claimed again.
- An unexpected reminder designation on an orphaned device must fail the cleanup safely. It must never clear another account's designation.
- The cleanup is all-or-nothing per device. A partial cleanup is not allowed, and account deletion stays disabled until the whole service is implemented and tested.

**Historical note.** Before M6, `devices.user_id ON DELETE CASCADE` deleted a device when its first claimer was deleted. That blocked deletion while another account held the device, and it lost revocation blocks. M6 and M7b remove that relationship, so this cascade no longer exists.

**Test database safety:** database-backed tests require an explicit `POSTGRES_TEST_DB` ending in `_test`. It is never defaulted, so an unset value fails at config load, before any migration or truncation. `pingit_test` is refused even when named explicitly. The concurrency suite truncates tables; its allowlist (`PingitServer.TestDatabase`) accepts only `pingit_concurrency_test` or the configured `*_test` name, never `pingit_test`. The `test` alias migrates only the database it is given. CI uses the dedicated names `pingit_ci_test` (backend) and `pingit_concurrency_test` (concurrency), and local verification uses a scratch database such as `pingit_ownership_mvp_test`.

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

**Focused Module 2 MVP (approved 2026-12-08).** The `reminders` table is the MVP table, created by migration `20261201100001_create_reminders`. Module 2 keeps its existing columns and field names, and keeps the owner column as `user_id`. Module 2 adds:
- `change_seq bigint`, set from the `change_seq` sequence on every actual sync-visible mutation (see section 7). Added by migration `20261208100001_add_reminder_change_seq` (2026-12-08): `bigint NOT NULL`, backfilled in creation order under the change-feed lock, with a unique index and a `(user_id, change_seq)` index.
- `timestamptz` for persisted instants, after the verification below. The migration is not yet written or authorised.

The following items from the Module 2 design below are **not** Module 2 MVP, and stay deferred: `owner_user_id`, `raw_text`, `reminder_category_id`, `trigger_kind`, `interpretation_status`, `proposal`, `completed_by_user_id`, `schedule_revision`, and the `reminder_categories`, `reminder_schedules` and `idempotency_keys` tables.

**Timestamp verification (required before any migration).** The current columns are `timestamp without time zone`. The target is `timestamptz`. Before a migration, do the following, and do not convert blindly:
1. Inspect the existing stored values.
2. Establish how the application wrote them. Reading the source is not evidence of the stored zone. The schema uses Ecto `:utc_datetime_usec` fields, but the write paths have not been verified against stored data. Do not assume that the stored values are UTC.
3. Record which zone the stored values represent.
4. Only then convert, in a migration that is separately authorised and tested on the test database first.

### reminder_categories (seeded allowlist)
*Deferred. Not Module 2 MVP (focused contract, 2026-12-08).*
`id` text PK, `name` text not null, `active` boolean not null default true. Module 2 seed rows (approved): `shopping` (Shopping), `errand` (Errand), `health` (Health), `work` (Work), `home` (Home), `finance` (Finance), `personal` (Personal). The Module 2 API returns active rows only; the `active` field is not included in the response element. Place categories are a separate table, defined in Module 7.

### reminders
| column | type | notes |
|---|---|---|
| id | uuid PK | client-generated *(superseded for the Module 2 MVP, 2026-12-08: IDs are server-generated; the current `reminders` table uses `autogenerate`)* |
| owner_user_id | uuid FK | |
| raw_text | text | redacted from logs |
| task | text not null | Module 2 limit: at most 100 graphemes, enforced in the application (Elixir). Column stays `text`. |
| notes | text | Module 2 limit: at most 500 graphemes, enforced in the application. Column stays `text`. |
| reminder_category_id | text FK null, `ON DELETE RESTRICT` | Module 2 allowlist: see `reminder_categories` |
| trigger_kind | text not null | Module 2: `time_once` / `time_recurring`. Location values (`location_place`, `location_saved`, `location_category`) are Module 7; `none` is not used in Module 2. |
| status | text not null | Module 2: `active` / `completed`. Deletion is represented by `deleted_at`, not a status. `draft`, `paused` and `archived` are not used in Module 2. |
| interpretation_status | text | `pending` / `ready` / `failed` / `manual` |
| proposal | jsonb | AI proposal awaiting confirmation |
| snoozed_until | timestamptz | |
| completed_at | timestamptz | |
| completed_by_user_id | uuid FK null | |
| lock_version | integer not null, `CHECK (lock_version >= 1)` | Optimistic locking. Set by the database trigger only: 1 on insert, incremented once per reminder per transaction when a sync-visible change occurs. Never supplied by the application. |
| change_seq | bigint not null, no column default | Set by the database trigger only, from `nextval('change_seq')`, once per reminder per transaction when a sync-visible change occurs. Unique across all reminders (unique index). |
| change_txid | xid8 not null | Transaction identity of the last allocation (`pg_current_xact_id()`). Used by the trigger so one reminder allocates at most once per transaction. Set by the trigger only. |
| schedule_revision | integer not null default 0, `CHECK (schedule_revision >= 0)` | Incremented by the schedule trigger when a normalised schedule change occurs. Never changed by the application directly. |
| deleted_at | timestamptz | Tombstone. Soft delete only; no hard delete. |
| inserted_at | timestamptz not null default `now()` | Database transaction time at insert. |
| updated_at | timestamptz not null default `now()` | Database transaction time, set by the trigger on each sync-visible change. |
| index (owner_user_id, change_seq); unique index (change_seq) | | Unique global `change_seq` index; owner-scoped index for sync and list. |

### reminder_schedules (1:1)
*Deferred. Not Module 2 MVP (focused contract, 2026-12-08).*
`reminder_id` PK/FK (`ON DELETE RESTRICT`), `local_start` timestamp, `timezone`, `recurrence` jsonb null (`{freq, interval, by_day, by_month_day, count, until}`; supported subset). Module 2 stores and validates `local_start`, `timezone` and `recurrence` only. `next_occurrence_at` timestamptz (index where not null) is **Module 3**; recurrence expansion is Module 3. Schedule rows are never hard-deleted; a schedule change changes the parent reminder's `schedule_revision` through the database trigger.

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
*Deferred. Not Module 2 MVP (focused contract, 2026-12-08): no table, lease, fencing or redaction is required or built for Module 2. The rules below are the deferred design, kept as history.*
| column | type | notes |
|---|---|---|
| user_id | uuid FK, `ON DELETE RESTRICT` | PK part |
| key | uuid | PK part |
| request_fingerprint | bytea, 32 bytes | SHA-256 of method, path and canonical JSON body. A mismatch → `422 idempotency_mismatch` |
| reminder_id | uuid FK null, `ON DELETE RESTRICT` | Set for reminder operations; NULL for other operations. Used to redact stored responses when the reminder is soft-deleted. |
| status | text | `in_progress` / `completed` |
| lease_token | uuid null | Fencing token of the current lease holder. Required while `in_progress`; NULL when `completed`. |
| lease_expires_at | timestamptz null | End of the current lease. Required while `in_progress`; NULL when `completed`. |
| completed_at | timestamptz null | Set when status becomes `completed`. Logical expiry is 24 hours after this value. |
| response_status | integer | Original HTTP status. Required when `completed`. |
| response_body | jsonb | Original response body, rendered in the application. **Required (non-null) when `completed`.** Replayed on repeat. Redacted to `{"reminder": {"id", "deleted": true, "deleted_at"}}` when the reminder is soft-deleted; the status is unchanged. |
| inserted_at | timestamptz not null default `now()` | Database transaction time at insert |

Lifecycle constraint (required): `in_progress` rows have a lease token and lease expiry and no completion fields; `completed` rows have `completed_at`, `response_status` and `response_body` and no lease fields.

**Expiry:** a `completed` key is valid for 24 hours after `completed_at`. An expired row behaves as absent: a new request takes it over atomically. **No physical purge is approved for Module 2**; expired rows remain until a separately approved mechanism removes them.

**Claim (approved):** a new request inserts without the global advisory lock. Only if the insert conflicts does the request acquire the shared transaction-level advisory lock, then re-run insert-or-read in a new statement, and inspect the existing row only after the lock is held. Replay holds the shared lock until the stored response has been read. Takeover of an expired key is a single conditional update, fenced by the lease token. A stale lease holder cannot commit a reminder mutation.

---

## 5. Places

**M15A status (2026-12-08):** no places tables are created. Fixture places are read from `shared/fixtures/places/abu-dhabi-demo.json` at compile time by `PingitServer.Places.Fixture`, and candidates are served from memory. The `places`, `place_areas`, `place_area_entries` and `place_category_provider_types` tables below remain **planned**. Persistence is added only when a provider or cache needs it (for example, the Google adapter, which is deferred). The reminder category vocabulary in the table below is the one used by candidates.

### place_categories (seeded allowlist)
`id` text PK (`groceries`, `convenience`, `pharmacy`, `atm`, `post_office`, `hardware`, `pet_store`, `fuel`, `laundry`), `name`, `active`.

**Implemented vs planned categories (do not mix them).**

| Vocabulary | Status | Where it lives | Used by |
|---|---|---|---|
| MVP place categories: `grocery_store`, `pharmacy`, `hardware_store`, `bank`, `post_office`, `fuel_station`, `restaurant`, `cafe`, `electronics_store`, `pet_store` (10) | **Implemented, canonical now** | `Reminder.place_categories/0`, stored in `reminders.place_categories` (text array, validated in the application and the `reminders` check constraints) | Reminder CRUD, OpenAPI, AI interpretation contract and prompt |
| Module 7 place categories: `groceries`, `convenience`, `pharmacy`, `atm`, `post_office`, `hardware`, `pet_store`, `fuel`, `laundry` | **Planned, not implemented** | This table (`place_categories`), not created or seeded | Nothing yet |

The two sets use different identifiers (`grocery_store` vs `groceries`, `fuel_station` vs `fuel`, `bank` vs `atm`, `hardware_store` vs `hardware`), and `laundry`, `convenience` and `restaurant`/`cafe` do not map one-to-one. Module 7 must define a mapping and migrate existing reminder values before it seeds this table. Until then, do not seed it and do not let the AI or the API emit its identifiers.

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

**Focused Module 2 MVP (approved 2026-12-08).** `change_seq` is Module 2 scope: `CREATE SEQUENCE change_seq CACHE 1`, with a `change_seq` value on each reminder. Every actual sync-visible mutation receives a new value. These are create, a PATCH that changes a value, a complete that changes state, snooze and soft delete. No-op writes allocate nothing and do not change `lock_version`. An actual mutation increments `change_seq` and `lock_version` exactly once. Validation failures, `409` conflicts and rolled-back operations leave no visible change. Allocation is performed by an application-level Elixir ChangeFeed helper, not by database triggers, in the MVP. Every sync-visible mutation runs in one transaction. It acquires the global transaction-level advisory lock before allocating `change_seq`, validates ownership and `lock_version` before allocating, allocates only for an actual change, and writes the reminder and its `change_seq` in the same transaction. The sequence uses `CACHE 1`. Readers take no lock: the page is one statement, and writer serialisation makes every committed snapshot a prefix of the allocated sequence. Tombstones are retained, with no pruning job and no `sync_floor`. Implemented 2026-12-08 (application-level ChangeFeed, `server/lib/pingit_server/reminders/change_feed.ex`). The commit-ordering guarantee is covered by the `:concurrency` test `server/test/pingit_server/reminders_sync_concurrency_test.exs`. The no-op rule is implemented in `Reminders.apply_change/2`. The `replace` and schedule-change writes in the bullet below do not exist in Module 2 MVP.

- `CREATE SEQUENCE change_seq CACHE 1;` (no column default). Module 2 reminder aggregate writes (create, replace, patch, complete, snooze, soft delete, schedule change) allocate `change_seq` through the database trigger, once per reminder per transaction. Sharing, assignments and household membership are Modules 5 and 6.
- Visible set: `owner_user_id = me` ∪ reminders shared to households where I'm an active member.
- Module 2 ordering (approved design): one **global** transaction-level exclusive advisory lock with a fixed two-integer key is taken by every synchronisation-visible write **before** parent and schedule row locks and before `nextval`. The lock is held until commit or rollback. Readers (sync and list) take the shared transaction-level lock before cursor validation and the page query. *(Superseded for the implemented MVP, 2026-12-08: readers take no lock; see section 7 focused text.)* Trigger functions verify the exclusive lock and never acquire it. The ordering guarantee is **reasoned from the design and is not yet covered by a passing test**; the required concurrency test is listed in `development-plan.md` Module 2.
- Membership change → `scope_reset` (Module 5). Module 2 sync responses omit `scope_reset`.
- Module 2: tombstones are returned at cursor zero and retained indefinitely; no pruning, retention job or `sync_floor` is approved. `full_resync_required` is always `false` in Module 2. Retention (30 days, previously written here) is deferred to Module 8 or 9 and needs separate approval; when it exists, a cursor older than the retained window will return `full_resync_required: true`.

---

## 8. Cleanup Jobs (Oban cron, maintenance queue)

| Data | Rule |
|---|---|
| Google coordinates | null at `coords_expire_at` (daily) |
| Expired claims | released after 24 h (every 5 min, `scheduler` queue) |
| idempotency_keys | completed keys expire logically 24 h after `completed_at` (behave as absent). No physical purge is approved for Module 2; a purge mechanism needs separate approval. |
| user_tokens | delete 7 days after expiry |
| notification_events | delete after 90 d |
| interpretation_logs.input_text | null after 30 d |
| tombstones | hard-delete after 30 d |

Deletes run in batches (e.g. 1,000 rows per statement, looping) to show safe bulk maintenance.

---

## 9. Device-Side SQLite (contract reference)

**Focused Module 2 mobile store (approved 2026-12-08).** Module 2 needs only `reminders` and `sync_state`, scoped per account. The `outbox` and the other tables listed below are later modules. The `outbox` is excluded from Module 2 because offline writes are excluded. Account reminder rows remain in local storage after logout, associated with their owning account. A different account must never read or modify them. Guest/demo reminders stay separate and never synchronise. Logout does not wipe all account reminders (owner-approved 2026-12-08).

`reminders` (incl. schedule/trigger JSON, sharing, active assignment) · `households`, `household_members` · `sync_state` · `outbox` · `candidate_places(place_id, provider, lat, lng, name, categories, area_key, coords_expire_at)` · `planned_regions` · `trigger_cooldowns` · `scheduled_notifications` · `delivered_ids` · `locks`.
