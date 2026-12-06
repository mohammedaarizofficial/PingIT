# Module 1 — Authentication: approved plan

Follows `docs/module-template.md`. **Status (reconciled 2026-12-05): backend implementation for M1-B1 through M1-F S7 is committed on `feature/module-1-backend-b1`; HEAD is `fe91792`. Module 1 is NOT closed.** Commits: M1-B1 `4c581cf`, M1-B2 `201dc64`, M1-C0/C1 `93c9a64`, M1-C2 `c45e6a6`, M1-C4 `43f6776`, M1-C5 `aaed2b2` (OAS1 and OAS3 only; OAS2 not implemented), M1-C6 `8027d93`, M1-F S0–S4 `db4fb37`, S5 `7606bfe`, S6 `2246c07`, S7 `fe917929fee2bf41f5cd388a9671a506cf1d6918`. On origin at the last fetch: all through `db4fb37` and C2–C6; S5, S6 and S7 are local only. Still outstanding: physical iPhone acceptance (§18 items 9, 10, 12), the mobile part of M1-D/E, CI verification after pushing, the fresh-clone check (E1), S7 owner acceptance, and the Module 1 completion review (G). Decisions approved 2026-11-27. See `docs/module-1-record.md`.** Decisions below were approved on 2026-11-27. This file records decisions and the implementation sequence. Nothing here is implemented, tested or verified yet.

**Task labels.** This document uses canonical labels (M1-B1, M1-B2, M1-C0, M1-C1, M1-C2, M1-C4, M1-C5, M1-C6, M1-F, M1-D/E; carry-over CO1-CO5). Older text below that says "task B", "task C", "task D" and so on is legacy. The legacy-to-canonical mapping, with the approved task order, is in `docs/development-plan.md`, section "Canonical task labels and legacy mapping". Where a legacy label survives in this document, that mapping applies.

**Exposure warning.** The M1-C2 endpoints (register, login, logout, `/me`) was gated on M1-C4 (rate limiting). M1-C4 is implemented and committed (`43f6776`), and its tests were re-run on 2026-12-05. Public exposure still requires the production decisions listed in `docs/module-1-record.md` (trusted-proxy design, the `force_ssl` and forwarded-header decision, the per-node limiter, and a production mail provider).

Source of truth order: `docs/DEVELOPMENT_ROADMAP.md` (Revision 3), then `docs/development-plan.md` Module 1, then `docs/API_SPEC.md`, `docs/DATABASE_SCHEMA.md` and `docs/ARCHITECTURE.md`. Where the approved decisions below change an earlier document, the affected document has been updated to match.

---

## 1. Module name and number
Module 1 — Authentication. Two implementation slices: **slice A** (register, login, `/me`, logout, authentication, rate limiting) and **slice B** (password reset, devices, `/me` updates).

## 2. Objective
Users can register, log in and log out on a device. Every protected API call is authorized server-side. The mobile app keeps the session token only in SecureStore, restores the session after a restart, and distinguishes an unreachable server from an expired or revoked session.

## 3. Approved decisions (2026-11-27)

| # | Area | Decision |
|---|---|---|
| D-B1 | Backend architecture | Hand-written `Accounts` and `Devices` contexts. The generated browser/session code from `mix phx.gen.auth` is **not** used. |
| D-B2 | Routes | Approved versioned routes only (section 5). No unversioned authentication routes. |
| D-B3 | Server authority | All authentication, authorization and validation decisions are made on the server. The mobile app validates only for usability. |
| D-B4 | Rate limiting (M1-C4) | Existing OTP and ETS design (ARCHITECTURE D17): `PingitServer.Infra.RateLimiter` GenServer in the supervision tree, owning a `:public` ETS table. |
| D-H1 | Password hashing | **Argon2id via `argon2_elixir`.** See section 6. |
| D-R1 | Registration privacy | Generic response for new and duplicate emails (section 5.1). No email verification in slice A. |
| D-R2 | Login privacy | Generic error for unknown email and for wrong password. |
| D-T1 | Tokens | 32 cryptographically random bytes per session. Only the SHA-256 hash is stored. Each token row references a device. 60-day sliding expiry with throttled renewal. |
| D-T2 | Device association | **Logical session management, not cryptographic device binding.** See section 7. |
| D-S1 | Schema | Add `user_tokens.inserted_at`. UUID primary keys generated as **UUIDv4** (server: `Ecto.UUID`; client device id: `expo-crypto`). |
| D-S2 | `/api/v1/me` | Response wrapped as `{ "user": { … } }` (section 5.4). |
| D-S3 | `PATCH /me` | Arbitrary `settings` updates deferred. |
| D-P1 | Password reset | Module 1 slice B. Single-use random token, hash-only storage, 1-hour expiry, sessions revoked on success, Swoosh test adapter and development mailbox, no token logging, no production email provider. |
| D-M1 | Mobile secure storage | `expo-secure-store` for credentials. Tokens exclusively in SecureStore. |
| D-M2 | Mobile UUIDs | `expo-crypto` for random UUIDv4 device identifiers. |
| D-M3 | Mobile testing | Jest and React Native Testing Library (ARCHITECTURE D24). |
| D-M7 | Mobile i18n | i18next, react-i18next, expo-localization, intl-pluralrules; English first; RTL-ready (ARCHITECTURE D27). |
| D-H2 | Argon2 package version | Approved 2026-11-28: `{:argon2_elixir, "~> 5.0"}`. The committed `mix.lock` pins 5.0.0, the latest release and the version probed (section 6). |
| D-M4 | Mobile routing | Expo Router, after the migration in section 9.4. |
| D-M5 | Mobile request layer | One shared API request core. One centralized authentication provider. |
| D-M6 | Connectivity | Network failures are distinguished from `401`. Tokens are retained when the server is temporarily unreachable. |
| D-P2 | Background reset-email delivery (M1-F) | **Oban**, approved 2026-11-29 for asynchronous delivery. Not installed yet; the dependency, configuration and migration belong to M1-F S1. |
| D-FK1 | Composite ownership foreign keys (M1-F) | Approved in principle 2026-11-29. Migration requires existing-data validation and separate implementation authorization (M1-F S6). Application-level ownership checks remain mandatory. |
| D-P3 | Production email provider | **Deferred** (2026-11-29). No provider or credentials selected. Production reset delivery is unavailable; the production forgot route returns `503 service_unavailable` until a provider is approved and configured (D-P3 blocker). |
| D-R3 | Reset token replacement (M1-F) | Approved 2026-11-29: a new reset request invalidates earlier unused reset tokens for the same account. |
| D-RL1 | Forgot and reset rate limits (M1-F) | Approved 2026-11-29: forgot 5/hour per IP and 3/hour per normalized email, applied before account lookup; reset 20/15 minutes per IP only. See section 16.1. |
| D-R4 | Reset token errors (M1-F) | Approved 2026-11-29: an invalid, expired, used or otherwise unusable reset token returns `422 validation_failed` with `details: {"token": ["is invalid or has expired"]}`. |

