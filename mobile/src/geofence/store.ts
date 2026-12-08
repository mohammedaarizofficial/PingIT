import type { CandidatePlace } from '../places/candidates';
import type { Db } from '../storage/database';

import { regionIdForPlace, type PlannedRegion } from './planner';

/**
 * Device-local persistence for geofence state (schema version 3). Place rows hold place data only. Reminder links
 * hold reminder ids only. Nothing here is synced to the backend, and the user's own coordinates are never written.
 *
 * Candidate places are kept whether or not a region is currently planned for them. A reminder that is snoozed or
 * completed drops out of the plan, but its place stays in the pool. When the snooze expires, the place can be planned
 * again without a new discovery. The pool is bounded (see `MAX_STORED_PLACES`).
 *
 * Callers wrap writes in `withTransaction`. The functions here do not start transactions themselves.
 */

/** Places kept in the pool. Unlinked places beyond this are evicted, least recently seen first. */
export const MAX_STORED_PLACES = 200;

/** What the OS was last asked to monitor. The reconciler compares the desired regions with this. */
export type AppliedRegion = { identifier: string; latitude: number; longitude: number; radius: number };

type PlaceRow = {
  region_id: string;
  place_id: string;
  provider: string;
  lat: number;
  lng: number;
  categories: string;
  radius_m: number;
  updated_at: number;
};

export type StoredRegion = {
  id: string;
  placeId: string;
  provider: string;
  lat: number;
  lng: number;
  categories: string[];
  /** Radius of the last plan that used this place. Meaningful only while `reminderIds` is not empty. */
  radiusM: number;
  /** Reminders this place is currently planned for. Empty while the place is only kept in the pool. */
  reminderIds: string[];
  updatedAt: number;
};

/** Every stored place, with the reminder ids it is currently planned for, ordered by identifier. */
export async function loadStoredRegions(db: Db): Promise<StoredRegion[]> {
  const rows = await db.getAllAsync<PlaceRow>(
    'SELECT region_id, place_id, provider, lat, lng, categories, radius_m, updated_at FROM geofence_regions ORDER BY region_id',
  );
  const links = await db.getAllAsync<{ region_id: string; reminder_id: string }>(
    'SELECT region_id, reminder_id FROM geofence_region_reminders ORDER BY region_id, reminder_id',
  );
  const byRegion = new Map<string, string[]>();
  for (const link of links) {
    const list = byRegion.get(link.region_id) ?? [];
    list.push(link.reminder_id);
    byRegion.set(link.region_id, list);
  }
  return rows.map((row) => ({
    id: row.region_id,
    placeId: row.place_id,
    provider: row.provider,
    lat: row.lat,
    lng: row.lng,
    categories: parseCategories(row.categories),
    radiusM: row.radius_m,
    reminderIds: byRegion.get(row.region_id) ?? [],
    updatedAt: row.updated_at,
  }));
}

function parseCategories(text: string): string[] {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) && value.every((v) => typeof v === 'string') ? (value as string[]) : [];
  } catch {
    return [];
  }
}

function validPlace(place: CandidatePlace): boolean {
  return (
    regionIdForPlace(place.id) !== null &&
    Number.isFinite(place.lat) &&
    Number.isFinite(place.lng) &&
    Math.abs(place.lat) <= 90 &&
    Math.abs(place.lng) <= 180
  );
}

/**
 * Saves the candidate pool and the current plan together.
 *
 * - Every place in `pool` is stored (or refreshed with its latest data). A place already stored keeps its
 *   `updated_at` when its data is unchanged. Places not in the pool keep their rows.
 * - The reminder links are replaced by `planned`. Places that are not planned lose their links but keep their row.
 * - Unlinked places beyond `MAX_STORED_PLACES` are evicted, least recently seen first.
 * - Passing an empty pool and plan (sign-out) clears every row, because the pool belongs to a scope.
 */
