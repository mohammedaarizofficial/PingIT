import * as Location from 'expo-location';

import { getDatabase } from '../storage/database';
import type { ReminderRequest } from '../services/reminders';
import type { Reminder } from '../types/reminders';

import { readLocationAccess } from './access';
import { recordDiagnostic } from './diagnostics';
import { discoverPlaces, type DiscoveryResult, type LocationFix } from './discovery';
import { createNativeRegistrar } from './native';
import { monitoringCapacity } from './planner';
import { reconcileGeofences, type ReconcileResult } from './reconcile';

/**
 * One geofence cycle: access check, then (in the foreground only) place discovery, then reconciliation with the
 * native registrar. Triggered by reminder changes, by sign-out, by the app returning to the foreground, and by the
 * permission notice after access is granted.
 *
 * - scope null (sign-out, pending logout): the native set is stopped and the regions are cleared.
 * - Without background ("Always") access: the native set is stopped, and the desired regions are still saved, so
 *   monitoring resumes once access is granted. Nothing is recorded as applied in the meantime.
 * - Discovery failure never removes regions: the reconcile then runs on the regions already stored.
 * - Cycles are serialised, so discovery and reconciliation never interleave.
 */

export type CycleInput = {
  reminders: readonly Reminder[];
  /** `guest`, a signed-in user id, or null. */
  scope: string | null;
  request: ReminderRequest;
};

/** The foreground position, read once. The coordinates are not kept after the geohash areas are computed. */
export async function currentFix(): Promise<LocationFix | null> {
  try {
    const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    return { latitude: position.coords.latitude, longitude: position.coords.longitude };
  } catch {
    return null;
  }
}

let queue: Promise<unknown> = Promise.resolve();

export function runGeofenceCycle(input: CycleInput): Promise<ReconcileResult | null> {
  const run = queue.then(() => cycleNow(input));
  queue = run.catch(() => undefined);
  return run;
}

async function cycleNow(input: CycleInput): Promise<ReconcileResult | null> {
  const db = await getDatabase();
  const nowMs = Date.now();
  const capacity = monitoringCapacity();
  const native = createNativeRegistrar();

  if (input.scope === null) {
    return reconcileGeofences(db, {
      reminders: [],
      scope: null,
      nowMs,
      capacity,
      registrar: native,
      discovery: 'skipped',
    });
  }

  const access = await readLocationAccess().catch(() => null);
  const foreground = access?.foreground === 'granted';
  const background = access?.background === 'granted';

  let discovery: DiscoveryResult = { status: 'skipped', places: [] };
  if (foreground) {
    discovery = await discoverPlaces({ reminders: input.reminders, nowMs, request: input.request, locate: currentFix });
  }
  if (discovery.status === 'failed') recordDiagnostic('discovery-failed');

  if (!background) {
    // Stop what the OS holds. The desired regions are kept, so monitoring resumes when access is granted.
    await native.apply([]).catch(() => recordDiagnostic('stop-failed'));
  }

  return reconcileGeofences(db, {
    reminders: input.reminders,
    scope: input.scope,
    nowMs,
    capacity,
    freshPlaces: discovery.places,
    discovery: discovery.status,
    registrar: background ? native : null,
  });
}

/** The cycle the app's foreground hook runs. The permission notice calls it after access is granted. */
let trigger: (() => void) | null = null;

export function setGeofenceCycleTrigger(fn: (() => void) | null): void {
  trigger = fn;
}

export function requestGeofenceCycle(): void {
  trigger?.();
}