## 4. Scope and exclusions

(Legacy slice A = M1-C1, M1-C2, M1-C4, M1-D, M1-E. Legacy slice B = M1-F.)

**In scope (slice A):** registration, login, current user, logout, bearer authentication, device association, session renewal, login/register rate limiting, mobile SecureStore, shared request core, auth provider, login and register screens, session restore, expired-session handling.

**In scope (slice B):** password reset, `GET/PATCH /me` (without arbitrary `settings`), `PUT /me/reminder-device`, `GET/PUT/DELETE /devices/:id`, forgot/reset rate limiting, reset screens.

**Out of scope:** email verification (not required in slice A); production email provider; magic links; browser or LiveView authentication; `force_logout` over Channels (Module 8); heartbeat and acks (Modules 2 and 7); `push_token` behaviour; arbitrary `PATCH /me` settings; Oban token cleanup; AI rate limits.

## 5. API contract

Base path `/api/v1` (`API_SPEC.md` §1). Error envelope `{ "error": { "code", "message", "details" } }`. Headers: `Authorization: Bearer <token>` and `X-Device-Id` on authenticated calls. Tokens never appear in URLs or query strings.

### 5.1 `POST /api/v1/auth/register`
- Auth: none. Rate limit: per IP.
- Request: `{ "email", "password", "display_name", "timezone", "locale" }`. No device object (no session is issued here; the device is registered at login).
- Response for **new and duplicate email alike**: `202 Accepted`, body `{ "status": "accepted" }`. Same status, same body, similar timing (the password hash is computed on both paths).
- `422 validation_failed` for malformed email, password under 12 characters or over the maximum, invalid timezone or locale. Field errors in `details`. These responses do not depend on whether the email exists.
- `429 rate_limited` with `Retry-After`.
- Consequence: a new user signs in separately after registering. Mobile copy must be neutral (for example "If these details are valid, you can now sign in.").

### 5.2 `POST /api/v1/auth/login`
- Auth: none. Rate limit: per IP and per normalized email.
- Request: `{ "email", "password", "device": { "id", "platform", "app_version", "os_version", "model" } }`.
- `200`: `Session` = `{ "token", "expires_at", "user": { "id", "email", "display_name", "timezone", "locale", "reminder_device_id" } }`.
- `401 unauthorized`: **identical** body for unknown email and wrong password. Timing equalized with a dummy hash.
- `422 validation_failed` if `device.id` already belongs to a different user. This is generic. The device is never reassigned.
- `429 rate_limited`.

### 5.3 `DELETE /api/v1/auth/session`
- Auth: bearer only (no `X-Device-Id`). Ends the caller's presented session only. Other devices stay signed in.
- Recoverable logout (approved rule). The token is resolved by its hash, including expired and revoked rows:
  - Live session on an active ownership: ends the session and releases the ownership. `204`.
  - Ownership already released (a completed logout, or a revoked device): nothing else changes. `204`, so a retry is idempotent.
  - Expired or revoked session whose ownership is still active, and no live session references that ownership: releases the ownership and revokes its remaining sessions. `204`.
  - Expired or revoked session whose ownership is still active, and a live session references it (a superseded token): `401`. Nothing is released or revoked.
  - Unknown, malformed or non-session token: `401` with the generic body, and no state change.
- A revoked device stays revoked. Recovery never reclaims it.
- Rate limiting: `DELETE /api/v1/auth/session` is limited per client IP, 30 attempts per 15 minutes (`logout_ip`), counting every attempt whether or not the token is valid. Above that, `429 rate_limited` with an integer `Retry-After`. The limit runs before the token lookup, because the route resolves a presented bearer token without first verifying it.

### 5.4 `GET /api/v1/me`
- Auth: bearer. `X-Device-Id` must match the token's device.
- `200`: `{ "user": { "id", "email", "display_name", "timezone", "locale", "reminder_device_id" } }`.
- `401 unauthorized`: missing, malformed, unknown, expired or revoked token; revoked device; deleted user; mismatched device header. One generic body.

### 5.5 Slice B routes (same conventions)
- `POST /api/v1/auth/password/forgot` → `{ "email" }` → `202 { "status": "accepted" }`, identical for known and unknown emails. `422 validation_failed` (malformed email), `429 rate_limited` with `Retry-After` (per IP and per normalized email, applied before account lookup), `503 service_unavailable` (limiter unavailable, or production delivery not configured, D-P3). Delivery is asynchronous (section 8).
- `POST /api/v1/auth/password/reset` → `{ "token", "password" }` → `204 No Content`. Validation order: password policy first, then reset-token validity (C3). An unusable token returns `422 validation_failed` with `details: {"token": ["is invalid or has expired"]}`. Success revokes all session tokens for the user in the same transaction as the password update. `429 rate_limited` (per IP only, 20 per 15 minutes). `503 service_unavailable` when limiting is unavailable.
- `PATCH /api/v1/me` → `{ "display_name?", "timezone?", "locale?" }` → `200 { "user": { … } }` (same six fields as `GET /me`). An empty body is a `200` no-op. Only these three fields are editable. `settings` is deferred (D-S3). `email`, `user_id`, `hashed_password`, `confirmed_at` and `reminder_device_id` are never accepted. `401` for missing or invalid authentication; `422 validation_failed` with field details. The profile changeset is separate from the registration changeset.
- `PUT /api/v1/me/reminder-device` → `{ "device_id" }` → `200 { "user": { … } }`. The device must belong to the caller and not be revoked. A foreign, missing or revoked device returns the same generic `404 not_found`. Ownership is checked atomically with the update (section 10, item 4 and D-FK1). `401` without valid authentication; `422 validation_failed` for a malformed `device_id`.
- `GET /api/v1/devices` → `200 { "devices": [ … ] }`. Active devices of the caller only. Fields: `id`, `platform`, `app_version`, `os_version`, `model`, `last_seen_at`. `401` without valid authentication.
- `PUT /api/v1/devices/:id` → update-only, metadata fields only: `{ "app_version", "os_version", "model" }` → `200 { "device": { … } }`. It never accepts `push_token`, `capabilities`, `platform` or `user_id`. `last_seen_at` is server-managed. Foreign, missing or revoked ids → `404 not_found`. `422 validation_failed` for invalid fields. `401` without valid authentication. Device creation stays in the login claim flow.
- `DELETE /api/v1/devices/:id` → `204 No Content`. Revokes the device (not a physical delete), revokes its session tokens, and clears the reminder designation (`users.reminder_ownership_id`, the only stored designation since M7b) if it refers to the device's ownership, all in one transaction. Foreign, missing or revoked ids → `404 not_found`. `401` without valid authentication.
- Device responses never expose `user_id`, `push_token` or internal authentication data.

