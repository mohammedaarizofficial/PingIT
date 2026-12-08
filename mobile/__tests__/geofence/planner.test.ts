import type { CandidatePlace } from '../../src/places/candidates';
import {
  IOS_REGION_LIMIT,
  monitoringCapacity,
  planRegions,
  regionIdForPlace,
  SPIKE_RESERVED_REGIONS,
} from '../../src/geofence/planner';
import type { Reminder } from '../../src/types/reminders';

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

function place(id: string, categories: string[] = ['grocery_store'], overrides: Partial<CandidatePlace> = {}): CandidatePlace {
  return {
    id,
    provider: 'fixture',
    providerPlaceId: `ad-${id}`,
    // Abu Dhabi fixture area: fixed, synthetic coordinates.
    lat: 24.4755,
    lng: 54.358,
    name: null,
    categories,
    coordsExpireAt: null,
    ...overrides,
  };
}

function plan(reminders: Reminder[], places: CandidatePlace[], extra: Partial<Parameters<typeof planRegions>[0]> = {}) {
  return planRegions({ reminders, places, nowMs: NOW, capacity: CAPACITY, ...extra });
}

describe('one region per place', () => {
  it('monitors a place once even when several reminders use it, and records all of them', () => {
    const result = plan([location('r2'), location('r1')], [place('p1')]);
    expect(result.regions).toHaveLength(1);
    expect(result.regions[0]).toMatchObject({ id: 'pg:p1', placeId: 'p1', reminderIds: ['r1', 'r2'] });
  });

  it('creates separate regions for separate places', () => {
    const result = plan([location('r1')], [place('p1'), place('p2')]);
    expect(result.regions.map((r) => r.id)).toEqual(['pg:p1', 'pg:p2']);
  });

  it('keeps the place provider and coordinates on the region', () => {
    const result = plan([location('r1')], [place('p1', ['grocery_store'], { provider: 'fixture', lat: 24.1, lng: 54.2 })]);
    expect(result.regions[0]).toMatchObject({ provider: 'fixture', lat: 24.1, lng: 54.2, categories: ['grocery_store'] });
  });

  it('never produces duplicate region identifiers, even with duplicated input', () => {
    const result = plan(
      [location('r1'), location('r1'), location('r2')],
      [place('p1'), place('p1'), place('p2')],
    );
    const ids = result.regions.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(['pg:p1', 'pg:p2']);
  });
});

describe('radius policy', () => {
  it('uses the smallest requested radius when reminders for one place differ', () => {
    const result = plan(
      [location('r1', { radiusM: 500 }), location('r2', { radiusM: 150 }), location('r3', { radiusM: 300 })],
      [place('p1')],
    );
    expect(result.regions[0].radiusM).toBe(150);
    expect(result.regions[0].reminderIds).toEqual(['r1', 'r2', 'r3']);
  });

  it('keeps each place at its own radius', () => {
    const result = plan(
      [location('r1', { radiusM: 100, placeCategories: ['grocery_store'] }), location('r2', { radiusM: 400, placeCategories: ['pharmacy'] })],
      [place('p1', ['grocery_store']), place('p2', ['pharmacy'])],
    );
    expect(result.regions.map((r) => [r.id, r.radiusM])).toEqual([
      ['pg:p1', 100],
      ['pg:p2', 400],
    ]);
  });
});

describe('what is monitored', () => {
  it('excludes completed, cancelled, inactive and snoozed reminders', () => {
    const result = plan(
      [
        location('active'),
        location('done', { status: 'completed', completed: true }),
        location('cancelled', { status: 'cancelled' }),
        location('snoozed', { snoozeUntil: '2026-12-08T12:00:00Z' }),
      ],
      [place('p1')],
    );
    expect(result.regions[0].reminderIds).toEqual(['active']);
  });

  it('produces no region when every matching reminder is excluded', () => {
    const result = plan([location('done', { status: 'completed', completed: true })], [place('p1')]);
    expect(result.regions).toEqual([]);
  });

  it('never turns a time reminder into a region', () => {
    const timed: Reminder = {
      id: 't1',
      title: 'Time',
      description: '',
      dueAt: '2026-12-09T09:00',
      completed: false,
      source: 'user',
      triggerType: 'time',
      status: 'active',
      lockVersion: 1,
    };
    expect(plan([timed], [place('p1')]).regions).toEqual([]);
  });

  it('creates no region for a place that shares no category with a reminder', () => {
    expect(plan([location('r1', { placeCategories: ['pharmacy'] })], [place('p1', ['grocery_store'])]).regions).toEqual([]);
  });
});

