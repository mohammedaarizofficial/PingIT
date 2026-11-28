# PingIT – Project Instructions

Applies to every Claude Code session and subagent in this repository.

## 1. Project identity

PingIT is an AI-powered reminder mobile app. Initial target platform: **iOS** (decided 2026-11-27, decision D20 in `docs/ARCHITECTURE.md`). Android may be supported later, so keep the backend OS-independent.

- Mobile: React Native, Expo, TypeScript.
- Backend: Elixir, Phoenix, PostgreSQL, Ecto. Oban for background jobs. Phoenix Channels/PubSub for real-time sync.
- AI: Gemini behind a provider abstraction (`Interpretation.Provider`).
- The backend must stay OS-independent so Android can be added later.
- Not in the stack: Redis, Kafka, microservices.

## 2. Project structure (as inspected)

```
.claude/agents/   Subagent definitions (project-explorer, code-reviewer, mobile-developer, backend-developer)
.claude/settings.json
docs/             Approved product/architecture docs + development plan (see section 10)
infrastructure/   compose.yaml (local PostgreSQL 18 only) and load-env.ps1 (Windows env loader)
server/           Phoenix 1.8 app `pingit_server` (module PingitServer). Skeleton only: default page, Repo, Endpoint, Telemetry, tests scaffolding. No domain code yet.
.env.example      Template for local env (Postgres settings). Real `.env` is git-ignored.
install.bat       Windows Elixir installer helper
CLAUDE.md         This file
mobile/           Expo (React Native, TypeScript) app. Module 1 foundation implemented (routing, design system, i18n, API client); the diagnostic screen calls GET /api/health. Authentication is NOT implemented yet.
.github/          CI workflow (backend and mobile jobs)
```

Docs also mention `shared/` (openapi, generated types, fixtures), `loadtest/`, `spikes/`. These are planned, not yet created. Check that a directory exists before assuming it.

Server notes: `server/AGENTS.md` holds Phoenix/Elixir coding guidelines (use `mix precommit`, use `Req` for HTTP). Phoenix runs natively on Windows; only Postgres runs in Docker (`docker compose --env-file .env -f infrastructure/compose.yaml up -d`).

### Mobile app (`mobile/`) as implemented

Versions: Expo SDK 58 (`expo` ~58.1.0), React Native 0.88.1, React 19.3.0, TypeScript 6.0.3. `mobile/AGENTS.md` applies: use `npx expo install` for Expo-aligned packages and do not upgrade Expo or React Native without approval.

- **Routing (Expo Router).** `package.json` `main` is `expo-router/entry`. The URI scheme is `pingit`. Route files live only in `mobile/src/app/`:
  - `_layout.tsx` (root; imports i18n before first render).
  - `(tabs)/_layout.tsx` with the tabs `index` (Home, serves `/`), `reminders`, `household`, `profile`. Each is a thin route that renders a feature screen.
  - `dev/health.tsx` renders the Module 0 diagnostic only when `__DEV__` is true, and otherwise redirects to `/`. It is not reachable in release UI, but its module is still bundled.
  - There is no `src/app/index.tsx`. A future auth redirect needs its own root route, and the route uniqueness must be checked.
- **Folder structure.**
  - `src/components/ui/`: reusable primitives (`Text`, `Button`, `Card`, `Input`, `Icon`, `LoadingIndicator`) with a barrel `index.ts`.
  - `src/components/PlaceholderScreen.tsx`.
  - `src/features/<name>/`: screen content (`home`, `reminders`, `household`, `profile`, `dev-health`).
  - `src/services/http/`: shared request core. `src/services/api.ts`: public API functions.
  - `src/theme/`, `src/i18n/`, `src/locales/en/common.json`, `src/config/env.ts`, `src/types/api.ts`.
  - Tests live in `mobile/__tests__/`, never in `src/app/`. `mobile/jest.setup.ts` is the Jest setup file.
- **Design system.** All design values live in `src/theme/tokens.ts`. Components import from it, and no hex colours appear outside it. Palette: background `#0B0D10`, surface `#15191F`, primary text `#F5F5F5`, secondary text `#9298A3`, accent `#8FA8FF`. Derived tokens (border, onAccent, danger, shadow) are documented in `mobile/README.md`. No green primary, gradients or neon. Use logical properties (`marginStart`, `paddingEnd`, `start`/`end`), not `marginLeft`/`left`, so RTL can be enabled later. Minimum touch target is 44 px.
- **i18n.** i18next, react-i18next, expo-localization and intl-pluralrules (ARCHITECTURE D27). `src/i18n/index.ts` initialises once at import, with English as the only language and fallback to `en`. `src/i18n/polyfill.ts` loads `intl-pluralrules` only when the native `Intl.PluralRules` is missing or incomplete, and never replaces a complete native implementation. All UI text comes from keys in `src/locales/en/common.json`. Keys are type-checked through `src/i18n/i18next.d.ts`. Do not add hardcoded UI strings.
- **API client.** `request<T>()` in `src/services/http/client.ts` is the only code that calls `fetch`. It reads the base URL from `EXPO_PUBLIC_API_BASE_URL` via `readApiConfig`, applies an 8 s timeout that covers the body read, and rejects a response whose body cannot be read in time. Caller headers cannot override `Authorization`, `X-Device-Id`, `Accept-Language` or `Content-Type` (checked case-insensitively). The optional `auth` option sets `Authorization` and `X-Device-Id`. Authenticated calls go through `useAuth().authRequest` (`src/auth/AuthProvider.tsx`), which reads the token from SecureStore on each call and ends the session on a 401. Login and register 401s must not use `authRequest`. Failures are `ApiError` (`kind`, `status`, `code`, `details`). Messages are fixed strings. `details` must never be logged, shown or put in a message.
- **Security and privacy in mobile code.** Do not log requests, responses, headers, URLs with secrets, bodies or tokens. Tokens go only in SecureStore when authentication is implemented (`docs/module-1-authentication.md` section 9). Do not persist tokens in AsyncStorage, URLs or logs.
- **Verification commands** (run from `mobile/`; these match `.github/workflows/ci.yml`): `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`. Also run `npx expo-doctor` before declaring a task complete. Jest uses the `jest-expo` preset and React Native Testing Library. `test-renderer` is a required peer of `@testing-library/react-native` and must stay declared.
- **Restrictions for future mobile work.** Do not implement authentication, screens or features without approval (Module 1 auth needs its approved plan). Do not add navigation libraries other than Expo Router. Do not run `npm audit fix --force`. Do not create or edit `ios/` or `android/` by hand. Check physical-device behaviour for tab icons, status bar, dark mode and ATS before relying on it.

