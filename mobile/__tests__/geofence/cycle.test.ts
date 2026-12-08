import { ApiError } from '../../src/services/http';
import { runGeofenceCycle, type CycleInput } from '../../src/geofence/cycle';
import { PRODUCTION_GEOFENCE_TASK } from '../../src/geofence/constants';
import { resetDiscoveryThrottle, DISCOVERY_INTERVAL_MS } from '../../src/geofence/discovery';
import { loadStoredRegions, readAppliedRegions, readCoverage } from '../../src/geofence/store';
import { getDatabase } from '../../src/storage/database';
import type { Reminder } from '../../src/types/reminders';
import { locationCalls, locationState, resetLocationMock } from '../helpers/locationMock';
import { taskHandlers } from '../helpers/taskManagerMock';
import { newDatabaseFile } from '../helpers/nodeSqlite';

jest.mock('expo-location', () => require('../helpers/locationMock').locationMock);
jest.mock('expo-task-manager', () => require('../helpers/taskManagerMock').taskManagerMock);
jest.mock('../../src/storage/database', () => ({
  ...jest.requireActual('../../src/storage/database'),
  getDatabase: jest.fn(),
}));

const getDatabaseMock = getDatabase as unknown as jest.Mock;

function location(id: string, overrides: Partial<Reminder> = {}): Reminder {
  return {
    id,
    title: id,
    description: '',
    dueAt: null,
    completed: false,
    source: 'user',
    triggerType: 'location',
    placeCategories: ['grocery_store'],
    radiusM: 200,
    status: 'active',
    snoozeUntil: null,
    completedAt: null,
    lockVersion: 1,
    ...overrides,
  };
}

const PLACE_JSON = {
  id: 'p1',
  provider: 'fixture',
  provider_place_id: 'ad-p1',
  lat: 24.4755,
  lng: 54.358,
  name: 'PingIT Demo Grocery',
  categories: ['grocery_store'],
  coords_expire_at: null,
};

/** The candidate API, echoing the requested areas. The first area carries the place. */
function api(options: { complete?: boolean; fail?: boolean; places?: unknown[] } = {}) {
  const bodies: unknown[] = [];
  const request = jest.fn(async (_path: string, init?: { body?: unknown }) => {
    if (options.fail) throw new ApiError('network', 'offline');
    bodies.push(init?.body);
    const body = init?.body as { areas: string[] };
    return {
      areas: body.areas.map((area, index) => ({
        area,
        status: options.complete === false && index === 0 ? 'pending' : 'fresh',
        places: index === 0 ? (options.places ?? [PLACE_JSON]) : [],
      })),
    };
  });
  return { request: request as never, bodies, calls: request };
}

type Fixture = Awaited<ReturnType<typeof newDatabaseFile>>;

