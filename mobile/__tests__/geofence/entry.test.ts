import type { CandidatePlace } from '../../src/places/candidates';
import { clearDiagnostics, getDiagnostics } from '../../src/geofence/diagnostics';
import { handleRegionEntry } from '../../src/geofence/entry';
import { reconcileGeofences } from '../../src/geofence/reconcile';
import { writeActiveScope } from '../../src/geofence/store';
import type { Reminder } from '../../src/types/reminders';
import { newDatabaseFile } from '../helpers/nodeSqlite';

const NOW = Date.parse('2026-12-08T10:00:00Z');

function location(id: string, overrides: Partial<Reminder> = {}): Reminder {
  return {
    id,
    title: `Title ${id}`,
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

function place(id: string): CandidatePlace {
  return {
    id,
    provider: 'fixture',
    providerPlaceId: `ad-${id}`,
    lat: 24.4755,
    lng: 54.358,
    name: null,
    categories: ['grocery_store'],
    coordsExpireAt: null,
  };
}

type Fixture = Awaited<ReturnType<typeof newDatabaseFile>>;

describe('handleRegionEntry', () => {
  let fixture: Fixture;
  let db: Awaited<ReturnType<Fixture['open']>>;
  let notify: jest.Mock;

  /** Plans region pg:p1 for the given reminders in scope `guest`, with no OS registration. */
  async function plan(reminders: Reminder[], scope: string | null = 'guest') {
    await reconcileGeofences(db, {
      reminders,
      scope,
      nowMs: NOW,
      capacity: 20,
      freshPlaces: [place('p1')],
      registrar: null,
    });
  }

  beforeEach(async () => {
    fixture = await newDatabaseFile();
    db = await fixture.open();
    notify = jest.fn(async () => ({ status: 'delivered', notificationId: 'n' }));
    clearDiagnostics();
  });

  afterEach(() => {
    fixture.cleanup();
  });

  function entry(regionId: string, reminders: Reminder[]) {
    return handleRegionEntry(regionId, {
      getDb: async () => db,
      loadReminders: async () => reminders,
      notify: notify as never,
      now: () => NOW,
    });
  }

  it('delivers once per eligible reminder linked to the region, with the place id and the scope', async () => {
    const reminders = [location('r1'), location('r2')];
    await plan(reminders);
    const outcome = await entry('pg:p1', reminders);

    expect(outcome).toMatchObject({ status: 'delivered', delivered: 2, skipped: 0 });
    expect(notify).toHaveBeenCalledWith('r1', 'p1', { reminders, scope: 'guest' });
    expect(notify).toHaveBeenCalledWith('r2', 'p1', { reminders, scope: 'guest' });
  });

  it('re-checks each reminder at event time: completed, cancelled and snoozed are not delivered', async () => {
    const planned = [location('done'), location('cancelled'), location('snoozed'), location('ok')];
    await plan(planned);
    // The reminders have changed since planning. The entry reads them again.
    const current = [
      location('done', { status: 'completed', completed: true }),
      location('cancelled', { status: 'cancelled' }),
      location('snoozed', { snoozeUntil: '2026-12-08T12:00:00Z' }),
      location('ok'),
    ];
    const outcome = await entry('pg:p1', current);

    expect(outcome).toMatchObject({ status: 'delivered', delivered: 1, skipped: 3 });
    expect(notify.mock.calls.map((c) => c[0])).toEqual(['ok']);
  });

  it('skips a reminder that no longer exists in the scope (deleted or another account)', async () => {
    await plan([location('r1'), location('r2')]);
    const outcome = await entry('pg:p1', [location('r2')]);
    expect(outcome).toMatchObject({ status: 'delivered', delivered: 1, skipped: 1 });
    expect(notify.mock.calls.map((c) => c[0])).toEqual(['r2']);
  });

  it('skips a reminder whose categories no longer match the region', async () => {
    await plan([location('r1')]);
    const outcome = await entry('pg:p1', [location('r1', { placeCategories: ['pharmacy'] })]);
    expect(outcome).toMatchObject({ status: 'no-match', delivered: 0 });
    expect(notify).not.toHaveBeenCalled();
  });

  it('treats an unknown (obsolete) region as no error: nothing is delivered and a code is recorded', async () => {
    await plan([location('r1')]);
    const outcome = await entry('pg:not-planned', [location('r1')]);
    expect(outcome.status).toBe('unknown-region');
    expect(notify).not.toHaveBeenCalled();
    expect(getDiagnostics().map((e) => e.code)).toEqual(['unknown-region']);
  });

  it('delivers nothing when no account scope is active', async () => {
    await plan([location('r1')]);
    // A null scope clears the regions on the next reconcile, so only the stored scope marker is changed here.
    await writeActiveScope(db, null);
    const outcome = await entry('pg:p1', [location('r1')]);
    expect(outcome.status).toBe('no-scope');
    expect(notify).not.toHaveBeenCalled();
  });

  it('reports no-match when the notification handler declines every reminder (cooldown or permission)', async () => {
    notify.mockResolvedValue({ status: 'skipped', reason: 'cooldown' });
    await plan([location('r1')]);
    const outcome = await entry('pg:p1', [location('r1')]);
    expect(outcome).toMatchObject({ status: 'no-match', delivered: 0, skipped: 1 });
    expect(getDiagnostics().map((e) => e.code)).toEqual(['nothing-delivered']);
  });

  it('records no coordinates in diagnostics', async () => {
    await plan([location('r1')]);
    await entry('pg:missing', [location('r1')]);
    expect(JSON.stringify(getDiagnostics())).not.toMatch(/24\.4755|54\.358/);
  });
});
