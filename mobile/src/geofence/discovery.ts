import { fetchPlaceCandidates, type CandidatePlace } from '../places/candidates';
import { isPlaceCategory, MAX_PLACE_CATEGORIES_PER_REQUEST, type PlaceCategory } from '../places/categories';
import { geohashAreasAround } from '../places/geohash';
import { isMonitorableLocationReminder } from '../places/reminderPlaces';
import type { ReminderRequest } from '../services/reminders';
import type { Reminder } from '../types/reminders';

import type { Coverage } from './store';

/**
 * Place discovery for active location reminders (M15B3). Runs only while the app is in the foreground.
 *
 * Privacy: the phone reads its position once, turns it into geohash5 areas right away, and drops the coordinates.
 * The request carries only those areas and the categories. The coordinates are never stored, logged or returned.
 *
 * Throttling: a successful discovery is repeated for the same categories only after 15 minutes. A failure is retried
 * after 5 minutes. A change in the categories triggers a discovery straight away.
 *
 * Partial results: `complete: false` from the API means some areas are still pending or the 20-place cap was hit.
 * Such results are reported as `partial`. They add places but never remove any, and nothing treats them as exhaustive.
 */

export const DISCOVERY_INTERVAL_MS = 15 * 60 * 1000;
export const DISCOVERY_RETRY_MS = 5 * 60 * 1000;

export type LocationFix = { latitude: number; longitude: number };

export type DiscoveryResult = {
  status: Coverage['discovery'];
  places: CandidatePlace[];
};

type Attempt = { key: string; at: number; ok: boolean };
let lastAttempt: Attempt | null = null;

/** Test hook: forgets the throttle state. */
export function resetDiscoveryThrottle(): void {
  lastAttempt = null;
}

export function categoryKey(categories: readonly string[]): string {
  return [...categories].sort().join(',');
}

/** Splits the categories into request-sized groups (the API accepts at most five per request). */
export function chunkCategories(categories: readonly PlaceCategory[]): PlaceCategory[][] {
  const chunks: PlaceCategory[][] = [];
  for (let i = 0; i < categories.length; i += MAX_PLACE_CATEGORIES_PER_REQUEST) {
    chunks.push(categories.slice(i, i + MAX_PLACE_CATEGORIES_PER_REQUEST));
  }
  return chunks;
}

export type DiscoveryInput = {
  reminders: readonly Reminder[];
  nowMs: number;
  request: ReminderRequest;
  /** Reads the current position once. Resolves null when unavailable. Must not persist its result. */
  locate: () => Promise<LocationFix | null>;
};

export async function discoverPlaces(input: DiscoveryInput): Promise<DiscoveryResult> {
  const wanted = new Set<PlaceCategory>();
  for (const reminder of input.reminders) {
    if (!isMonitorableLocationReminder(reminder, input.nowMs)) continue;
    for (const category of reminder.placeCategories ?? []) {
      if (isPlaceCategory(category)) wanted.add(category);
    }
  }
  if (wanted.size === 0) return { status: 'skipped', places: [] };
  const categories = [...wanted].sort();
  const key = categoryKey(categories);

  if (lastAttempt && lastAttempt.key === key) {
    const wait = lastAttempt.ok ? DISCOVERY_INTERVAL_MS : DISCOVERY_RETRY_MS;
    if (input.nowMs - lastAttempt.at < wait) return { status: 'skipped', places: [] };
  }

  const fix = await input.locate().catch(() => null);
  if (!fix) {
    lastAttempt = { key, at: input.nowMs, ok: false };
    return { status: 'failed', places: [] };
  }
  // The coordinates are used here and nowhere else. Only the geohash areas are passed on.
  const areas = geohashAreasAround(fix.latitude, fix.longitude);

  const found = new Map<string, CandidatePlace>();
  let complete = true;
  for (const chunk of chunkCategories(categories)) {
    const result = await fetchPlaceCandidates(input.request, { areas, categories: chunk });
    if (!result.ok) {
      lastAttempt = { key, at: input.nowMs, ok: false };
      return { status: 'failed', places: [] };
    }
    for (const place of result.places) if (!found.has(place.id)) found.set(place.id, place);
    if (!result.complete) complete = false;
  }

  lastAttempt = { key, at: input.nowMs, ok: true };
  return { status: complete ? 'complete' : 'partial', places: [...found.values()] };
}