### 5.6 Documentation changes required
`API_SPEC.md` §2 is updated to these routes, the new register response and register body, and §3 gains the `/me` wrapper. See section 13.

## 6. Password hashing (Argon2id)

- Library: `argon2_elixir`. Algorithm: **Argon2id**.
- **Production parameters:** set explicitly, not left to library defaults. Start from the OWASP minimum for Argon2id: memory 19 MiB (19456 KiB), iterations (t) 2, parallelism (p) 1. Benchmark on the target development machine and on the production target. Choose the final values by benchmark: aim for roughly 250–500 ms per hash on the production target, and never go below the OWASP minimum. Record the chosen values and the benchmark method in `docs/module-1-record.md`. Confirmed in B1 from the library source: `m_cost` is an exponent, the NIF computes `1U << m_cost` KiB (`c_src/argon2_nif.c`), so `m_cost` 15 = 32768 KiB = 32 MiB. Production values are set in `server/config/config.exs` (shared with dev, so dev matches production). Test overrides are in `server/config/test.exs`. The selected values (32 MiB, t 2, p 1) are provisional: not benchmarked and not presented as final OWASP recommendations. Benchmarking is still required before they are called final. See `docs/module-1-record.md`.
- **Test parameters:** reduced cost (minimum memory and iterations the library allows) in `config/test.exs` only. Production parameters must not be used in automated tests, and reduced parameters must not reach production (`config/prod.exs` and `config/runtime.exs` set no Argon2 values; production values come from `config/config.exs`).
- **Password rules:** minimum **12 characters** (counted as Unicode grapheme clusters). Maximum **1024 bytes** of UTF-8 input, to bound hashing cost (denial-of-service protection). No composition rules. **No 72-byte limit**, which is a bcrypt limit that does not apply to Argon2id.
- Passwords are never logged, returned, or stored in plaintext. The virtual password field is `redact: true`. `password` is in `filter_parameters`.

**Compatibility prerequisite (must pass before any hashing code is written):**
- `argon2_elixir` compiles a native library through `elixir_make`. On Windows this requires a C toolchain (for example Visual Studio Build Tools or MinGW). Probe result (2026-11-27): the Windows build **passed** using Visual Studio 2026 Build Tools (MSVC x64) and the Windows SDK. `cl` and `nmake` are not on the default PATH, so the developer environment must be initialised first (below).
- The check must be run on the current environment: Elixir 1.20.5 on Erlang/OTP 29, Windows 11. Build procedure (verified 2026-11-27 and used in B1): run `mix deps.get`, then plain `mix deps.compile`. Do **not** use the single-dependency form `mix deps.compile argon2_elixir`, which reported "build is outdated" in the probe. On Windows, call `vcvars64.bat` (Visual Studio Build Tools, x64) in the same command prompt as each Mix command. Otherwise `nmake` is not found.
- If the native build fails on Windows, the fallback is WSL2 or a container (ARCHITECTURE U2). Choosing `pbkdf2_elixir` instead is a change of decision and requires owner approval.
- Also verify the same native build in the Linux CI runner.
- Status (2026-11-27 probe, disposable project, Docker image `elixir:1.20.5-otp-29`, Debian 13, gcc 14.2):
  - Latest release on Hex is **`argon2_elixir` 5.0.0** (published 2026-11-23), not the 4.x series. Approved declaration (2026-11-28): `{:argon2_elixir, "~> 5.0"}`. The committed `mix.lock` pins 5.0.0.
  - Dependency retrieval: passed. Native compile in `dev`: passed (cc built `argon2_nif.so`). Native compile in `prod`: passed after the normal dependency build order.
  - Hash and verify round trip: passed (right password true, wrong password false).
  - Library default hash parameters in 5.0.0: m=65536 KiB (64 MiB), t=3, p=4. Production values must still be set explicitly.
  - **Historical (superseded):** this first container probe did not test the Windows host. The Windows native build was verified later on 2026-11-28 (see the Windows build status above). The host's Hex access also failed with an unknown-CA TLS error, so all Hex access in the probe went through the container.
  - Results are kept in the scratchpad file `argon2_probe_results.md`. The disposable project has been deleted.
  - Build status: **Linux and Windows native builds verified** (2026-11-27 probes). B1 (2026-11-28) added the dependency and configuration. A Linux container run passed on 2026-11-28 (see `docs/module-1-record.md`). The GitHub Actions CI run is still outstanding.

## 7. Token and session architecture

- **Generation:** 32 bytes from a cryptographically secure source (`:crypto.strong_rand_bytes/1`). Sent to the client as URL-safe Base64 without padding.
- **Storage:** only `SHA-256(raw_token)` is stored, in `user_tokens.token_hash`. The raw token exists only in the response and in client memory during use. It is never logged.
- **Verification:** decode strictly; reject anything that is not exactly 32 bytes; hash; indexed lookup. A high-entropy secret looked up by hash needs no constant-time comparison.
- **Expiry:** 60-day sliding. `expires_at` is set at issue to `now + 60 days`.
- **Controlled renewal:** on use, `last_used_at` and `expires_at` are rewritten **at most once per 24 hours** per token. This avoids a database write on every request. The trade-off is that the effective expiry can be up to 24 hours shorter than a strict sliding window. Document this in the record.
- **Revocation:**
  - Logout sets `revoked_at` on the caller's token.
  - A successful password reset sets `revoked_at` on all of the user's `session` tokens, in the same transaction as the password change.
  - Revoking a device revokes its tokens.
  - A new login on a device revokes that device's older `session` tokens, so each device holds one live session. (Carried forward from the plan; approved as part of the device-association model.)
- **Columns:** `inserted_at`, `last_used_at`, `expires_at`, `revoked_at`, plus `device_id`, `user_id`, `context`, `token_hash`, `sent_to` (reset tokens only).

### 7.1 Logical device association (clarification)
The device record and the `device_id` on each token are **logical session management**. They let the server list, scope and revoke sessions by device, and they make `X-Device-Id` a consistency check.

They are **not cryptographic device binding**. There are no device keys, no hardware attestation, and no proof that the request comes from the same physical device. A stolen token plus the matching `X-Device-Id` value is accepted. Stronger device binding would be a separate, approved decision.

## 8. Password reset (slice B)

