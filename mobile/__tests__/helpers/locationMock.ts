/**
 * A controllable stand-in for the parts of expo-location that the geofence code uses. Tests set the permission, the
 * monitoring state and the position, then read the recorded calls. Nothing here touches a device.
 */
type Access = { status: 'granted' | 'denied' | 'undetermined'; canAskAgain: boolean };

export const locationState = {
  foreground: { status: 'granted', canAskAgain: true } as Access,
  background: { status: 'granted', canAskAgain: true } as Access,
  started: false,
  position: { latitude: 24.4539, longitude: 54.3773 } as { latitude: number; longitude: number } | null,
  startError: null as Error | null,
};

export const locationCalls = {
  start: [] as Array<{ task: string; regions: unknown[] }>,
  stop: [] as string[],
  requestedForeground: 0,
  requestedBackground: 0,
  positionReads: 0,
};

export function resetLocationMock(): void {
  locationState.foreground = { status: 'granted', canAskAgain: true };
  locationState.background = { status: 'granted', canAskAgain: true };
  locationState.started = false;
  locationState.position = { latitude: 24.4539, longitude: 54.3773 };
  locationState.startError = null;
  locationCalls.start = [];
  locationCalls.stop = [];
  locationCalls.requestedForeground = 0;
  locationCalls.requestedBackground = 0;
  locationCalls.positionReads = 0;
}

const response = (access: Access) => ({ status: access.status, granted: access.status === 'granted', canAskAgain: access.canAskAgain, expires: 'never' });

export const locationMock = {
  PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
  Accuracy: { Lowest: 1, Balanced: 3, High: 4 },
  GeofencingEventType: { Enter: 1, Exit: 2 },
  getForegroundPermissionsAsync: jest.fn(async () => response(locationState.foreground)),
  getBackgroundPermissionsAsync: jest.fn(async () => response(locationState.background)),
  requestForegroundPermissionsAsync: jest.fn(async () => {
    locationCalls.requestedForeground += 1;
    return response(locationState.foreground);
  }),
  requestBackgroundPermissionsAsync: jest.fn(async () => {
    locationCalls.requestedBackground += 1;
    return response(locationState.background);
  }),
  getCurrentPositionAsync: jest.fn(async () => {
    locationCalls.positionReads += 1;
    if (!locationState.position) throw new Error('no position');
    return { coords: { ...locationState.position }, timestamp: 0 };
  }),
  hasStartedGeofencingAsync: jest.fn(async () => locationState.started),
  startGeofencingAsync: jest.fn(async (task: string, regions: unknown[] = []) => {
    if (locationState.startError) throw locationState.startError;
    locationCalls.start.push({ task, regions: regions.map((r) => ({ ...(r as object) })) });
    locationState.started = regions.length > 0;
  }),
  stopGeofencingAsync: jest.fn(async (task: string) => {
    locationCalls.stop.push(task);
    locationState.started = false;
  }),
};