export async function saveRegionState(
  db: Db,
  pool: readonly CandidatePlace[],
  planned: readonly PlannedRegion[],
  nowMs: number,
): Promise<void> {
  const existing = new Map<string, PlaceRow>(
    (await db.getAllAsync<PlaceRow>('SELECT * FROM geofence_regions')).map((row) => [row.region_id, row]),
  );
  const plannedById = new Map(planned.map((r) => [r.id, r] as const));

  // Links are replaced wholesale: only the current plan's links remain.
  await db.runAsync('DELETE FROM geofence_region_reminders');

  const seen = new Set<string>();
  for (const place of pool) {
    const id = regionIdForPlace(place.id);
    if (id === null || seen.has(id) || !validPlace(place)) continue;
    seen.add(id);
    const plan = plannedById.get(id);
    const radius = plan ? plan.radiusM : (existing.get(id)?.radius_m ?? 0);
    const categories = JSON.stringify(place.categories);
    const before = existing.get(id);
    const unchanged =
      before !== undefined &&
      before.place_id === place.id &&
      before.provider === place.provider &&
      before.lat === place.lat &&
      before.lng === place.lng &&
      before.categories === categories &&
      before.radius_m === radius;
    if (!unchanged) {
      await db.runAsync(
        `INSERT INTO geofence_regions (region_id, place_id, provider, lat, lng, categories, radius_m, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (region_id) DO UPDATE SET
           place_id = excluded.place_id, provider = excluded.provider, lat = excluded.lat, lng = excluded.lng,
           categories = excluded.categories, radius_m = excluded.radius_m, updated_at = excluded.updated_at`,
        [id, place.id, place.provider, place.lat, place.lng, categories, radius, nowMs],
      );
    } else {
      // Seen again: refresh "last seen" so eviction keeps places that are still being found.
      await db.runAsync('UPDATE geofence_regions SET updated_at = ? WHERE region_id = ?', [nowMs, id]);
    }
  }

  for (const region of planned) {
    for (const reminderId of region.reminderIds) {
      await db.runAsync('INSERT INTO geofence_region_reminders (region_id, reminder_id) VALUES (?, ?)', [
        region.id,
        reminderId,
      ]);
    }
  }

  // Clearing the whole pool (sign-out) removes every row, linked or not.
  if (pool.length === 0 && planned.length === 0) {
    await db.runAsync('DELETE FROM geofence_regions');
    return;
  }

  // Evict only the excess, and only unlinked rows, least recently seen first. Linked rows are the plan, never evicted.
  const total = (await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM geofence_regions'))?.n ?? 0;
  const excess = total - MAX_STORED_PLACES;
  if (excess > 0) {
    const victims = await db.getAllAsync<{ region_id: string }>(
      `SELECT region_id FROM geofence_regions
       WHERE region_id NOT IN (SELECT region_id FROM geofence_region_reminders)
       ORDER BY updated_at ASC, region_id ASC
       LIMIT ?`,
      [excess],
    );
    for (const row of victims) {
      await db.runAsync('DELETE FROM geofence_regions WHERE region_id = ?', [row.region_id]);
    }
  }
}

/** The regions last applied to the OS, or null if nothing has ever been applied. */
export async function readAppliedRegions(db: Db): Promise<AppliedRegion[] | null> {
  const value = await readState(db, APPLIED_KEY);
  return Array.isArray(value) ? (value as AppliedRegion[]) : null;
}

const APPLIED_KEY = 'applied_regions';

export async function writeAppliedRegions(db: Db, regions: readonly AppliedRegion[]): Promise<void> {
  await writeState(db, APPLIED_KEY, regions);
}

async function readState(db: Db, key: string): Promise<unknown> {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM geofence_state WHERE key = ?', [key]);
  if (!row) return undefined;
  try {
    return JSON.parse(row.value);
  } catch {
    return undefined;
  }
}

async function writeState(db: Db, key: string, value: unknown): Promise<void> {
  await db.runAsync(
    'INSERT INTO geofence_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    [key, JSON.stringify(value)],
  );
}

const SCOPE_KEY = 'active_scope';
const COVERAGE_KEY = 'coverage';

/**
 * The account scope the stored regions belong to (`guest`, a user id, or null). The background entry handler
 * reads reminders for this scope only, so a region from one account can never notify another.
 */
export async function readActiveScope(db: Db): Promise<string | null> {
  const value = await readState(db, SCOPE_KEY);
  return typeof value === 'string' ? value : null;
}

export async function writeActiveScope(db: Db, scope: string | null): Promise<void> {
  await writeState(db, SCOPE_KEY, scope);
}

/** How well the active location reminders are covered by planned regions, from the last reconcile. */
export type Coverage = {
  /** Active location reminders in the scope. */
  total: number;
  /** Active location reminders served by no planned region. */
  uncovered: number;
  /** Outcome of the last place discovery. `complete` only when every area and category answered fully. */
  discovery: 'complete' | 'partial' | 'failed' | 'skipped';
};

export async function readCoverage(db: Db): Promise<Coverage | null> {
  const value = await readState(db, COVERAGE_KEY);
  if (typeof value !== 'object' || value === null) return null;
  return value as Coverage;
}

export async function writeCoverage(db: Db, coverage: Coverage): Promise<void> {
  await writeState(db, COVERAGE_KEY, coverage);
}