- Forgot (approved 2026-11-29, Oban per D-P2): `POST /api/v1/auth/password/forgot` applies the forgot rate limits, then looks up the account, then **always enqueues the same Oban job type** and returns `202 { "status": "accepted" }`. Known and unknown accounts get identical responses and enqueue the same job type.
  - Job arguments contain only `user_id`, or `nil` for an unknown account. Never put an email address, raw token, token hash or reset link in job arguments, because Oban persists them.
  - A `nil` job performs no action.
  - The worker generates a 32-byte random token, stores only its SHA-256 hash with `sent_to` (from the stored user email), sets a one-hour expiry, and revokes any earlier unused `reset_password` tokens for that user (D-R3). The raw token exists only in memory while the email is composed and sent.
  - Oban retries may create a new token and invalidate the token from an earlier attempt. A user may receive several emails; only the most recent valid token works. Exactly-once delivery is not claimed. Retry counts and schedules are S1 decisions.
  - Oban logs and telemetry must not expose job args, tokens, addresses or reset links. S1 verified that no default telemetry logger is attached and that the Oban and Ecto logging paths behave as recorded in `module-1-record.md` (M1-F S1). S1 does not enforce the payload rule: S3 must enforce it in code and tests.
  - Retention (approved 2026-11-29): `Oban.Pruner` deletes `completed` jobs by `scheduled_at`, `cancelled` by `cancelled_at` and `discarded` by `discarded_at`, once older than 7 days. Other states are never deleted by age. Retention is not measured from completion time.
  - Production: the forgot route returns `503 service_unavailable` while no production provider is configured (D-P3). The worker refuses to send through the Local adapter in production. A `202` is never returned when delivery is unavailable.
- Delivery: Oban job (D-P2) using Swoosh. Tests use the Swoosh test adapter. Development uses the local mailbox. **Production email provider deferred (D-P3):** no provider, credentials or production adapter is selected. Production reset delivery is unavailable until a provider is approved and configured. The production forgot route returns `503` until then. Development and test adapters must not be used in production.
- Reset: `POST /api/v1/auth/password/reset` with `{token, password}`. Validation order: password policy first, then token validity (C3). The reset in one transaction:
  1. Consumes the token by a conditional update that requires `context = 'reset_password'`, `revoked_at IS NULL` and `expires_at > now`, and checks the affected row count (or uses a row lock). Two concurrent resets with the same token must not both succeed.
  2. Updates the password using the existing Argon2id hashing and password policy.
  3. Revokes every active `session` token of the user.
  Success: `204 No Content`. Failure: `422 validation_failed` with `details: {"token": ["is invalid or has expired"]}`.
- The raw reset token is **never logged**, and no reset token appears in application logs or telemetry.
- Mobile delivery of the token: the default approach is manual entry of the token from the email, in the reset screen. Deep links are deferred until Expo Router is in place (see section 14, item 4).

### 8.1 Reset-email delivery as implemented (M1-F S3, 2026-11-29)

- The worker `PingitServer.Accounts.PasswordResetWorker` generates the token and sends one plain-text email to the address stored for the user. Job arguments are `user_id` or `nil` only.
- Serialization per user: Oban uniqueness (incomplete states, no period limit) plus a session advisory lock held from token creation through send. Lock contention snoozes for 20 seconds without creating a token.
- Every failed attempt revokes the token it created. The final attempt revokes before returning.
- The provider send is bounded at 30 seconds by the worker itself (Swoosh enforces no timeout). A timeout is a retryable failure, and its token is revoked. The two-minute worker timeout is separate.
- Only a failed adapter-configuration check is a permanent adapter error. Other `ArgumentError`s are retryable.
- Production remains fail-closed while no provider is configured (`PingitServer.Mailer.configured?/0`). The application boots without a provider and fails to boot only when a provider is selected but misconfigured.
- Residual risks, accepted by the owner: at-least-once delivery; a lost database session during an in-flight send can let a newer token be issued while an older email is still being sent; a crash on the final attempt can leave one unused token valid until its one-hour expiry.
- The email contains no reset URL. Manual token entry is unchanged.

## 9. Mobile architecture

### 9.1 Dependencies (each requires owner approval at install time)
- `expo-secure-store`: credential storage (D-M1).
- `expo-crypto`: `randomUUID()` for the device identifier (D-M2). Confirm that the installed SDK 58 version exposes `randomUUID`. If not, the fallback is the approved alternative, not a hand-rolled generator.
- Expo Router (D-M4) and its required peer packages. Their exact list is determined by `npx expo install expo-router` at install time and is not assumed here.
- React Native Testing Library is already a dependency (`@testing-library/react-native`), and is now formally adopted.
- No state-management library. No new navigation library other than Expo Router.

### 9.2 Storage keys (SecureStore only)
- `pingit.session_token`: the session token. Nothing else.
- `pingit.device_id`: UUIDv4, created once on first launch, reused for login and every later call. Not rotated on logout.
- Never persisted: passwords, tokens in AsyncStorage, URLs, logs or snapshots, the user object (re-fetched from `/me`).

### 9.3 Request core
- One module (`request()`) reads the base URL through `readApiConfig`, builds `{origin}/api/v1{path}`, sends `X-Device-Id`, sends `Authorization: Bearer` for authenticated calls, applies the existing timeout (covering body read), parses the error envelope, and maps failures to typed errors.
- Error kinds: `network`, `timeout`, `unauthorized` (401 on an authenticated call), `validation` (422 with `details`), `rate_limited` (429 with `retryAfterSeconds`), `http`, `invalid_response`, `config`.
- A 401 from `login` or `register` is a credential failure, not a session expiry, and does not trigger the session-expired path.
- The request core never logs URLs with secrets, headers, bodies or tokens.

### 9.4 Expo Router migration (documented, not executed)
The current scaffold uses `package.json` `main: index.ts`, `index.ts` calling `registerRootComponent(App)`, and `App.tsx` rendering `HomeScreen`. `app.json` has no `scheme`. Migration steps, to be performed as the first mobile implementation task:
1. Install `expo-router` and its peers with `npx expo install`.
2. Set `package.json` `main` to `expo-router/entry`. Remove `index.ts` and the `App.tsx` root component once routes replace it.
3. Add `"scheme": "pingit"` to `app.json` (needed for deep links later) and the expo-router plugin.
4. Route files under `src/app/`, as `mobile/AGENTS.md` requires: `_layout.tsx` (root, mounts `AuthProvider`), `index.tsx` (redirects by auth status), `(auth)/login.tsx`, `(auth)/register.tsx`, `(app)/account.tsx`, and in slice B `(auth)/reset.tsx`. `HomeScreen` remains as the Module 0 diagnostic, mounted at a development-only route.
5. Confirm the Jest setup works with `jest-expo` and the route files. Adjust `jest.config.js` only if required.
6. Update `CLAUDE.md` section 2 and `mobile/README.md` to the new structure.
Status: **not started.** Conflict C17 is resolved by this decision.

### 9.5 Auth provider and states
- `AuthProvider` (React Context) and `useAuth()`. States: `loading`, `signed-out`, `signed-in` with `user`. A small status for "server unreachable while holding a token" is needed so that connectivity does not sign the user out.
- **Startup:** read the token; if none, `signed-out`. If present, call `GET /api/v1/me`:
  - `200`: `signed-in`.
  - `401`: clear the token, `signed-out`, with a "Session expired" message where applicable.
  - Network, timeout or 5xx: keep the token; show a retry state. Do not sign out.
