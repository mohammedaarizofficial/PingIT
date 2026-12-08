import type { CandidatePlace } from '../places/candidates';
import { isMonitorableLocationReminder } from '../places/reminderPlaces';
import { withTransaction, type Db } from '../storage/database';
import type { Reminder } from '../types/reminders';

import { planRegions, type PlannedRegion } from './planner';
import {
  loadStoredRegions,
  readAppliedRegions,
  saveRegionState,
  writeActiveScope,
  writeAppliedRegions,
  writeCoverage,
  type AppliedRegion,
  type Coverage,
  type StoredRegion,
} from './store';

/** Active location reminders of the scope, each once. Null scope (sign-out) has none. */
function scopeActiveLocationReminders(reminders: readonly Reminder[], scope: string | null, nowMs: number): Reminder[] {
  if (scope === null) return [];
  const seen = new Set<string>();
  return reminders.filter((r) => {
    if (seen.has(r.id) || !isMonitorableLocationReminder(r, nowMs)) return false;
    seen.add(r.id);
    return true;
  });
}

/**
 * Reconciles three things: the active location reminders, the region state persisted on the device, and the regions
 * the OS was last asked to monitor.
 *
 * Native registration is behind `GeofenceRegistrar`. In this module the registrar is `null` in the app, so nothing
 * is registered with the OS: the desired state is still computed and persisted. The Expo-backed registrar and the
 * production background task are M15B3.
 *
 * Expo's `startGeofencingAsync` replaces the whole region set for a task, and there is no call to read the set
 * back. So the reconciler does this:
 * - It compares the desired regions with the applied snapshot, which it writes only after the OS call succeeds.
 *   Nothing is applied when the two already match. This avoids churn.
 * - When they differ, it applies the full desired set in one call. That call is the atomic unit: additions,
 *   removals and radius changes all happen inside it, and the diff is reported only for information.
 * - If the call throws, the applied snapshot is unchanged and the desired state is already saved. The next
 *   reconcile retries.
 * - After a restart, the snapshot is checked against `isMonitoring()`. If the OS reports that monitoring is off,
 *   the set is applied again even when the snapshot matches.
 *
 * Reconciles are serialised, so two never interleave.
 */

export type NativeRegion = AppliedRegion;

export interface GeofenceRegistrar {
  /** True when the OS is monitoring this app's regions. */
  isMonitoring(): Promise<boolean>;
  /** Replaces the monitored set. An empty array stops monitoring. Rejects on failure. */
  apply(regions: NativeRegion[]): Promise<void>;
}

export type ReconcileStatus = 'unchanged' | 'applied' | 'deferred' | 'failed';

export type ReconcileResult = {
  status: ReconcileStatus;
  /** Regions the plan wants monitored. */
  planned: number;
  /** Matched places dropped because the capacity was full. */
  overflow: number;
  /** Matched places excluded for an invalid identifier or coordinates. */
  invalid: number;
  added: number;
  removed: number;
  updated: number;
  /** Active location reminders in the scope that no planned region serves. They are NOT monitored. */
  uncovered: number;
};

export type ReconcileInput = {
  /** Outcome of the place discovery that produced `freshPlaces`. `skipped` when no discovery ran. */
  discovery?: Coverage['discovery'];
  reminders: readonly Reminder[];
  /** `guest`, a signed-in user id, or null. Null (sign-out, pending logout) monitors nothing. */
  scope: string | null;
  nowMs: number;
  capacity: number;
  /** Places supplied in this reconcile, for example fresh candidates. They take precedence over stored places. */
  freshPlaces?: readonly CandidatePlace[];
  /** `null` means no native registration in this build: the desired state is saved and nothing is applied. */
  registrar: GeofenceRegistrar | null;
};

export function toNativeRegion(region: PlannedRegion): NativeRegion {
  return { identifier: region.id, latitude: region.lat, longitude: region.lng, radius: region.radiusM };
}

