import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';

import { recordEvent } from './eventLog';

/**
 * Background geofence task. Defined at MODULE SCOPE so that a relaunch for a geofence event (iOS can
 * relaunch the app after a normal termination) finds the task already registered.
 *
 * Each event is logged in memory and turned into a local notification. That notification is the
 * evidence that the event was handled while the app was not in the foreground.
 */

export const GEOFENCE_TASK = 'pingit-geofence-spike';

type GeofenceData = { eventType: Location.GeofencingEventType; region: Location.LocationRegion };

TaskManager.defineTask<GeofenceData>(GEOFENCE_TASK, async ({ data, error }: TaskManager.TaskManagerTaskBody<GeofenceData>) => {
  if (error) {
    recordEvent({ kind: 'error', message: `task error: ${error.message}` });
    return;
  }
  if (!data?.region) {
    recordEvent({ kind: 'error', message: 'task received no region' });
    return;
  }

  const kind = data.eventType === Location.GeofencingEventType.Enter ? 'enter' : 'exit';
  const regionId = data.region.identifier ?? 'unnamed-region';
  recordEvent({ kind, regionId });

  const permission = await Notifications.getPermissionsAsync();
  if (permission.status !== 'granted') {
    recordEvent({ kind: 'error', message: 'notification permission not granted; no notification shown' });
    return;
  }
  try {
    // The body names the region only. It never contains coordinates.
    await Notifications.scheduleNotificationAsync({
      content: { title: 'Geofence spike', body: `${kind === 'enter' ? 'Entered' : 'Left'} ${regionId}` },
      trigger: null,
    });
  } catch {
    recordEvent({ kind: 'error', message: 'notification could not be scheduled' });
  }
});
