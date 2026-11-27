# PingIT mobile

React Native + Expo (SDK 58) + TypeScript, navigated with Expo Router. Module 1 foundation: four placeholder tabs, a dark design system, i18n and a shared API request core. No authentication yet. The Module 0 diagnostic (`GET /api/health`) lives at the development-only route `/dev/health`.

## Structure

```
src/
  app/                 routes and layouts only (Expo Router)
    _layout.tsx        root Stack, status bar, theme background
    index.tsx          redirects to /(tabs)
    (tabs)/            Home, Reminders, Household, Profile (in this order)
    dev/health.tsx     diagnostic; renders only when __DEV__, otherwise redirects to /
  components/ui/       Text, Button, Card, Input, Icon, LoadingIndicator (+ index.ts)
  components/          PlaceholderScreen (shared "coming soon" body)
  features/<name>/     screen content (home, reminders, household, profile, dev-health)
  services/http/       request core (client.ts) and ApiError (errors.ts)
  services/api.ts      public API functions (getHealth)
  theme/tokens.ts      single source of design values
  i18n/                i18next setup; locales/en/common.json holds the English text
  config/env.ts        reads EXPO_PUBLIC_API_BASE_URL
  types/               API types
__tests__/             Jest tests (never inside src/app)
```

Open the diagnostic in development from the link on the Home tab, or via `/dev/health`.

## Design tokens

`src/theme/tokens.ts` is the only place with design values. Palette: background `#0B0D10`, surface `#15191F`, text `#F5F5F5`, secondary text `#9298A3`, accent `#8FA8FF`. Derived values:

| Token | Value | Reason |
|---|---|---|
| `border` | `#262B33` | Subtle separator on background and surface |
| `onAccent` | `#0B0D10` | Text and spinner on accent-filled buttons (8.54:1) |
| `danger` | `#FF8A80` | Error text and borders (7.73:1 on surface) |
| `shadow` | `#000000` | Shadow colour only |

Contrast (WCAG AA needs 4.5:1): primary text 17.85 on background and 16.18 on surface; secondary text 6.71 and 6.08; accent 8.54 and 7.74. Pressed and disabled states use opacity, not extra colours.

Components use logical style properties (`marginStart`, `paddingEnd`, ...) so RTL can be enabled later. A test enforces this and forbids hex colours outside the tokens.

## i18n

`i18next` + `react-i18next` + `expo-localization`, English only (`src/locales/en/common.json`). All user-visible strings use keys; a test checks that every key used in source exists and that no value is empty. `intl-pluralrules` is imported once in `src/i18n/index.ts` and only installs itself when `Intl.PluralRules` is missing or incomplete.

## API client

`src/services/http/client.ts` exposes `request<T>(path, { method, body, headers, auth })`. `auth` (`{ token, deviceId? }`) sets `Authorization: Bearer` and `X-Device-Id`; nothing here reads a token store. It sends `Accept: application/json`, `Accept-Language` (active UI language) and `Content-Type` only when a body exists, applies an 8 s timeout that also covers the body read, parses the `{ error: { code, message, details } }` envelope into `ApiError` (`kind`, `status`, `code`, `details`) and never logs or echoes requests, headers, tokens or raw bodies.

## Install

```
cd mobile
npm install
```

## Configure the backend address

1. Copy `.env.example` to `.env` (git-ignored).
2. Set `EXPO_PUBLIC_API_BASE_URL` to the backend **origin only** (scheme, host, port; no path), for example `http://192.168.1.20:4000`. The client appends `/api/health` itself. See `src/config/env.ts` (the only place the variable is read) and `src/services/http/client.ts`.
3. There is no default. If the variable is missing or invalid the app shows a configuration error.
4. `EXPO_PUBLIC_*` values are embedded in the JS bundle at start. Restart Metro after changing: `npx expo start -c`.

`localhost` / `127.0.0.1` on a physical iPhone refers to the iPhone itself, not your PC. Use the PC's LAN IP.

### Find the PC's LAN IP (Windows)

Run `ipconfig` and use the **IPv4 Address** of the Wi-Fi adapter (for example `192.168.1.20`).

## Start the backend so the phone can reach it

The server must listen on the LAN, not only on loopback. By default it listens on `127.0.0.1`. For physical-device testing, set `PHX_BIND_IP` for one PowerShell session, then start the server in that same terminal:

```powershell
$env:PHX_BIND_IP = "0.0.0.0"
mix phx.server
```

Restore loopback-only behaviour by stopping the server and running `Remove-Item Env:PHX_BIND_IP`. See `server/README.md`. Phoenix listens on port 4000 by default.

- The iPhone and the PC must be on the same Wi-Fi network (no guest/client-isolation network).
- Windows Defender Firewall may need an inbound rule allowing TCP port 4000. Limit it to the Private profile and local subnet.
- While the server is reachable on the LAN, so are `/dev/dashboard`, `/dev/mailbox` and debug error pages, with no authentication. Use trusted networks only.

## Run the app

```
npx expo start
```

Open it with Expo Go (acceptable for the current screens) or an Expo development build. Later location/notification work requires a development build; Expo Go is not sufficient for it.

## Scripts

| Script | Purpose |
|---|---|
| `npm start` | `expo start` |
| `npm run typecheck` | `tsc --noEmit` (strict) |
| `npm run lint` | `expo lint` (eslint-config-expo) |
| `npm test` | Jest (`jest-expo`) + React Native Testing Library, single run |

## iOS App Transport Security (open question)

The backend URL is plain HTTP on a LAN address. iOS ATS blocks plain HTTP by default. Expo Go is more permissive. A standalone/development build may need `NSAppTransportSecurity` with `NSAllowsLocalNetworking` (or the equivalent `ios.infoPlist` entry in `app.json`). No ATS exception has been added because it has not been verified to be needed. Verify when the first development build runs on a device, and keep any exception limited to local networking and development builds only.

## Verification status

Automated checks (typecheck, lint, Jest) run on Windows. Physical-iPhone testing has **NOT** been performed as part of this module. Connection from a real device to the LAN backend is unverified.
