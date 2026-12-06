import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';

import { configureNotificationPlatform } from '../../src/notifications/expoNotifier';
import { recordEvent } from './eventLog';
import { buildTestRegions, distanceMetres, REGION_RADIUS_M, type TestRegion } from './geo';
import { GEOFENCE_TASK } from './task';

/**
 * Control layer for the feasibility spike (throwaway). It is used only by the dev spike screen. Nothing
 * here is production geofencing. Regions are kept in memory for this run and are never persisted.
 */

export type PermissionSummary = { foreground: string; background: string; notifications: string };

let activeRegions: TestRegion[] = [];

export function currentRegionIds(): string[] {
  return activeRegions.map((r) => r.identifier);
}

export async function permissionSummary(): Promise<PermissionSummary> {
  const [foreground, background, notifications] = await Promise.all([
    Location.getForegroundPermissionsAsync(),
    Location.getBackgroundPermissionsAsync(),
    Notifications.getPermissionsAsync(),
  ]);
  return {
    foreground: foreground.status,
    background: background.status,
    notifications: notifications.status,
  };
}

/** Asks for foreground, then background ("Always"), then notification permission. Each step is optional. */
export async function requestSpikePermissions(): Promise<PermissionSummary> {
  try {
    const foreground = await Location.requestForegroundPermissionsAsync();
    if (foreground.granted) {
      await Location.requestBackgroundPermissionsAsync();
    } else {
      recordEvent({ kind: 'notice', message: 'foreground location not granted; background was not requested' });
    }
  } catch (error) {
    recordEvent({ kind: 'error', message: `location permission request failed: ${errorText(error)}` });
  }
  try {
    await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
  } catch (error) {
    recordEvent({ kind: 'error', message: `notification permission request failed: ${errorText(error)}` });
  }
  configureNotificationPlatform();
  return permissionSummary();
}

/** Registers REGION_COUNT (5) test regions about 400 m from the tester (replacing any earlier set). */
export async function startSpike(): Promise<string[]> {
  const summary = await permissionSummary();
  if (summary.foreground !== 'granted') {
    recordEvent({ kind: 'error', message: 'cannot start: foreground location permission is not granted' });
    return [];
  }
  if (summary.background !== 'granted') {
    recordEvent({ kind: 'error', message: 'cannot start: background location permission is not "Always"' });
    return [];
  }
  try {
    const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    const regions = buildTestRegions(position.coords);
    await Location.startGeofencingAsync(
      GEOFENCE_TASK,
      regions.map((r) => ({
        identifier: r.identifier,
        latitude: r.latitude,
        longitude: r.longitude,
        radius: r.radius,
        notifyOnEnter: true,
        notifyOnExit: true,
      })),
    );
    activeRegions = regions;
    recordEvent({ kind: 'notice', message: `monitoring ${regions.length} regions of ${REGION_RADIUS_M} m` });
  } catch (error) {
    recordEvent({ kind: 'error', message: `start failed: ${errorText(error)}` });
  }
  return currentRegionIds();
}

export async function stopSpike(): Promise<void> {
  try {
    if (await Location.hasStartedGeofencingAsync(GEOFENCE_TASK)) {
      await Location.stopGeofencingAsync(GEOFENCE_TASK);
    }
    activeRegions = [];
    recordEvent({ kind: 'notice', message: 'monitoring stopped; regions removed' });
  } catch (error) {
    recordEvent({ kind: 'error', message: `stop failed: ${errorText(error)}` });
  }
}

export async function isMonitoring(): Promise<boolean> {
  try {
    return await Location.hasStartedGeofencingAsync(GEOFENCE_TASK);
  } catch {
    return false;
  }
}

/** Distance in whole metres from the tester to each active region. No coordinates are returned. */
export async function distancesToActiveRegions(): Promise<{ identifier: string; metres: number }[]> {
  if (activeRegions.length === 0) return [];
  try {
    const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    return activeRegions.map((r) => ({
      identifier: r.identifier,
      metres: Math.round(distanceMetres(position.coords, r)),
    }));
  } catch (error) {
    recordEvent({ kind: 'error', message: `distance check failed: ${errorText(error)}` });
    return [];
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}
