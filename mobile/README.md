# PingIT mobile

React Native + Expo (SDK 58) + TypeScript. Module 0A contains only a diagnostic screen that calls the backend health endpoint (`GET /api/health`).

## Install

```
cd mobile
npm install
```

## Configure the backend address

1. Copy `.env.example` to `.env` (git-ignored).
2. Set `EXPO_PUBLIC_API_BASE_URL` to the backend **origin only** (scheme, host, port; no path), for example `http://192.168.1.20:4000`. The client appends `/api/health` itself. See `src/config/env.ts` (the only place the variable is read) and `src/services/api.ts`.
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

Open it with Expo Go (acceptable for this diagnostic screen) or an Expo development build. Later location/notification work requires a development build; Expo Go is not sufficient for it.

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