- **Mid-session 401:** clear SecureStore, go to `signed-out`.
- **Logout:** call `DELETE /api/v1/auth/session`, then always delete the local token and go to `signed-out`, whether the request succeeded or not. Keep the device id.
- Idempotent handling when several in-flight requests return `401` at once.

### 9.6 Screens
- Login: email, password, submit, generic error ("Email or password is incorrect."), 429 message with retry seconds, network message.
- Register: email, display name, password. Timezone and locale from the device. Success is the neutral `202` message above, then navigation to login.
- Account (signed in): display name or email and a **Log out** button.
- Client-side validation only for usability: email format, password of at least 12 characters, display name not empty. The server is authoritative.
- Internationalization: the English catalogue must be in place **before** these screens (section 11, item I1). The i18n library must be named first (section 14, item 6).

## 10. Database changes (approved)

> **Historical plan.** The items below describe the original Module 1 schema plan. They are superseded where they name `devices.user_id` or `users.reminder_device_id`: M6 removed the composite keys, and M7b (`20261206100006`, implemented, not applied) removed both columns. The current model is in `DATABASE_SCHEMA.md`, "Device identity and account ownership".

Migrations are listed here and written in M1-B2 (legacy: task B2). No migration is written by this document.

1. Enable the `citext` extension (reversible via `DROP EXTENSION` in `down`).
2. `users` — as `DATABASE_SCHEMA.md` §2, with `id uuid` (UUIDv4), `email citext not null` with a unique index, `hashed_password text not null` (Argon2id encoded hash), `confirmed_at timestamptz null` (unused in slice A), `display_name`, `timezone`, `locale default 'en'`, `settings jsonb not null default '{}'`, `reminder_device_id uuid null`, `inserted_at`, `updated_at` (`utc_datetime_usec`).
3. `devices` — as `DATABASE_SCHEMA.md` §2: `id uuid` **client-supplied** (no database generation), `user_id` FK `delete_all`, `platform` check `('ios','android')`, `app_version`, `os_version`, `model`, `push_token` unique null, `capabilities jsonb default '{}'`, `last_seen_at`, `last_planner_run_at`, `planned_region_count integer default 0`, `revoked_at`, timestamps. Index on `user_id`.
4. Add FK `users.reminder_device_id → devices(id)` `on_delete: nilify_all`, after both tables exist.
5. `user_tokens` — `id uuid` (UUIDv4), `user_id` FK `delete_all`, `device_id` FK null `delete_all`, `context text` check in (`session`, `reset_password`, `confirm`), `token_hash bytea not null unique` with check `octet_length(token_hash) = 32`, `sent_to text null`, `expires_at timestamptz not null`, `last_used_at timestamptz null`, `revoked_at timestamptz null`, **`inserted_at timestamptz not null`** (added as approved). Indexes: `user_id`, `device_id`, `(user_id, context)`.
6. Duplicate-email race: the unique index on `users.email` is the final guarantee. The second insert must return a constraint error that the registration path converts to the **same generic `202`**, not a `500`.

## 11. Security and privacy requirements
- Argon2id with explicit production parameters; reduced parameters only in test config (section 6).
- Password: 12 characters minimum, 1024 bytes maximum, no composition rules, never logged, never returned.
- Generic login errors. Generic registration responses. Forgot always `202` (except the production `503 service_unavailable` while no provider is configured, D-P3, which does not depend on the account). No account enumeration by status, body or obvious timing difference.
- Email uniqueness: case-insensitive via `citext`, race-safe via unique index.
- Tokens: 32 random bytes, hashed at rest, never in URLs, logs, telemetry, error messages or console output. Reset tokens too.
- Authorization: contexts receive the authenticated scope, never `user_id` from params. Foreign resources return `404`.
- Rate limits: login per IP and per normalized email; register per IP; forgot per IP (5 per hour) and per normalized email (3 per hour), applied before account lookup; reset per IP only (20 per 15 minutes), because the reset request contains no email address. Thresholds approved 2026-11-29 (section 16.1). Targeted exhaustion of an email bucket by a third party is an accepted trade-off. Email keys are hashed in the limiter.
- Redaction: `password`, `token`, `email` and the ARCHITECTURE §11 list in logs, `filter_parameters` and any telemetry.
- Logout and reset revoke on the server; local credentials are removed even when the server call fails.
- Mobile: tokens only in SecureStore; no console logging of auth requests or responses.
- No location data is involved in this module.

## 12. Error and edge-case handling
- Token problems (missing, malformed, unknown, expired, revoked, wrong device, deleted user): `401 unauthorized`, one body.
- Registration race (two requests, one email): one row created; the other returns the generic `202`; no `500`.
- Login device id owned by another user: `422 validation_failed`, generic.
- Rate limit exceeded: `429` with `Retry-After`. A limiter crash resets the table (documented trade-off, ARCHITECTURE §5.2).
- Server unreachable on app start with a stored token: keep the token, show retry; do not sign out.
- Logout while offline: local credential removed; the server session remains valid until revoked or expired. Reported as a known limitation.
- Reset token reused, expired, unknown or otherwise unusable: `422 validation_failed` with `details: {"token": ["is invalid or has expired"]}` (D-R4). It never reveals whether the token existed or whether an account exists. The `401` option is withdrawn so the response does not collide with bearer-authentication semantics.
- Forgot while production delivery is unavailable: `503 service_unavailable`, generic, with no `Retry-After`. Never `202` when delivery is unavailable (D-P3, D-P1 production blocker).
- Device-management routes return `404` for foreign, missing and revoked devices. The login claim flow keeps its documented `422` for a device owned by another user (C4).

## 13. Documentation updates applied with this decision

| Document | Change |
|---|---|
| `docs/API_SPEC.md` §2 | Routes under `/api/v1`; register returns generic `202`; register body drops `device`; login keeps `device`; logout is `DELETE /api/v1/auth/session` (204). |
| `docs/API_SPEC.md` §3 | `GET /api/v1/me` returns `{ "user": … }`. |
| `docs/DATABASE_SCHEMA.md` | UUIDv4 instead of "UUIDv7 preferred"; `user_tokens.inserted_at`; Argon2id hash note; token handling rules; reset-token single-use via `revoked_at`. |
| `docs/ARCHITECTURE.md` | Decision register: D13 revised; D21 hand-written contexts; D22 Argon2id; D23 Expo Router; D24 RNTL; D25 generic registration; D26 logical device association. Stack: expo-crypto, expo-router, RNTL, argon2_elixir. §11 auth line revised. |
| `docs/DEVELOPMENT_ROADMAP.md` | Phase 1 carry-over schedule added (section 16). |
| `docs/development-plan.md` | C5 and C17 resolved. Module 1 status and carry-over mapping updated. |
| `CLAUDE.md` | React Native Testing Library adopted; Expo Router planned (section 9.4). |

