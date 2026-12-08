import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';

import { recordDiagnostic } from './diagnostics';
import { handleRegionEntry } from './entry';
import { PRODUCTION_GEOFENCE_TASK } from './constants';

/**
 * The production background geofence task. It is defined at MODULE SCOPE and imported unconditionally from the root
 * layout, so an iOS relaunch for a region event finds it defined before any React component mounts. It is not gated
 * by EXPO_PUBLIC_GEOFENCE_SPIKE, and it never touches the spike's task.
 *
 * Only entry events deliver reminders (MVP). Exit events are ignored. Errors are recorded as codes and never thrown
 * into the OS. The payload carries region identifiers only: no coordinates are read or logged.
 */

type GeofenceTaskData = {
  eventType: Location.GeofencingEventType;
  region: Location.LocationRegion;
};

TaskManager.defineTask<GeofenceTaskData>(PRODUCTION_GEOFENCE_TASK, async ({ data, error }) => {
  if (error) {
    recordDiagnostic('task-error');
    return;
  }
  const regionId = data?.region?.identifier;
  if (!regionId) {
    recordDiagnostic('no-region-id');
    return;
  }
  if (data.eventType !== Location.GeofencingEventType.Enter) return;
  try {
    await handleRegionEntry(regionId);
  } catch {
    recordDiagnostic('entry-failed');
  }
});
