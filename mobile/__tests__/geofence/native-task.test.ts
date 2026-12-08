import { PRODUCTION_GEOFENCE_TASK, MIN_NATIVE_RADIUS_M } from '../../src/geofence/constants';
import { clearDiagnostics, getDiagnostics } from '../../src/geofence/diagnostics';
import { createNativeRegistrar, LocationAccessRequiredError, toLocationRegion } from '../../src/geofence/native';
import { handleRegionEntry } from '../../src/geofence/entry';
import { locationCalls, locationMock, locationState, resetLocationMock } from '../helpers/locationMock';
import { taskHandlers, taskManagerMock } from '../helpers/taskManagerMock';

jest.mock('expo-location', () => require('../helpers/locationMock').locationMock);
jest.mock('expo-task-manager', () => require('../helpers/taskManagerMock').taskManagerMock);
jest.mock('../../src/geofence/entry', () => ({ handleRegionEntry: jest.fn(async () => ({ status: 'delivered' })) }));

// Importing the task module defines the task, as the root layout does at bundle load.
require('../../src/geofence/task');

const entry = jest.requireMock('../../src/geofence/entry').handleRegionEntry as jest.Mock;
const run = (body: unknown) => taskHandlers.get(PRODUCTION_GEOFENCE_TASK)!(body as never);

describe('production geofence task', () => {
  beforeEach(() => {
    resetLocationMock();
    clearDiagnostics();
    entry.mockClear();
  });

  it('is defined under its own identifier, not the spike task', () => {
    expect(taskManagerMock.defineTask).toHaveBeenCalledWith(PRODUCTION_GEOFENCE_TASK, expect.any(Function));
    expect(PRODUCTION_GEOFENCE_TASK).toBe('pingit-location-reminders');
    expect(PRODUCTION_GEOFENCE_TASK).not.toBe('pingit-geofence-spike');
  });

  it('routes an entry event to the entry handler with the region identifier only', async () => {
    await run({ data: { eventType: locationMock.GeofencingEventType.Enter, region: { identifier: 'pg:p1' } } });
    expect(entry).toHaveBeenCalledTimes(1);
    expect(entry).toHaveBeenCalledWith('pg:p1');
  });

  it('ignores exit events: no reminder is delivered on exit', async () => {
    await run({ data: { eventType: locationMock.GeofencingEventType.Exit, region: { identifier: 'pg:p1' } } });
    expect(entry).not.toHaveBeenCalled();
  });

  it('records a task error as a code and does not throw', async () => {
    await expect(run({ error: new Error('boom'), data: undefined })).resolves.toBeUndefined();
    expect(entry).not.toHaveBeenCalled();
    expect(getDiagnostics().map((e) => e.code)).toEqual(['task-error']);
  });

  it('records a missing region identifier and does nothing else', async () => {
    await run({ data: { eventType: locationMock.GeofencingEventType.Enter, region: {} } });
    expect(entry).not.toHaveBeenCalled();
    expect(getDiagnostics().map((e) => e.code)).toEqual(['no-region-id']);
  });

  it('swallows an entry failure into a code, so the OS never sees an exception', async () => {
    entry.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(
      run({ data: { eventType: locationMock.GeofencingEventType.Enter, region: { identifier: 'pg:p1' } } }),
    ).resolves.toBeUndefined();
    expect(getDiagnostics().map((e) => e.code)).toEqual(['entry-failed']);
  });

  it('does not record coordinates in diagnostics', async () => {
    entry.mockRejectedValueOnce(new Error('24.4539 54.3773'));
    await run({ data: { eventType: locationMock.GeofencingEventType.Enter, region: { identifier: 'pg:p1' } } });
    expect(JSON.stringify(getDiagnostics())).not.toContain('24.4539');
  });
});

describe('native registrar', () => {
  const region = (radius: number) => ({ identifier: 'pg:p1', latitude: 24.4755, longitude: 54.358, radius });

  beforeEach(() => {
    resetLocationMock();
    clearDiagnostics();
  });

  it('starts the production task with enter-only regions and the requested radius', async () => {
    await createNativeRegistrar().apply([region(200)]);
    expect(locationCalls.start).toEqual([
      {
        task: PRODUCTION_GEOFENCE_TASK,
        regions: [
          { identifier: 'pg:p1', latitude: 24.4755, longitude: 54.358, radius: 200, notifyOnEnter: true, notifyOnExit: false },
        ],
      },
    ]);
  });

  it('raises a radius below the native floor and never lowers one', () => {
    expect(MIN_NATIVE_RADIUS_M).toBe(100);
    expect(toLocationRegion(region(50)).radius).toBe(100);
    expect(toLocationRegion(region(200)).radius).toBe(200);
    expect(toLocationRegion(region(5000)).radius).toBe(5000);
  });

  it('refuses to monitor without background ("Always") access, and does not call the OS', async () => {
    locationState.background = { status: 'denied', canAskAgain: false };
    await expect(createNativeRegistrar().apply([region(200)])).rejects.toBeInstanceOf(LocationAccessRequiredError);
    expect(locationCalls.start).toEqual([]);
  });

  it('stops the task when the set is empty and it is running, and does nothing when it is not', async () => {
    const registrar = createNativeRegistrar();
    await registrar.apply([]);
    expect(locationCalls.stop).toEqual([]);

    locationState.started = true;
    await registrar.apply([]);
    expect(locationCalls.stop).toEqual([PRODUCTION_GEOFENCE_TASK]);
  });

  it('rejects when the OS call fails, so the caller can keep the previous applied record', async () => {
    locationState.startError = new Error('os refused');
    await expect(createNativeRegistrar().apply([region(200)])).rejects.toThrow('os refused');
  });

  it('reports not monitoring when the OS status cannot be read', async () => {
    locationMock.hasStartedGeofencingAsync.mockRejectedValueOnce(new Error('unavailable'));
    await expect(createNativeRegistrar().isMonitoring()).resolves.toBe(false);
  });

  it('reports the running state of the production task', async () => {
    locationState.started = true;
    await expect(createNativeRegistrar().isMonitoring()).resolves.toBe(true);
  });
});
