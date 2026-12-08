import { parseInstant } from '../sync/mapping';
import type { Reminder } from '../types/reminders';

import type { CandidatePlace } from './candidates';

/**
 * Pairs active location reminders with candidate places that share a category. Pure: the clock is passed in, and
 * nothing is stored or registered. Native geofence registration is M15B2.
 */

/** Backend default when a reminder has no radius (`Reminder` `@default_radius_m`). */
export const DEFAULT_REMINDER_RADIUS_M = 200;

export type ReminderPlaceLink = {
  reminderId: string;
  placeId: string;
  placeLat: number;
  placeLng: number;
  /** The place's categories. Every one of them is a match for the reminder, so the list is not filtered. */
  placeCategories: string[];
  radiusM: number;
};

/**
 * True for a location reminder that should be monitored now: it is active, not completed, and not snoozed past
 * `nowMs`. Time reminders are never returned. A snooze value that cannot be parsed is treated as active snooze
 * (fail closed).
 */
export function isMonitorableLocationReminder(reminder: Reminder, nowMs: number): boolean {
  if (reminder.triggerType !== 'location') return false;
  if (reminder.status !== 'active' || reminder.completed) return false;
  if (reminder.snoozeUntil !== undefined && reminder.snoozeUntil !== null) {
    const until = parseInstant(reminder.snoozeUntil);
    if (until === null || until > nowMs) return false;
  }
  return true;
}

/**
 * Maps every monitorable location reminder to each candidate place that shares at least one of its categories.
 *
 * - A place returned more than once (for several areas) is used once, by its `id`.
 * - A reminder listed more than once is used once, by its `id`.
 * - One pair (reminder, place) produces at most one link, even with duplicate input.
 * - The same place can match several reminders, and each pair keeps its own link.
 * - The output is sorted by reminder id, then place id, so the result is deterministic.
 */
export function matchReminderPlaces({
  reminders,
  places,
  nowMs,
}: {
  reminders: readonly Reminder[];
  places: readonly CandidatePlace[];
  nowMs: number;
}): ReminderPlaceLink[] {
  const uniquePlaces = new Map<string, CandidatePlace>();
  for (const place of places) {
    if (!uniquePlaces.has(place.id)) uniquePlaces.set(place.id, place);
  }

  const seenReminders = new Set<string>();
  const seenPairs = new Set<string>();
  const links: ReminderPlaceLink[] = [];

  for (const reminder of reminders) {
    if (seenReminders.has(reminder.id)) continue;
    seenReminders.add(reminder.id);
    if (!isMonitorableLocationReminder(reminder, nowMs)) continue;

    const wanted = new Set(reminder.placeCategories ?? []);
    if (wanted.size === 0) continue;
    const radiusM = reminder.radiusM ?? DEFAULT_REMINDER_RADIUS_M;

    for (const place of uniquePlaces.values()) {
      if (!place.categories.some((category) => wanted.has(category))) continue;
      const pair = `${reminder.id}\u0000${place.id}`;
      if (seenPairs.has(pair)) continue;
      seenPairs.add(pair);
      links.push({
        reminderId: reminder.id,
        placeId: place.id,
        placeLat: place.lat,
        placeLng: place.lng,
        placeCategories: [...place.categories],
        radiusM,
      });
    }
  }

  return links.sort((a, b) => compareText(a.reminderId, b.reminderId) || compareText(a.placeId, b.placeId));
}

/** Plain code-unit comparison, so the order does not depend on the device locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
