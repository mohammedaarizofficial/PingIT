# Geofencing feasibility findings (Location Feasibility Gate)

Status: **NOT PASSED. Not yet tested on a physical iPhone.**

No result in this document is a feasibility result. The gate can pass only after the physical-device
test matrix in section 7 has been run and the results recorded here. Nothing has been verified on hardware.

Gate definition: `docs/DEVELOPMENT_ROADMAP.md`, "Location Feasibility Gate". The questions G1–G6 are unchanged.
The decisions below narrow what is tested for this gate. They do not rewrite G1–G6.

## 1. Approved decisions

1. The spike is controlled by `EXPO_PUBLIC_GEOFENCE_SPIKE=true`.
2. The spike may stay in the development Release bundle. The flag must never be enabled in distributed builds.
3. The shared Expo location plugin configuration and the iOS location permission strings are approved (`mobile/app.json`).
4. The temporary spike location is `mobile/spikes/geofence/`.
5. The native `ios/` directory may be generated with Expo prebuild. Generated native files are not edited by hand.
6. English diagnostic event messages are acceptable.

## 2. Gate scope decisions (resolving the conflicts in section 4)

| # | Gate item | Decision |
|---|---|---|
| C1 | G1 region count | **Test 5 simultaneous regions.** This meets the roadmap minimum of 5 (range 5–20). |
| C2 | G1 latency and misses | **Adopt the 5-minute entry threshold and 3/3 successful entries**, across at least 3 distinct regions. **Any missed entry means the gate fails.** |
| C3 | G2 swipe-away | **Observation only.** Recorded, not a pass/fail condition. An explicit user force-quit is a documented iOS limitation. |
| C4 | G2 reboot | **Observation only.** Recorded, not a mandatory pass condition for this gate. |
| C5 | G2 termination | **Recovery after iOS-initiated termination is best effort**, not a mandatory pass condition. |
| C6 | G3 region refresh and 20-region limit | **Deferred** to a later implementation or validation stage. |
| C7 | G4 notification actions (Done / Snooze / I'll get it) | **Deferred.** Outside the current feasibility test. |
| C8 | G5 offline behaviour | **Deferred.** To be tested once the full location-reminder flow is implemented. |
| C9 | G6 Android | **Remains [V]** until Android hardware testing is possible. |

These decisions are recorded here as approved by the project owner. They narrow the device test matrix. They do not
change the pass condition of G1 in the roadmap, which requires a backgrounded app to deliver a notification on entry.

## 3. Approved physical-device acceptance criteria (MVP feasibility thresholds)

These are MVP feasibility thresholds. They are not guarantees of iOS delivery latency.

- **Five simultaneous test regions** (C1).
- 150 m radius per region.
- Start at least 250 m outside the target region.
- Walk at least 50 m inside the region.
- Entry notification delivered **within 5 minutes** (C2).
- **Three successful entries out of three trials**, across **at least three distinct regions** (C2).
  **Any missed entry means the gate fails.**
- Exit events detected.
- Background operation verified **with the phone locked**.
- Notification permission and location permission handling verified.

## 4. Termination criteria

1. **Application backgrounded.** Required to pass.
2. **Application terminated by iOS.** Best effort (C5). Recovery is investigated and recorded, not a mandatory pass.
3. **Application explicitly force-quit or swiped away by the user.** A documented iOS limitation (C3). Recorded as an
   observation. Not a failed implementation, and not a pass/fail condition.

Reboot behaviour (C4) is recorded as an observation.

## 5. What the spike implements

- **Five** test regions, about 400 m from the tester's position at start, radius 150 m, enter and exit monitoring on.
  The regions sit on a ring about 470 m apart, so they do not overlap.
- A module-scope background task (`mobile/spikes/geofence/task.ts`). Each event produces a local notification
  that names the region only.
- In-memory event log only. No location history is persisted. No coordinates are shown, logged or committed.
- Dev-only screen at `pingit://dev/geofence-spike`, gated by `EXPO_PUBLIC_GEOFENCE_SPIKE=true`.
- The notification service is reused. It is not changed.

## 6. What has been verified without a device

- `expo-location ~58.0.24` and `expo-task-manager ~58.0.15` are installed and match SDK 58.
- The location plugin options resolve in `npx expo config`.
- `expo-notifications` adds the `aps-environment` push entitlement unless `enableRemoteNotifications` is false.
  The plugin is configured with `false`, so a free Personal Team can sign the build.
- The five-region geometry is unit-tested: five regions, about 400 m from the origin, no pair closer than 300 m.
- Typecheck and lint pass. The full mobile suite is recorded as passing in the last full run.

**Not verified:** the generated `Info.plist`, the entitlements and the iOS deployment target. Expo prebuild
can generate the iOS project only on macOS or Linux, and it refused to run on this Windows machine. These
must be checked after the Mac prebuild.

## 7. Device test matrix (to be run; results not yet recorded)

Each entry trial is one walk into one region, starting at least 250 m away and walking at least 50 m inside.
Record the trial number, region ID, time from entry to notification, and whether it was received. No coordinates.

| Trial | Test | Region | Enter notification (time from entry) | Exit event | Notes |
|---|---|---|---|---|---|
| 1 | Entry, app backgrounded, phone locked | | | | |
| 2 | Entry, app backgrounded, phone locked | | | | |
| 3 | Entry, app backgrounded, phone locked | | | | |
| 4 | Exit detection | | | | |
| 5 | Permission change (location revoked, then restored) | | | | |
| 6 | Notifications denied: event handled, error logged | | | | |
| 7 | Normal termination or swipe-away (observation only, C3) | | | | |
| 8 | Explicit force-quit (documented limitation, observation only) | | | | |
| 9 | Reboot (observation only, C4) | | | | |

Trials 1–3 must use three distinct regions. Trials 4–9 are required only as stated in section 3 and section 4.

## 8. Known iOS limitations

- A user force-quit or swipe-away stops background geofence delivery until the app is opened again.
- A relaunch after system termination happens at iOS's discretion (best effort).
- Region monitoring may not be restored after reboot until the app is opened.
- At most 20 monitored regions per app (validation deferred, C6).
- Enter timing depends on iOS location scheduling and is not guaranteed.

## 9. Build and install on a physical iPhone (Personal Team, Mac)

Requirements: a Mac with Xcode, an Apple ID added in Xcode (Settings → Accounts, Personal Team), an iPhone 15
with Developer Mode enabled (Settings → Privacy & Security), and the iPhone connected by cable.

1. `cd mobile && npm ci`
2. Add one line to `mobile/.env` (git-ignored): `EXPO_PUBLIC_GEOFENCE_SPIKE=true`. Keep the API origin line.
3. `npx expo run:ios --device --configuration Release`. Expo runs prebuild and creates `mobile/ios/` (git-ignored).
   If Xcode asks for signing, select the Personal Team under Signing & Capabilities.
4. On the iPhone, trust the developer: Settings → General → VPN & Device Management.
5. Open the spike: type `pingit://dev/geofence-spike` in Safari and confirm "Open in PingIT".
6. Do **not** set `EXPO_PUBLIC_GEOFENCE_SPIKE` for any distributed build.

Personal Team limits: the provisioning profile expires after 7 days, so the app must be rebuilt then. Builds
cannot be distributed (no TestFlight or EAS internal distribution). The device count is small.

After the Mac prebuild, confirm in the generated files that `UIBackgroundModes` contains `location`, that
`NSLocationAlwaysAndWhenInUseUsageDescription` is present, and that `aps-environment` is absent from the
entitlements. Record the result in section 6.

## 10. Status

- Feasibility: **not passed. Not tested.**
- Pending: the Mac prebuild check (section 6), and the device matrix in section 7.
- A pass may be recorded only if every criterion in section 3 is met on the physical iPhone, and the results are
  entered in section 7 and approved by the project owner.
