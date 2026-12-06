/**
 * Demo fixtures are OFF by default. They are enabled only when BOTH hold:
 * - the build sets `EXPO_PUBLIC_DEMO_FIXTURES=true`. That is set only in the `development`
 *   profile of eas.json, and `.env.example` documents it as development-only. Expo inlines
 *   `EXPO_PUBLIC_*` values at bundle time, so a build cannot change it afterwards.
 * - the bundle is a development build (`__DEV__`). Preview, tester and production bundles are
 *   built in release mode, so this stays false there even if the variable leaked into a build.
 * Nothing here defaults to on.
 */
export const DEMO_TODAY = '2026-11-28';

export function demoFixturesEnabled(): boolean {
  return process.env.EXPO_PUBLIC_DEMO_FIXTURES === 'true' && __DEV__;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** The device's local date as `YYYY-MM-DD`, from `new Date()` parts. Ignores the demo flag. */
export function getDeviceToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * The reference date the demo fixtures are dated around. Home uses it only while fixture
 * reminders are on screen; otherwise it uses the device date (see HomeScreen).
 */
export function getToday(): string {
  return DEMO_TODAY;
}
