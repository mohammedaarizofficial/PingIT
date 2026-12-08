import type { CandidatePlace } from '../../src/places/candidates';
import { diffRegions, reconcileGeofences, type GeofenceRegistrar, type NativeRegion, type ReconcileInput } from '../../src/geofence/reconcile';
import { loadStoredRegions, MAX_STORED_PLACES, readAppliedRegions } from '../../src/geofence/store';
import type { Db } from '../../src/storage/database';
import type { Reminder } from '../../src/types/reminders';
import { newDatabaseFile } from '../helpers/nodeSqlite';

// Synthetic Abu Dhabi fixture coordinates. Never device data.
const NOW = Date.parse('2026-12-08T10:00:00Z');
const CAPACITY = 20;

function location(id: string, overrides: Partial<Reminder> = {}): Reminder {
  return {
    id,
    title: `Reminder ${id}`,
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

function place(id: string, overrides: Partial<CandidatePlace> = {}): CandidatePlace {
  return {
    id,
    provider: 'fixture',
    providerPlaceId: `ad-${id}`,
    lat: 24.4755,
    lng: 54.358,
    name: null,
    categories: ['grocery_store'],
    coordsExpireAt: null,
    ...overrides,
  };
}

/** A fake OS registrar. It records every apply and can be told to fail or to report that monitoring is off. */
function fakeRegistrar(options: { monitoring?: boolean } = {}) {
  const state = { monitoring: options.monitoring ?? true, failNext: 0, applied: [] as NativeRegion[][] };
  const registrar: GeofenceRegistrar = {
    async isMonitoring() {
      return state.monitoring;
    },
    async apply(regions) {
      if (state.failNext > 0) {
        state.failNext -= 1;
        throw new Error('simulated native failure');
      }
      state.applied.push(regions.map((r) => ({ ...r })));
      state.monitoring = regions.length > 0;
    },
  };
  return { registrar, state };
}

type Fixture = Awaited<ReturnType<typeof newDatabaseFile>>;

describe('reconcileGeofences', () => {
  let fixture: Fixture;
  let db: Db;

  beforeEach(async () => {
    fixture = await newDatabaseFile();
    db = await fixture.open();
  });

  afterEach(() => {
    fixture.cleanup();
  });

  function run(overrides: Partial<ReconcileInput> & { registrar: GeofenceRegistrar | null }, reminders: Reminder[], freshPlaces?: CandidatePlace[]) {
    return reconcileGeofences(db, {
      reminders,
      scope: 'guest',
      nowMs: NOW,
      capacity: CAPACITY,
      freshPlaces,
      ...overrides,
    });
  }

  it('registers a new region once, with the place coordinates and the reminder radius, and reports the change', async () => {
    const { registrar, state } = fakeRegistrar({ monitoring: false });
    const result = await run({ registrar }, [location('r1', { radiusM: 150 })], [place('p1')]);

    expect(result).toMatchObject({ status: 'applied', planned: 1, added: 1, removed: 0, updated: 0 });
    expect(state.applied).toEqual([
      [{ identifier: 'pg:p1', latitude: 24.4755, longitude: 54.358, radius: 150 }],
    ]);
    expect(await readAppliedRegions(db)).toEqual([
      { identifier: 'pg:p1', latitude: 24.4755, longitude: 54.358, radius: 150 },
    ]);
  });

  it('does not touch the OS again when nothing changed (no churn)', async () => {
    const { registrar, state } = fakeRegistrar();
    await run({ registrar }, [location('r1')], [place('p1')]);
    const second = await run({ registrar }, [location('r1')], [place('p1')]);
    const third = await run({ registrar }, [location('r1')]);

    expect(second.status).toBe('unchanged');
    expect(third.status).toBe('unchanged');
    expect(state.applied).toHaveLength(1);
  });

  it('applies a radius change as an update', async () => {
    const { registrar, state } = fakeRegistrar();
    await run({ registrar }, [location('r1', { radiusM: 200 })], [place('p1')]);
    const result = await run({ registrar }, [location('r1', { radiusM: 120 })]);

    expect(result).toMatchObject({ status: 'applied', added: 0, removed: 0, updated: 1 });
    expect(state.applied.at(-1)).toEqual([{ identifier: 'pg:p1', latitude: 24.4755, longitude: 54.358, radius: 120 }]);
  });

  it.each<[string, Partial<Reminder>]>([
    ['completed', { status: 'completed', completed: true }],
    ['cancelled', { status: 'cancelled' }],
    ['snoozed', { snoozeUntil: '2026-12-08T12:00:00Z' }],
  ])('removes the region when the reminder is %s', async (_label, change) => {
    const { registrar, state } = fakeRegistrar();
    await run({ registrar }, [location('r1')], [place('p1')]);
    const result = await run({ registrar }, [location('r1', change)]);

    expect(result).toMatchObject({ status: 'applied', removed: 1 });
    expect(state.applied.at(-1)).toEqual([]);
    expect(await readAppliedRegions(db)).toEqual([]);
    // Not monitored, but the place stays in the pool with no reminder link.
    const stored = await loadStoredRegions(db);
    expect(stored.map((r) => [r.id, r.reminderIds])).toEqual([['pg:p1', []]]);
  });

  it('restores monitoring when a snooze expires, without a new discovery (the place stayed in the pool)', async () => {
    const { registrar, state } = fakeRegistrar();
    const snoozeUntil = '2026-12-08T11:00:00Z';
    // Snoozed at 10:00: nothing is monitored, but p1 is kept.
    await run({ registrar }, [location('r1', { snoozeUntil })], [place('p1')]);
    expect(state.applied).toEqual([]);
    expect((await loadStoredRegions(db)).map((r) => r.id)).toEqual(['pg:p1']);

    // Foreground at 12:00 with no fresh places: the snooze has passed and the region comes back from the pool.
    const later = Date.parse('2026-12-08T12:00:00Z');
    const result = await reconcileGeofences(db, {
      reminders: [location('r1', { snoozeUntil })],
      scope: 'guest',
      nowMs: later,
      capacity: CAPACITY,
      registrar,
    });
    expect(result).toMatchObject({ status: 'applied', planned: 1, added: 1 });
    expect(state.applied.at(-1)).toEqual([{ identifier: 'pg:p1', latitude: 24.4755, longitude: 54.358, radius: 200 }]);
  });

  it('keeps unlinked places in the pool, bounded by MAX_STORED_PLACES, evicting the least recently seen', async () => {
    const many = Array.from({ length: MAX_STORED_PLACES + 5 }, (_, i) => place(`q${String(i).padStart(3, '0')}`));
    // Discovered with no reminder wanting them: all are kept as pool entries, then bounded.
    await run({ registrar: null }, [], many);
    const stored = await loadStoredRegions(db);
    expect(stored.length).toBe(MAX_STORED_PLACES);
    expect(stored.every((r) => r.reminderIds.length === 0)).toBe(true);
  });

  it('removes the region when the reminder is deleted (no longer in the list)', async () => {
    const { registrar, state } = fakeRegistrar();
    await run({ registrar }, [location('r1')], [place('p1')]);
    const result = await run({ registrar }, []);

    expect(result).toMatchObject({ status: 'applied', removed: 1 });
    expect(state.applied.at(-1)).toEqual([]);
  });

  it('keeps a shared region for the remaining reminder when one of two is removed', async () => {
    const { registrar, state } = fakeRegistrar();
    await run({ registrar }, [location('r1'), location('r2')], [place('p1')]);
    const result = await run({ registrar }, [location('r2')]);

    expect(result).toMatchObject({ status: 'unchanged', removed: 0, planned: 1 });
    expect(state.applied).toHaveLength(1);
    const [stored] = await loadStoredRegions(db);
    expect(stored.reminderIds).toEqual(['r2']);
  });

  it('clears every region on sign-out (scope null), without any reminder', async () => {
    const { registrar, state } = fakeRegistrar();
    await run({ registrar }, [location('r1')], [place('p1')]);
    const result = await run({ registrar, scope: null }, [location('r1')]);

    expect(result).toMatchObject({ status: 'applied', planned: 0, removed: 1 });
    expect(state.applied.at(-1)).toEqual([]);
    // Sign-out clears the whole pool: it belongs to the scope.
    expect(await loadStoredRegions(db)).toEqual([]);
  });

  it('shares one region between reminders for the same place, with the smallest radius', async () => {
    const { registrar, state } = fakeRegistrar();
    await run({ registrar }, [location('r1', { radiusM: 300 }), location('r2', { radiusM: 150 })], [place('p1')]);

    expect(state.applied).toEqual([
      [{ identifier: 'pg:p1', latitude: 24.4755, longitude: 54.358, radius: 150 }],
    ]);
    const [stored] = await loadStoredRegions(db);
    expect(stored).toMatchObject({ radiusM: 150, reminderIds: ['r1', 'r2'] });
  });

  it('applies no more than the capacity and reports the overflow', async () => {
    const { registrar, state } = fakeRegistrar();
    const places = Array.from({ length: 25 }, (_, i) => place(`p${String(i).padStart(2, '0')}`));
    const reminders = places.map((p, i) => location(`r${String(i).padStart(2, '0')}`, { placeCategories: ['grocery_store'] }));
    const result = await run({ registrar, capacity: CAPACITY }, reminders, places);

    expect(result).toMatchObject({ status: 'applied', planned: 20, overflow: 5 });
    expect(state.applied.at(-1)).toHaveLength(20);
  });

  describe('partial registration failure', () => {
    it('leaves the applied record unchanged, keeps the desired state, and retries on the next reconcile', async () => {
      const { registrar, state } = fakeRegistrar();
      state.failNext = 1;

      const failed = await run({ registrar }, [location('r1')], [place('p1')]);
      expect(failed).toMatchObject({ status: 'failed', planned: 1, added: 1 });
      expect(state.applied).toEqual([]);
      expect(await readAppliedRegions(db)).toBeNull();
      // The intent is saved even though the OS did not take it.
      expect(await loadStoredRegions(db)).toHaveLength(1);

      const retried = await run({ registrar }, [location('r1')]);
      expect(retried).toMatchObject({ status: 'applied', added: 1 });
      expect(state.applied).toHaveLength(1);
      expect(await readAppliedRegions(db)).toEqual([
        { identifier: 'pg:p1', latitude: 24.4755, longitude: 54.358, radius: 200 },
      ]);
    });

    it('does not let a failed apply escape as an exception', async () => {
      const { registrar, state } = fakeRegistrar();
      state.failNext = 1;
      await expect(run({ registrar }, [location('r1')], [place('p1')])).resolves.toMatchObject({ status: 'failed' });
    });
  });

  describe('restart', () => {
    it('restores region state from the database and re-applies it when the OS is not monitoring', async () => {
      const first = fakeRegistrar();
      await run({ registrar: first.registrar }, [location('r1')], [place('p1')]);

      // Simulate an app restart: a new connection to the same file.
      const reopened = await fixture.open();
      db = reopened;
      const restart = fakeRegistrar({ monitoring: false });
      // No fresh places this time: the place must come from the persisted region.
      const result = await run({ registrar: restart.registrar }, [location('r1')]);

      expect(result).toMatchObject({ status: 'applied', planned: 1 });
      expect(restart.state.applied).toEqual([
        [{ identifier: 'pg:p1', latitude: 24.4755, longitude: 54.358, radius: 200 }],
      ]);
    });

    it('does not re-apply after a restart when the OS is still monitoring the same set', async () => {
      const first = fakeRegistrar();
      await run({ registrar: first.registrar }, [location('r1')], [place('p1')]);
      db = await fixture.open();
      const restart = fakeRegistrar({ monitoring: true });
      const result = await run({ registrar: restart.registrar }, [location('r1')]);

      expect(result.status).toBe('unchanged');
      expect(restart.state.applied).toEqual([]);
    });
  });

  it('saves the desired state but never calls the OS when no registrar is supplied', async () => {
    const result = await run({ registrar: null }, [location('r1')], [place('p1')]);
    expect(result).toMatchObject({ status: 'deferred', planned: 1, added: 1 });
    expect(await loadStoredRegions(db)).toHaveLength(1);
    expect(await readAppliedRegions(db)).toBeNull();
  });

  it('stores only place data and reminder ids, with no user coordinates', async () => {
    await run({ registrar: null }, [location('r1')], [place('p1')]);
    const columns = (await db.getAllAsync<{ name: string }>('PRAGMA table_info(geofence_regions)')).map((c) => c.name);
    expect(columns.sort()).toEqual(['categories', 'lat', 'lng', 'place_id', 'provider', 'radius_m', 'region_id', 'updated_at']);
    const links = (await db.getAllAsync<{ name: string }>('PRAGMA table_info(geofence_region_reminders)')).map((c) => c.name);
    expect(links.sort()).toEqual(['region_id', 'reminder_id']);
  });

  it('serialises concurrent reconciles: the OS is applied once, the second one sees no change', async () => {
    const { registrar, state } = fakeRegistrar();
    const [a, b] = await Promise.all([
      run({ registrar }, [location('r1')], [place('p1')]),
      run({ registrar }, [location('r1')], [place('p1')]),
    ]);
    expect([a.status, b.status].sort()).toEqual(['applied', 'unchanged']);
    expect(state.applied).toHaveLength(1);
  });
});

describe('diffRegions', () => {
  const a: NativeRegion = { identifier: 'pg:a', latitude: 1, longitude: 2, radius: 100 };
  const b: NativeRegion = { identifier: 'pg:b', latitude: 3, longitude: 4, radius: 100 };

  it('reports additions, removals and updates', () => {
    expect(diffRegions([a], [a, b])).toEqual({ added: 1, removed: 0, updated: 0, changed: true });
    expect(diffRegions([a, b], [a])).toEqual({ added: 0, removed: 1, updated: 0, changed: true });
    expect(diffRegions([a], [{ ...a, radius: 150 }])).toEqual({ added: 0, removed: 0, updated: 1, changed: true });
  });

  it('reports no change for identical sets', () => {
    expect(diffRegions([a, b], [a, b])).toEqual({ added: 0, removed: 0, updated: 0, changed: false });
  });
});