/** Compares two applied sets. `changed` is true when a native update is needed for the set's content. */
export function diffRegions(
  applied: readonly NativeRegion[],
  desired: readonly NativeRegion[],
): { added: number; removed: number; updated: number; changed: boolean } {
  const before = new Map(applied.map((r) => [r.identifier, r]));
  const after = new Map(desired.map((r) => [r.identifier, r]));
  let added = 0;
  let updated = 0;
  for (const [id, region] of after) {
    const previous = before.get(id);
    if (!previous) added += 1;
    else if (previous.latitude !== region.latitude || previous.longitude !== region.longitude || previous.radius !== region.radius) {
      updated += 1;
    }
  }
  let removed = 0;
  for (const id of before.keys()) if (!after.has(id)) removed += 1;
  return { added, removed, updated, changed: added + removed + updated > 0 };
}

function asCandidatePlace(stored: StoredRegion): CandidatePlace {
  return {
    id: stored.placeId,
    provider: stored.provider,
    providerPlaceId: stored.placeId,
    lat: stored.lat,
    lng: stored.lng,
    name: null,
    categories: stored.categories,
    coordsExpireAt: null,
  };
}

let queue: Promise<unknown> = Promise.resolve();

export function reconcileGeofences(db: Db, input: ReconcileInput): Promise<ReconcileResult> {
  const run = queue.then(() => reconcileNow(db, input));
  queue = run.catch(() => undefined);
  return run;
}

async function reconcileNow(db: Db, input: ReconcileInput): Promise<ReconcileResult> {
  const stored = await loadStoredRegions(db);

  // The place pool is the stored places (so a region survives a restart, and a snoozed place survives until the
  // snooze ends, without a new fetch) plus fresh candidates. Fresh entries come first, so they win for a duplicate id.
  // A null scope (sign-out) has no pool at all: everything is cleared.
  const pool: CandidatePlace[] =
    input.scope === null ? [] : [...(input.freshPlaces ?? []), ...stored.map(asCandidatePlace)];
  const plan =
    input.scope === null
      ? { regions: [] as PlannedRegion[], overflow: 0, invalid: 0 }
      : planRegions({
          reminders: input.reminders,
          places: pool,
          nowMs: input.nowMs,
          capacity: input.capacity,
          // Only places that are currently linked to a reminder count as "already monitored".
          previousRegionIds: new Set(stored.filter((r) => r.reminderIds.length > 0).map((r) => r.id)),
        });

  // A reminder is covered only if a planned region serves it. Anything else must not look monitored.
  const served = new Set(plan.regions.flatMap((r) => r.reminderIds));
  const active = scopeActiveLocationReminders(input.reminders, input.scope, input.nowMs);
  const uncovered = active.filter((r) => !served.has(r.id)).length;

  // Desired state, the scope it belongs to, and coverage are saved together. The intent is saved before the OS
  // is asked, so it survives a failed native call.
  await withTransaction(db, async (tx) => {
    await saveRegionState(tx, pool, plan.regions, input.nowMs);
    await writeActiveScope(tx, input.scope);
    await writeCoverage(tx, {
      total: active.length,
      uncovered,
      discovery: input.discovery ?? 'skipped',
    });
  });

  const desired = plan.regions.map(toNativeRegion);
  const applied = (await readAppliedRegions(db)) ?? [];
  const diff = diffRegions(applied, desired);
  const counts = {
    planned: desired.length,
    overflow: plan.overflow,
    invalid: plan.invalid,
    added: diff.added,
    removed: diff.removed,
    updated: diff.updated,
    uncovered,
  };

  if (input.registrar === null) return { status: 'deferred', ...counts };

  const registrar = input.registrar;
  const monitoring = applied.length > 0 ? await registrar.isMonitoring().catch(() => false) : true;
  if (!diff.changed && monitoring) return { status: 'unchanged', ...counts };

  try {
    await registrar.apply(desired);
  } catch {
    // Nothing is recorded as applied, so the next reconcile compares again and retries.
    return { status: 'failed', ...counts };
  }

  try {
    await withTransaction(db, (tx) => writeAppliedRegions(tx, desired));
  } catch {
    // The OS has the set, but the record does not. The next reconcile applies it again, which is harmless.
    return { status: 'failed', ...counts };
  }
  return { status: 'applied', ...counts };
}