describe('identifiers', () => {
  it('uses the stable form pg:<placeId>', () => {
    expect(regionIdForPlace('abc-123_X')).toBe('pg:abc-123_X');
  });

  it('excludes, rather than truncates, a place whose id cannot be an identifier', () => {
    const longId = 'x'.repeat(61);
    const badChars = 'has space';
    const result = plan(
      [location('r1')],
      [place(longId), place(badChars), place('ok')],
    );
    expect(result.regions.map((r) => r.id)).toEqual(['pg:ok']);
    expect(result.invalid).toBe(2);
    expect(regionIdForPlace(longId)).toBeNull();
    expect(regionIdForPlace('x'.repeat(60))).toBe(`pg:${'x'.repeat(60)}`);
  });

  it('excludes a place with invalid coordinates and counts it', () => {
    const result = plan([location('r1')], [place('p1', ['grocery_store'], { lat: 95 }), place('p2')]);
    expect(result.regions.map((r) => r.id)).toEqual(['pg:p2']);
    expect(result.invalid).toBe(1);
  });
});

describe('capacity', () => {
  const manyPlaces = Array.from({ length: 25 }, (_, i) => place(`p${String(i).padStart(2, '0')}`));
  const manyReminders = Array.from({ length: 25 }, (_, i) => location(`r${String(i).padStart(2, '0')}`));

  it('never plans more regions than the capacity, and reports the overflow', () => {
    const result = plan(manyReminders, manyPlaces);
    expect(result.regions).toHaveLength(CAPACITY);
    expect(result.overflow).toBe(5);
  });

  it('never exceeds the iOS limit of 20 even when asked for more', () => {
    const result = plan(manyReminders, manyPlaces, { capacity: 1000 });
    expect(result.regions.length).toBeLessThanOrEqual(IOS_REGION_LIMIT);
  });

  it('plans nothing with zero or negative capacity', () => {
    expect(plan([location('r1')], [place('p1')], { capacity: 0 }).regions).toEqual([]);
    expect(plan([location('r1')], [place('p1')], { capacity: -4 }).regions).toEqual([]);
  });

  it('is deterministic: the same inputs in any order give the same selection', () => {
    const first = plan(manyReminders, manyPlaces);
    const shuffledReminders = [...manyReminders].reverse();
    const shuffledPlaces = [...manyPlaces].reverse();
    expect(plan(shuffledReminders, shuffledPlaces)).toEqual(first);
  });

  it('prefers the places that serve more reminders', () => {
    // p-many and p-other each serve three reminders; p-single serves two. With room for one, the ranking takes
    // the first of the three-reminder places by id (p-many), not the two-reminder place.
    const reminders = [
      location('a', { placeCategories: ['grocery_store', 'pharmacy'] }),
      location('b', { placeCategories: ['grocery_store'] }),
      location('c', { placeCategories: ['grocery_store'] }),
      location('d', { placeCategories: ['pharmacy'] }),
    ];
    const places = [place('p-many', ['grocery_store']), place('p-single', ['pharmacy']), place('p-other', ['grocery_store'])];
    const result = plan(reminders, places, { capacity: 1 });
    expect(result.regions.map((r) => r.id)).toEqual(['pg:p-many']);
  });

  it('keeps an already-monitored region over an equal new one (no churn at the limit)', () => {
    const places = [place('aaa'), place('zzz')];
    const reminders = [location('r1')];
    // Both serve one reminder. Without history, 'aaa' wins the tie. With 'zzz' already monitored, it is kept.
    expect(plan(reminders, places, { capacity: 1 }).regions[0].id).toBe('pg:aaa');
    expect(plan(reminders, places, { capacity: 1, previousRegionIds: new Set(['pg:zzz']) }).regions[0].id).toBe('pg:zzz');
  });

  it('reserves spike slots only while the spike is enabled', () => {
    expect(monitoringCapacity(false)).toBe(IOS_REGION_LIMIT);
    expect(monitoringCapacity(true)).toBe(IOS_REGION_LIMIT - SPIKE_RESERVED_REGIONS);
  });
});