describe('runGeofenceCycle', () => {
  let fixture: Fixture;
  let db: Awaited<ReturnType<Fixture['open']>>;

  beforeEach(async () => {
    fixture = await newDatabaseFile();
    db = await fixture.open();
    getDatabaseMock.mockResolvedValue(db);
    resetLocationMock();
    resetDiscoveryThrottle();
    // The app defines the production task at bundle load (root layout). Register it the same way here.
    taskHandlers.set(PRODUCTION_GEOFENCE_TASK, async () => undefined);
  });

  afterEach(() => {
    fixture.cleanup();
  });

  function cycle(input: Partial<CycleInput> & { request: never }) {
    return runGeofenceCycle({ reminders: [location('r1')], scope: 'user-1', ...input });
  }

  it('discovers places in the foreground, then monitors them with enter-only regions', async () => {
    const service = api();
    const result = await cycle({ request: service.request });

    expect(result).toMatchObject({ status: 'applied', planned: 1 });
    expect(locationCalls.start).toHaveLength(1);
    expect(locationCalls.start[0].task).toBe(PRODUCTION_GEOFENCE_TASK);
    expect(locationCalls.start[0].regions).toEqual([
      { identifier: 'pg:p1', latitude: 24.4755, longitude: 54.358, radius: 200, notifyOnEnter: true, notifyOnExit: false },
    ]);
    expect(await readCoverage(db)).toMatchObject({ total: 1, uncovered: 0, discovery: 'complete' });
  });

  it('sends no raw coordinates to the backend during discovery', async () => {
    const service = api();
    await cycle({ request: service.request });
    const wire = JSON.stringify(service.bodies);
    expect(wire).not.toContain(String(locationState.position!.latitude));
    expect(wire).not.toContain(String(locationState.position!.longitude));
    expect(Object.keys(service.bodies[0] as object).sort()).toEqual(['areas', 'place_categories']);
  });

  it('without background access: stops the OS set, keeps the desired state, and records nothing as applied', async () => {
    await cycle({ request: api().request });
    expect(locationCalls.start).toHaveLength(1);
    locationState.started = true;

    locationState.background = { status: 'denied', canAskAgain: false };
    const result = await cycle({ request: api().request });

    expect(result?.status).toBe('deferred');
    expect(locationCalls.stop).toEqual([PRODUCTION_GEOFENCE_TASK]);
    expect(locationCalls.start).toHaveLength(1);
    expect(await loadStoredRegions(db)).toHaveLength(1);
  });

  it('never requests location for a user who has no location reminders', async () => {
    const service = api();
    const result = await cycle({ reminders: [], request: service.request });
    expect(result?.status).toBe('unchanged');
    expect(service.calls).not.toHaveBeenCalled();
    expect(locationCalls.positionReads).toBe(0);
    expect(locationCalls.start).toEqual([]);
  });

  it('does not read the position or call the backend without foreground access', async () => {
    locationState.foreground = { status: 'denied', canAskAgain: false };
    locationState.background = { status: 'denied', canAskAgain: false };
    const service = api();
    await cycle({ request: service.request });
    expect(service.calls).not.toHaveBeenCalled();
    expect(locationCalls.positionReads).toBe(0);
  });

  it('when access is revoked, stops monitoring, and resumes once access is granted again', async () => {
    await cycle({ request: api().request });
    expect(locationState.started).toBe(true);

    locationState.background = { status: 'denied', canAskAgain: false };
    await cycle({ request: api().request });
    expect(locationCalls.stop).toEqual([PRODUCTION_GEOFENCE_TASK]);
    expect(locationState.started).toBe(false);

    locationState.background = { status: 'granted', canAskAgain: true };
    const restored = await cycle({ request: api().request });
    expect(restored?.status).toBe('applied');
    expect(locationCalls.start).toHaveLength(2);
  });

  it('a discovery failure never removes a working region set', async () => {
    await cycle({ request: api().request });
    expect(locationCalls.start).toHaveLength(1);

    // A new category set forces a discovery, which fails. The region already monitored must stay.
    const failing = api({ fail: true });
    const result = await cycle({
      reminders: [location('r1', { placeCategories: ['grocery_store', 'pharmacy'] })],
      request: failing.request,
    });
    expect(failing.calls).toHaveBeenCalled();
    expect(result).toMatchObject({ status: 'unchanged', removed: 0, planned: 1 });
    expect(locationCalls.start).toHaveLength(1);
    expect(await readAppliedRegions(db)).toEqual([
      { identifier: 'pg:p1', latitude: 24.4755, longitude: 54.358, radius: 200 },
    ]);
    expect(await readCoverage(db)).toMatchObject({ discovery: 'failed' });
  });

  it('records a partial discovery as partial, adds its places, and does not treat them as exhaustive', async () => {
    const result = await cycle({ request: api({ complete: false }).request });
    expect(result?.status).toBe('applied');
    expect(await readCoverage(db)).toMatchObject({ discovery: 'partial' });
  });

  it('signing out stops the OS set and clears the regions', async () => {
    await cycle({ request: api().request });
    expect(locationState.started).toBe(true);

    const result = await cycle({ scope: null, request: api().request });
    expect(result).toMatchObject({ status: 'applied', planned: 0, removed: 1 });
    expect(locationCalls.stop).toEqual([PRODUCTION_GEOFENCE_TASK]);
    expect(await loadStoredRegions(db)).toEqual([]);
    expect(await readAppliedRegions(db)).toEqual([]);
  });

  it('sign-out with nothing monitored does not call the OS at all', async () => {
    await cycle({ scope: null, request: api().request });
    expect(locationCalls.stop).toEqual([]);
    expect(locationCalls.start).toEqual([]);
  });

  it('after a snooze expires in the foreground, monitoring is restored with no reminder change', async () => {
    const snoozeUntil = '2026-12-08T11:00:00Z';
    const snoozed = [location('r1', { snoozeUntil })];
    const realNow = Date.now;
    try {
      Date.now = () => Date.parse('2026-12-08T10:00:00Z');
      await cycle({ reminders: snoozed, request: api().request });
      expect(locationCalls.start).toHaveLength(0);

      // Foreground an hour later. The discovery is throttled, so the stored place is what brings the region back.
      Date.now = () => Date.parse('2026-12-08T10:00:00Z') + DISCOVERY_INTERVAL_MS * 4;
      const restored = await cycle({ reminders: snoozed, request: api().request });
      expect(restored?.status).toBe('applied');
      expect(locationCalls.start).toHaveLength(1);
      expect(locationCalls.start[0].regions).toEqual([expect.objectContaining({ identifier: 'pg:p1' })]);
    } finally {
      Date.now = realNow;
    }
  });

  it('a reminder with no candidate places is reported as uncovered, never as monitored', async () => {
    const result = await cycle({ request: api({ places: [] }).request });
    expect(result).toMatchObject({ planned: 0, uncovered: 1 });
    expect(await readCoverage(db)).toMatchObject({ total: 1, uncovered: 1 });
    expect(locationCalls.start).toEqual([]);
  });

  it('repeated cycles with no change make no native calls (no churn)', async () => {
    await cycle({ request: api().request });
    await cycle({ request: api().request });
    await cycle({ request: api().request });
    expect(locationCalls.start).toHaveLength(1);
    expect(locationCalls.stop).toEqual([]);
  });
});