## 14. Open items that do not block the start of M1-B (legacy: task B)
1. **Argon2id native build check (section 6):** passed on Windows and Linux (2026-11-27 probes). Used by M1-B1.
2. **`/me` wrapper** (`{ "user": … }`) is approved, but `API_SPEC.md` previously had no explicit shape. The amendment is recorded in section 13.
3. **Reset-token delivery on mobile:** manual token entry is the default. Deep links depend on Expo Router and are a later decision.
4. **Deep links:** deferred until Expo Router is in place. Not required for slice B.
5. **Device-binding strength:** logical only (D-T2). Stronger binding would need a separate decision.
6. **i18n library: resolved 2026-11-27.** i18next, react-i18next, expo-localization and intl-pluralrules (ARCHITECTURE D27). English first; per-locale resource files; logical start/end styles for future RTL.
7. **New dependency approvals at install time:** `expo-secure-store`, `expo-crypto`, `expo-router` and peers, `argon2_elixir`, plus the Phase 1 carry-over tools in section 16. Backend: `oban` (approved 2026-11-29 for M1-F S1; not installed yet). Production email provider: deferred (D-P3).

## 15. Testing plan

**Backend (ExUnit):**
- ConnCase for every endpoint: happy path; validation; duplicate registration returns the same `202` body and status as a new one; login identical for unknown email and wrong password; expired, revoked, wrong-device and malformed tokens return `401`; logout then reuse returns `401`; error envelope shape for `401`, `404`, `422`, `429`.
- Timing test for login (unknown vs wrong password) that checks both paths run the hash, not that they are exactly equal.
- DataCase: unique email (case-insensitive); `token_hash` unique and 32 bytes; context check; device platform check; FK cascades; `reminder_device_id` nilify.
- Hashing: round trip; 12-character minimum; 1024-byte maximum; a password longer than 72 bytes works; test parameters are used in test env only (assert the configured values).
- BOLA and IDOR: user A cannot read, change or designate user B's device (`404`); A cannot claim B's device id on register or login (`422`); A's token with B's `X-Device-Id` returns `401`; B's data is unchanged afterwards.
- Session renewal: renewal writes at most once per 24 hours; expiry at 60 days from the last renewal; expired tokens rejected.
- Rate limiter: unit tests with an injected clock (refill, retry-after, sweep, IP vs email isolation); crash-and-restart test; ConnCase for `429` and `Retry-After`.
- Log redaction: captured logs from register, login, logout, forgot and reset contain no password, token, reset token or email.
- Password reset (slice B): token single-use; expired token rejected; reset revokes all sessions in one transaction; Swoosh test adapter assertions; no token in logs.
- Concurrency, tagged `:concurrency`, outside the Ecto sandbox: two simultaneous registrations with the same email give one row and identical generic `202` responses, with no `500`; concurrent logins on one device leave one live session; a reset racing a login leaves no valid old session.

**Mobile (Jest and React Native Testing Library):**
- Request core: `/api/v1` URL; `Authorization` and `X-Device-Id` present on authenticated calls and absent on login and register; envelope parsing; 401 on an authenticated call triggers the session-expired path, 401 on login does not; 422 details; 429 `Retry-After`; network error, timeout, non-JSON error body; existing `getHealth` tests unchanged.
- No token or password in any error message or in `console.*` (spy).
- SecureStore wrapper with an in-memory mock.
- Auth provider: no token → signed out; token + `/me` 200 → signed in; token + 401 → cleared, signed out; token + network error → token kept, retry state; `signIn` stores the token; `signOut` clears even when the DELETE fails; mid-session 401 signs out; unmount safety.
- Screens: validation messages; submitting and double-press guard; generic login error; 429 text; register success message is the neutral one; account screen logout.
- Routing: each auth state renders the correct route (after Expo Router migration).

**Physical iPhone (required; simulator results do not count):**
- Login, force-quit and relaunch: session restored.
- Logout, then relaunch: signed out.
- Revoke on the server (logout on another device, or a password reset), then an authenticated screen: returns to sign-in.
- Server unreachable with a stored token: retry state, token kept, no sign-out.
- Record device model, iOS version, Expo SDK version, and whether the keychain value survives reinstall.
- LAN HTTP to the development server works in the chosen build (App Transport Security question in `mobile/README.md`).

**Not claimed:** no test in this plan has been run.

## 16. Phase 1 carry-over: approved schedule

Every item stays tracked. Status for each is **Not verified** until a recorded run proves it. Assignments to Modules 4, 7, 2/7 and 5/8 are preserved from the roadmap and development plan. Carry-over labels: CO1 SQLite, CO2 Fake AI adapters and BreakerSupervisor, CO3 fake location adapters, CO4 TaskSupervisor, CO5 Presence. Module 1 tasks use the `M1-` prefix.

| Carry-over item | Scheduled at | Prerequisite | New dependency? | Status |
|---|---|---|---|---|
| **I1 — i18n setup** (i18next, react-i18next, expo-localization, intl-pluralrules; English resources; RTL-ready styles) | Before the mobile login and register screens (section 9.6, step E). Phase 1 exit requirement E5. | Decision recorded (ARCHITECTURE D27) | Yes (four packages, approved at install time) | Decision recorded; not installed |
| **OAS1 — OpenAPI Spex integration** (Swagger UI at `/api/docs` in dev) | M1-C5 (legacy: task C, alongside slice A endpoints) | None | Yes (`open_api_spex`) | Implemented (`aaed2b2`) |
| **OAS2 — TypeScript types generated from the OpenAPI document** into `shared/types/` | M1-C5 (legacy: task C), once OAS1 exports the document; the mobile client moves from hand-written types to generated types when available | OAS1 | Yes (generator tool, to be approved) | Not implemented: no generated types exist (`shared/` holds only `openapi/`) |
| **OAS3 — drift check** in CI (fails if the exported spec or generated types are stale) | M1-C5 (legacy: task C) | OAS1, OAS2 | No | Partly: spec drift test in `api_spec_test.exs` (`aaed2b2`); CI wiring and the generated-types check are not implemented |
| **SQ1 / CO1 — SQLite database and migration foundation** (expo-sqlite, migration runner, empty schema) | Before Module 2 local persistence; a prerequisite of Module 2 | Expo dev build | Yes (already listed as `expo-sqlite` in ARCHITECTURE §2; to confirm) | Not started |
| **CI-1 — Credo** | M1-C0 (legacy: task B, first CI extension after M1-B1) | Backend compile | Yes (`credo`, dev only) | Committed in `93c9a64` with its CI step (per its commit message); GitHub Actions has not run it |
| **CI-2 — Dialyzer** | M1-C6 (legacy: task C; PLT cache required; slow) | CI-1 | Yes (`dialyxir`, dev only) | Implemented and verified locally (`8027d93`); CI result not recorded |
| **CI-3 — ExUnit `:concurrency` job** (separate database, run outside the sandbox) | M1-C6 (legacy: task C), as soon as the first concurrency test exists | Concurrency tests (written in M1-C1, per commit `93c9a64`) | No | Implemented (`8027d93`); CI result not recorded |
| **LD1 — LiveDashboard verification** (mounted only in development, not in production; access restricted) | M1-C6 (legacy: task C), before slice A sign-off | Existing dependency (`phoenix_live_dashboard`) | No | Verified locally (`8027d93`) |
| CO2: Fake AI adapters | Module 4 | Module 4 | — | Not started (scheduled) |
| CO3: Fake location adapters | Module 7 | Module 7 | — | Not started (scheduled) |
| CO2: BreakerSupervisor | Module 4 | Module 4 | — | Not started (scheduled) |
| CO4: TaskSupervisor | Module 2 or 7, per existing allocation (places fan-out is Module 7) | As allocated | — | Not started (scheduled) |
| CO5: Presence | Module 5 or 8, per existing allocation | As allocated | — | Not started (scheduled) |
| RateLimiter (supervision tree) | M1-C4 (legacy: Module 1, task C) | — | No | Implemented (`43f6776`) |

