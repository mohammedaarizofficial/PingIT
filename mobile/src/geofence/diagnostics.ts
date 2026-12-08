/**
 * In-memory diagnostic trail for the background geofence path. It holds fixed event codes and times only: no
 * coordinates, no place names, no reminder text and no error messages from the OS. It is not persisted and never
 * leaves the device.
 */

export type DiagnosticEvent = { at: number; code: string };

const LIMIT = 50;
const events: DiagnosticEvent[] = [];

export function recordDiagnostic(code: string): void {
  events.push({ at: Date.now(), code });
  if (events.length > LIMIT) events.shift();
}

export function getDiagnostics(): DiagnosticEvent[] {
  return events.map((event) => ({ ...event }));
}

/** For tests. */
export function clearDiagnostics(): void {
  events.length = 0;
}
