import type { CandidatePlace } from '../places/candidates';
import { matchReminderPlaces } from '../places/reminderPlaces';
import type { Reminder } from '../types/reminders';

/**
 * Pure region planner. It turns active location reminders and their candidate places into the set of regions
 * the phone should monitor. No native code, no storage, no clock other than the `nowMs` it is given.
 *
 * Policy
 * - One region per place. Every reminder that matches the place is recorded on that region, so the place is
 *   monitored once no matter how many reminders use it.
 * - Radius: the SMALLEST radius requested by any reminder for the place. A larger region could trigger before a
 *   reminder asked for it; the smallest keeps every reminder's own request satisfied at its entry point.
 * - Identifier: `pg:` + the place id. Deterministic and stable across runs. The place id must match
 *   `[A-Za-z0-9_-]{1,60}`, so the identifier stays within 63 characters. A place that does not fit is excluded
 *   (counted in `invalid`) rather than truncated, because truncation could make two places share an identifier.
 * - Capacity: at most `capacity` regions (iOS allows 20 per app, minus any slots reserved for other uses).
 *   When there are more candidates, the ranking is:
 *     1. places that serve more reminders first;
 *     2. places that are already monitored (`previousRegionIds`), so an unchanged region is not dropped to make
 *        room for an equal one;
 *     3. the region identifier, ascending, as a final tie-break.
 *   The same inputs always give the same output, whatever the input order.
 * - Output regions are sorted by identifier.
 */

export const REGION_ID_PREFIX = 'pg:';
const PLACE_ID_PATTERN = /^[A-Za-z0-9_-]{1,60}$/;

/** iOS allows at most 20 monitored regions per app. The production code uses this as the upper bound. */
export const IOS_REGION_LIMIT = 20;
/** Slots reserved for the feasibility spike while it is enabled in this bundle (it registers 5 regions). */
export const SPIKE_RESERVED_REGIONS = 5;

/** Region capacity for this bundle. The spike's regions are counted against the same app-wide iOS limit. */
export function monitoringCapacity(spikeEnabled: boolean = process.env.EXPO_PUBLIC_GEOFENCE_SPIKE === 'true'): number {
  return IOS_REGION_LIMIT - (spikeEnabled ? SPIKE_RESERVED_REGIONS : 0);
}

export function regionIdForPlace(placeId: string): string | null {
  return PLACE_ID_PATTERN.test(placeId) ? `${REGION_ID_PREFIX}${placeId}` : null;
}

export type PlannedRegion = {
  /** Stable identifier, `pg:<placeId>`. Unique within a plan. */
  id: string;
  placeId: string;
  provider: string;
  lat: number;
  lng: number;
  /** Categories of the place. Stored so the region can be re-matched later without a new fetch. */
  categories: string[];
  /** Smallest radius requested by a reminder that uses this place. */
  radiusM: number;
  /** Ids of the reminders this region serves, sorted. */
  reminderIds: string[];
};

export type PlanResult = {
  regions: PlannedRegion[];
  /** Places that matched but were dropped because the capacity was full. */
  overflow: number;
  /** Places that matched but could not be given a valid identifier or valid coordinates. */
  invalid: number;
};

export type PlanInput = {
  reminders: readonly Reminder[];
  /** Candidate places known to the planner. A place id appearing twice keeps its first entry. */
  places: readonly CandidatePlace[];
  nowMs: number;
  capacity: number;
  /** Identifiers currently monitored, used only to break ties in favour of unchanged regions. */
  previousRegionIds?: ReadonlySet<string>;
};

function validCoordinates(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

export function planRegions(input: PlanInput): PlanResult {
  // The iOS limit is enforced here as well as by callers, so no caller can exceed it.
  const capacity = Math.min(IOS_REGION_LIMIT, Math.max(0, Math.floor(input.capacity)));
  const previous = input.previousRegionIds ?? new Set<string>();

  const placeById = new Map<string, CandidatePlace>();
  for (const place of input.places) {
    if (!placeById.has(place.id)) placeById.set(place.id, place);
  }

  // Group the reminder/place links by place. Each link already has the reminder's own radius.
  const links = matchReminderPlaces({ reminders: input.reminders, places: input.places, nowMs: input.nowMs });
  const grouped = new Map<string, { reminderIds: Set<string>; radiusM: number }>();
  for (const link of links) {
    const entry = grouped.get(link.placeId);
    if (entry) {
      entry.reminderIds.add(link.reminderId);
      entry.radiusM = Math.min(entry.radiusM, link.radiusM);
    } else {
      grouped.set(link.placeId, { reminderIds: new Set([link.reminderId]), radiusM: link.radiusM });
    }
  }

  let invalid = 0;
  const candidates: PlannedRegion[] = [];
  for (const [placeId, group] of grouped) {
    const place = placeById.get(placeId);
    const id = regionIdForPlace(placeId);
    if (!place || id === null || !validCoordinates(place.lat, place.lng)) {
      invalid += 1;
      continue;
    }
    candidates.push({
      id,
      placeId,
      provider: place.provider,
      lat: place.lat,
      lng: place.lng,
      categories: [...place.categories],
      radiusM: group.radiusM,
      reminderIds: [...group.reminderIds].sort(compareText),
    });
  }

  candidates.sort(
    (a, b) =>
      b.reminderIds.length - a.reminderIds.length ||
      Number(previous.has(b.id)) - Number(previous.has(a.id)) ||
      compareText(a.id, b.id),
  );

  const chosen = candidates.slice(0, capacity);
  const regions = chosen.sort((a, b) => compareText(a.id, b.id));
  return { regions, overflow: candidates.length - chosen.length, invalid };
}

/** Plain code-unit comparison, so the order does not depend on the device locale. */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
