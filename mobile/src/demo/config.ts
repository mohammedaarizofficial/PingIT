/**
 * DEMO MODE switch. This is the only place the demo date is decided.
 * Turn `DEMO_MODE` off to use the device date.
 */
export const DEMO_MODE = true;
export const DEMO_TODAY = '2026-11-28';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** Today as `YYYY-MM-DD`. */
export function getToday(): string {
  if (DEMO_MODE) return DEMO_TODAY;
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