**Roadmap conflict recorded, not silently changed:** the roadmap's Phase 1 bullets list TaskSupervisor, Presence, BreakerSupervisor, Fake adapters and SQLite as Phase 1 items. The approved schedule places them in later modules. Phase 1 exit (`docker compose up` plus `mix test` green on a fresh clone, and the mobile app logs in) does not depend on them. The owner should confirm this reading, after which the roadmap Phase 1 bullets are amended to match.

### 16.1 M1-C4 rate limiting: approved development defaults

These are the approved **development defaults**. They are configurable policy values, not immutable requirements, and no other threshold or policy is defined by this plan.

| Endpoint | Key | Default |
|---|---|---|
| Login | Client IP | 20 per 15 minutes |
| Login | Normalized email | 10 per 15 minutes |
| Registration | Client IP | 5 per 1 hour |

- Client IP is taken from `conn.remote_ip` only. `X-Forwarded-For` and any other forwarded header are not trusted at this stage.
- Email throttling is temporary. There is no permanent account lockout.
- Email keys are hashed before they are stored in limiter state.
- A rate-limited response is HTTP 429 with a `Retry-After` header and error code `rate_limited`.
- **Forgot and reset limits (M1-F, approved 2026-11-29):** forgot 5 per hour per client IP; forgot 3 per hour per normalized email (keyed by HMAC, applied before account lookup); reset 20 per 15 minutes per client IP only. These are approved policy values, applied with the same `429 rate_limited` and `Retry-After` contract. Limiter unavailability keeps the fail-closed `503 service_unavailable`.
- Forgot and reset limits are not a reset-token brute-force control on their own. Reset tokens carry 256 bits of entropy, so the per-IP limit is an abuse control.
- Module 4 reuses the M1-C4 limiter for AI limits.
- Until M1-C4 is implemented and verified, the M1-C2 endpoints must not be treated as safe for public exposure.

## 17. Implementation sequence (approved)

The lettered steps below are the original (legacy) sequence. Canonical mapping: A = contract; B = M1-B1, M1-B2 (CI-1 Credo moved to M1-C0); C = M1-C1 (contexts, tokens, sessions), M1-C2 (HTTP endpoints), M1-C4 (rate limiting), M1-C5 (OpenAPI, types, drift), M1-C6 (CI-2, CI-3, LD1); D, E = M1-D, M1-E; F = M1-F; G = Module 1 completion review. There is no M1-C3.

**Approved task order:** M1-C2 (committed and pushed) -> M1-C4 -> M1-C5 -> M1-C6 -> M1-F -> M1-D/E -> Module 1 completion review -> Module 2. M1-C4 precedes M1-C5. M1-C5 is not blocked by M1-C4 in code; the approved sequence places it after. **M1-F must be complete before Module 2 begins.** Open for owner confirmation: the legacy step F lists a mobile reset screen, which depends on the mobile work in M1-D/E. This plan keeps that item under M1-F and does not resolve its ordering.

**A. Finalise the authentication contract and decisions.** *(Recorded in this document and `API_SPEC.md`.)*

**B. Backend foundation (M1-B1, M1-B2; CI-1 Credo is now M1-C0).** Native build check for `argon2_elixir` on Windows and Linux (blocking). Dependencies: `argon2_elixir`; Credo (CI-1). Configuration: Argon2id production and test parameters, `filter_parameters`, redaction. Migrations and schemas: `users`, `devices`, `user_tokens` (section 10), with DataCase tests.

**C. Backend Accounts and Devices contexts, API endpoints and rate limiter (M1-C1, M1-C2, M1-C4, M1-C5, M1-C6, as mapped above).** Contexts (hand-written, D-B1). Authentication plug and `/api/v1` routes (section 5). Error envelope change in `ErrorJSON`. `RateLimiter` GenServer in the supervision tree, with its plug. OAS1 (OpenAPI document for slice A endpoints), OAS2 and OAS3 (generated types and drift check). CI-2 (Dialyzer). CI-3 (concurrency job) once its tests exist. LD1 verification. Slice A tests.

**D (M1-D). Mobile SecureStore, API client and authentication state.** Install `expo-secure-store` and `expo-crypto` (approval). Expo Router migration (section 9.4). Request core. Token and device-id stores. Auth provider and session restore. Jest and RNTL tests.

**E (M1-E). Mobile registration and login screens.** I1 (i18n) must be complete first. Register screen with the neutral success message, login screen, account screen with logout. Device run of login, restart and logout.

**F (M1-F). Password reset and account management (slice B).** Approved S0 reconciliation (2026-11-29). Revised sequence:
- **S0:** documentation reconciliation (this step; no code).
- **S1:** Oban foundation: dependency, configuration, `Oban.Migration`, supervision, `testing: :manual`, privacy tests for logs and telemetry. Production worker refuses to send through the Local adapter. Pruning is decided (approved 2026-11-29): `Oban.Pruner`, 7 days, `completed` by `scheduled_at`, `cancelled` by `cancelled_at`, `discarded` by `discarded_at`; other states are never deleted by age. Retry counts remain an S3 decision.
- **S2:** reset context: token generation and hashing, conditional single-use consumption, password update and session revocation in one transaction, earlier-token invalidation. Concurrency tests outside the sandbox.
- **S3:** reset email worker and composition with development and test adapters. Raw token in memory only. Retry and log-redaction tests.
- **S4:** forgot and reset routes, rate-limit kinds, error contracts, OpenAPI schemas and regeneration. Production forgot returns `503` until D-P3 is resolved.
- **S5:** `PATCH /api/v1/me` with a restricted profile changeset and regression tests.
- **S6:** composite-FK migration after existing-data validation and separate authorization. PostgreSQL cross-user rejection tests.
- **S7:** reminder-device and device-management endpoints with atomic ownership checks, device listing, update-only device semantics, transactional revocation with reminder clearing, and BOLA tests.

