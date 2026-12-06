/**
 * In-memory event log for the spike screen. Deliberately not persisted: the spike keeps no location
 * history. Events record only the kind, the region identifier and a time.
 */

export type SpikeEvent =
  | { kind: 'enter' | 'exit'; regionId: string; at: number }
  | { kind: 'error'; message: string; at: number }
  | { kind: 'notice'; message: string; at: number };

const MAX_EVENTS = 50;
let events: SpikeEvent[] = [];
const listeners = new Set<() => void>();

/** What callers pass in. `at` is added here, so every event has a time. */
export type SpikeEventInput =
  | { kind: 'enter' | 'exit'; regionId: string }
  | { kind: 'error' | 'notice'; message: string };

export function recordEvent(event: SpikeEventInput): void {
  const stamped: SpikeEvent = { ...event, at: Date.now() } as SpikeEvent;
  events = [stamped, ...events].slice(0, MAX_EVENTS);
  listeners.forEach((listener) => listener());
}

export function getEvents(): readonly SpikeEvent[] {
  return events;
}

export function subscribeToEvents(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function clearEvents(): void {
  events = [];
  listeners.forEach((listener) => listener());
}
