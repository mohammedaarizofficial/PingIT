import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';

import type { GeofenceRegistrar, NativeRegion } from './reconcile';
import { readLocationAccess } from './access';
import { MIN_NATIVE_RADIUS_M, PRODUCTION_GEOFENCE_TASK } from './constants';

/**
 * Expo-backed registrar for the reconciler. The reconciler decides WHEN to call it. This module decides HOW.
 *
 * - `apply` replaces the whole monitored set with one `startGeofencingAsync` call, which is Expo's documented
 *   replace behaviour. An empty set stops the task, and only if it is running.
 * - Monitoring needs "Always" access. Without it, `apply` rejects, so the reconciler does not record the set as
 *   applied and retries later.
 * - Expo does not let us read back individual regions. `isMonitoring` only tells whether the task is running. The
 *   applied-region snapshot is therefore a record of what we asked for and what the call accepted, not a
 *   per-region confirmation from the OS.
 * - Notifications: enter only (`notifyOnEnter: true`, `notifyOnExit: false`). Exit events deliver nothing.
 * - Radius: raised to `MIN_NATIVE_RADIUS_M` when smaller. Nothing is lowered.
 */

export class LocationAccessRequiredError extends Error {
  constructor() {
    super('Background location access is required for location reminders.');
    this.name = 'LocationAccessRequiredError';
  }
}

async function isStarted(): Promise<boolean> {
  try {
    return await Location.hasStartedGeofencingAsync(PRODUCTION_GEOFENCE_TASK);
  } catch {
    return false;
  }
}

export function toLocationRegion(region: NativeRegion): Location.LocationRegion {
  return {
    identifier: region.identifier,
    latitude: region.latitude,
    longitude: region.longitude,
    radius: Math.max(MIN_NATIVE_RADIUS_M, region.radius),
    notifyOnEnter: true,
    notifyOnExit: false,
  };
}

export function createNativeRegistrar(): GeofenceRegistrar {
  return {
    isMonitoring: isStarted,

    async apply(regions) {
      if (regions.length === 0) {
        if (await isStarted()) await Location.stopGeofencingAsync(PRODUCTION_GEOFENCE_TASK);
        return;
      }
      if (!TaskManager.isTaskDefined(PRODUCTION_GEOFENCE_TASK)) {
        throw new Error('The geofence task is not defined.');
      }
      const access = await readLocationAccess();
      if (access.background !== 'granted') throw new LocationAccessRequiredError();
      await Location.startGeofencingAsync(PRODUCTION_GEOFENCE_TASK, regions.map(toLocationRegion));
    },
  };
}