Mobile: reset screen with manual token entry, in M1-D/E.

**G (Module 1 completion review). Integrated testing, security review and physical-device verification.** Full backend suite (including concurrency), full mobile suite, `code-reviewer` pass over the authentication checklist, device matrix (section 15), and the module record with real results.

**Parallel work:** backend task B and mobile task D's dependency installation and request core can run in parallel once the contract in section 5 is agreed. Mobile screens (M1-E) wait for the API (M1-C2) and I1. Backend work does not wait for mobile.

Each step records real results. No step is marked complete without them.

## 18. Acceptance criteria
- Register returns the same `202` and body for new and duplicate emails; no account existence is revealed.
- Login returns the same `401` for unknown email and wrong password.
- Logout ends the presented session. A retry returns `204` (idempotent). A superseded token returns `401` and does not end the newer session.
- Reset revokes all sessions, is single-use, and expires after one hour.
- Another user's devices cannot be read, changed or designated (`404`).
- Login, register, forgot and reset are rate limited with `Retry-After`.
- Email uniqueness is case-insensitive and race-safe.
- No password, token, reset token or email appears in logs or mobile console output.
- The token is stored only in SecureStore; a session survives an app restart on a physical device.
- Network failure with a stored token does not sign the user out.
- The full backend suite and the full mobile suite pass, with recorded results.
- Physical-device checks are recorded with device details.

## 19. Files expected to change
- **Docs (this task):** `docs/module-1-authentication.md`, `docs/API_SPEC.md`, `docs/DATABASE_SCHEMA.md`, `docs/ARCHITECTURE.md`, `docs/DEVELOPMENT_ROADMAP.md`, `docs/development-plan.md`, `CLAUDE.md`.
- **Backend (legacy tasks B–D; canonical M1-B1 to M1-C6; M1-C0 to M1-C2 already committed):** `server/mix.exs`, `server/config/test.exs`, `server/config/runtime.exs`, `server/config/config.exs`, `server/lib/pingit_server/accounts*`, `server/lib/pingit_server/devices*`, `server/lib/pingit_server/infra/rate_limiter.ex`, `server/lib/pingit_server_web/plugs/*`, `server/lib/pingit_server_web/controllers/*`, `server/lib/pingit_server_web/router.ex`, `server/lib/pingit_server_web/controllers/error_json.ex`, `server/lib/pingit_server/application.ex`, migrations under `server/priv/repo/migrations/`, tests under `server/test/`.
- **Mobile (legacy tasks D–F; canonical M1-D, M1-E and the mobile part of M1-F, later):** `mobile/package.json`, `mobile/app.json`, `mobile/index.ts` (removed), `mobile/App.tsx` (removed), `mobile/src/app/*`, `mobile/src/services/*`, `mobile/src/auth/*`, `mobile/src/screens/*`, `mobile/__tests__/*`, `mobile/README.md`.

## 20. Dependencies and blockers
- **Resolved (2026-11-28):** the Argon2id native build check (section 6) passed on Windows and Linux. The Linux CI run is still outstanding.
- **Blocking for mobile screens:** I1 (i18n library named and catalogue in place).
- **Blocking for mobile API calls:** the contract in section 5 (documented in `API_SPEC.md`).
- **M1-F S1 dependency:** `oban` is approved (2026-11-29) and not installed. Its migration (`Oban.Migration`) is created in S1.
- **Production blocker (D-P3):** no production email provider. Production reset delivery and the production forgot route (`503`) are blocked until a provider is approved and configured. No provider or credentials are selected by this document.
- **M1-F S6 blocker:** the composite-FK migration requires existing-data validation and separate implementation authorization.
- **Device tests** need the backend on the LAN (`PHX_BIND_IP`) and the firewall rule `PingIT Phoenix Dev 4000` (Private profile, local subnet).

## 21. Implementation and review agents
- Backend: `backend-developer` for M1-B, M1-C and M1-F (backend).
- Mobile: `mobile-developer` for M1-D, M1-E and M1-F (mobile).
- Review: `code-reviewer` after each slice, and once over the whole module against section 18.
- Orchestration and documentation: the main session.

## 22. Actual test results
Recorded per step in `docs/module-1-record.md`, which is the source of truth for results. Reconciled 2026-12-05: B1 Windows 22 passed and Linux container 22 passed; B2 Windows 48 passed and Linux container 48 passed on PostgreSQL 18.7 (both as previously recorded). M1-C4: focused rate-limit and reset-concurrency tests, 46 passed (2026-12-05). Committed HEAD `fe91792`: full suite 526 passed, 0 failed, 24 excluded, and concurrency selection 23 passed (2026-12-05, scratch copy of HEAD). GitHub Actions has not run on the Module 1 commits; no CI result is recorded. Results for M1-C0, M1-C1 and M1-C2 are not recorded separately.

## 23. Completion status
**Backend implementation committed; Module 1 not closed.** Decisions approved 2026-11-27. Committed: M1-B1 `4c581cf`, M1-B2 `201dc64`, M1-C0 and M1-C1 `93c9a64`, M1-C2 `c45e6a6`, M1-C4 `43f6776`, M1-C5 `aaed2b2` (OAS2 not implemented), M1-C6 `8027d93`, M1-F S0–S4 `db4fb37`, S5 `7606bfe`, S6 `2246c07`, S7 `fe917929fee2bf41f5cd388a9671a506cf1d6918`. Open: physical iPhone acceptance, mobile M1-D/E acceptance, CI verification after pushing, the fresh-clone check (E1), S7 owner acceptance, and the completion review (G). Redaction requirements (section 11) are a documented carryover.

## 24. Handover notes
- Module 1 plan is approved. The backend slices M1-B1 through M1-F S7 are committed (HEAD `fe91792`). S5, S6 and S7 are local only at the last fetch. Mobile M1-D/E acceptance, physical-device checks and the completion review remain open. Verification is recorded in `docs/module-1-record.md`.
- Module 0A is committed on `feat/module-0-foundation` (7329b4e) and not merged to `main`. Its health endpoint and mobile client are the base for Module 1.
- Expo Router, RNTL, Argon2id and the other dependencies must each be installed with an approved install step, and the installed versions recorded.
- The carry-over items in section 16 must not be marked complete without recorded evidence.
- Confirm the roadmap Phase 1 reading in section 16 before editing the roadmap's Phase 1 bullets.