## 3. Development approach

- One self-contained module at a time (see `docs/development-plan.md`, template in `docs/module-template.md`).
- Read the relevant docs before a task. Inspect existing code before modifying it.
- No unrelated refactoring. Prefer existing dependencies and patterns. Add a dependency only when the task needs it, and report it.
- Keep frontend and backend aligned through the agreed API contract in `docs/API_SPEC.md`. Change the contract in the doc first, then implement both sides.
- Do not independently redesign the architecture. Propose changes instead.

## 4. Agent responsibilities

The main Claude Code session is the orchestrator: it plans, delegates, integrates and reports.

| Agent | Use for |
|---|---|
| `backend-developer` | Substantial work in `server/`: API, Ecto/migrations, auth, Oban, Channels, AI integration, backend tests |
| `mobile-developer` | Substantial work in `mobile/`: screens, API client, notifications, local storage, geofencing, mobile tests |
| `project-explorer` | Read-only: locate files, trace flows, explain existing code |
| `code-reviewer` | Read-only review of finished work: bugs, security, concurrency, missing tests |

Use specialised agents for substantial tasks, not for every small change. Backend and mobile agents must not edit each other's directories.

## 5. Mandatory security and privacy

- Precise GPS stays on the device. Never send precise coordinates to the backend. Never live-track household members.
- Never log coordinates, auth tokens, passwords or other sensitive data (see the redaction list in `docs/ARCHITECTURE.md` section 11).
- Every protected resource has server-side authorization. Prevent BOLA/IDOR: scope queries to the authenticated user or authorized household.
- Validate all AI output on the backend against a fixed schema. AI never executes DB operations and never outputs coordinates.
- Secrets stay out of source control (`.env` is git-ignored). Credentials on device go in secure storage (expo-secure-store).
- Request only the permissions a feature needs.
- Follow the documented geofence and approximate-area strategy (`docs/ARCHITECTURE.md` sections 6-7, `docs/PRODUCT_SPEC.md`). Do not invent a different location-data architecture without proposing it for review.

## 6. Database and concurrency

- Ecto + PostgreSQL. Use constraints, unique indexes and transactions for integrity.
- Task claiming must be safe under simultaneous requests. Never rely only on an application-level check for concurrency-sensitive operations.
- The Ecto SQL sandbox cannot reproduce real races; concurrency tests run outside it (`docs/ARCHITECTURE.md` section 12.1).
- Never run destructive DB commands (`mix ecto.reset`, `ecto.drop`, dropping volumes) without explicit approval.

## 7. Testing

- Backend: ExUnit with `ConnCase` and `DataCase` (already scaffolded in `server/test/support/`).
- Mobile: Jest (`jest-expo` preset) and React Native Testing Library (adopted 2026-11-27, ARCHITECTURE D24). Run `npm test` in `mobile/`. Currently 19 suites and 142 tests; route tests use `expo-router/testing-library`.
- E2E with Maestro: **not in the documented stack. Unadopted proposal.** Use only after it is formally adopted.
- k6 load testing when the relevant modules are ready (k6 is in the documented stack).
- Test authorization, validation, failure paths and concurrency.
- Physical-device testing is REQUIRED for iOS background location and notifications. Simulators do not count.
- Never claim a test passed unless it was actually run.

## 8. Git and worktrees

- `main` is the stable integrated branch. Use feature branches for independent tasks.
- Use separate worktrees only when frontend and backend genuinely need parallel development.
- Do not commit, push, merge or delete branches unless explicitly instructed.
- Never overwrite unrelated user changes. Check `git status` first.

## 9. Completion report

Every implementation task ends with:
1. Summary of changes.
2. Files created/modified.
3. Dependencies added.
4. Tests executed and actual results.
5. Outstanding issues.
6. Required manual/physical-device testing.

## 10. Documentation authority

Approved docs in `docs/` outrank an agent's assumptions: `PRODUCT_SPEC.md`, `ARCHITECTURE.md`, `DATABASE_SCHEMA.md`, `API_SPEC.md`, `DEVELOPMENT_ROADMAP.md`, plus `development-plan.md` (module sequencing) and `module-template.md`. If docs conflict, record the conflict in the document (see "Open conflicts and decisions" in `development-plan.md`); do not silently choose. Update the relevant docs after completing significant features.
