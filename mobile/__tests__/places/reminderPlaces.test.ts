import type { CandidatePlace } from '../../src/places/candidates';
import { DEFAULT_REMINDER_RADIUS_M, isMonitorableLocationReminder, matchReminderPlaces } from '../../src/places/reminderPlaces';
import type { Reminder } from '../../src/types/reminders';

const NOW = Date.parse('2026-12-08T10:00:00Z');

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

function time(id: string): Reminder {
  return {
    id,
    title: `Time ${id}`,
    description: '',
    dueAt: '2026-12-09T09:00',
    completed: false,
    source: 'user',
    triggerType: 'time',
    status: 'active',
    lockVersion: 1,
  };
}

function place(id: string, categories: string[], overrides: Partial<CandidatePlace> = {}): CandidatePlace {
  return {
    id,
    provider: 'fixture',
    providerPlaceId: `ad-${id}`,
    lat: 24.4755,
    lng: 54.358,
    name: `Demo ${id}`,
    categories,
    coordsExpireAt: null,
    ...overrides,
  };
}

describe('isMonitorableLocationReminder', () => {
  it('accepts an active, uncompleted location reminder', () => {
    expect(isMonitorableLocationReminder(location('r1'), NOW)).toBe(true);
  });

  it('rejects time reminders', () => {
    expect(isMonitorableLocationReminder(time('t1'), NOW)).toBe(false);
  });

  it('rejects completed and cancelled reminders', () => {
    expect(isMonitorableLocationReminder(location('r1', { status: 'completed', completed: true }), NOW)).toBe(false);
    expect(isMonitorableLocationReminder(location('r1', { status: 'cancelled' }), NOW)).toBe(false);
    expect(isMonitorableLocationReminder(location('r1', { completed: true }), NOW)).toBe(false);
  });

  it('rejects a reminder with no status (local-only data is never monitored)', () => {
    expect(isMonitorableLocationReminder(location('r1', { status: undefined }), NOW)).toBe(false);
  });

  it('respects snooze_until: excluded while snoozed, included once it has passed', () => {
    expect(isMonitorableLocationReminder(location('r1', { snoozeUntil: '2026-12-08T11:00:00Z' }), NOW)).toBe(false);
    expect(isMonitorableLocationReminder(location('r1', { snoozeUntil: '2026-12-08T09:00:00Z' }), NOW)).toBe(true);
    expect(isMonitorableLocationReminder(location('r1', { snoozeUntil: '2026-12-08T10:00:00Z' }), NOW)).toBe(true);
  });

  it('fails closed on a snooze value it cannot parse', () => {
    expect(isMonitorableLocationReminder(location('r1', { snoozeUntil: 'not-a-time' }), NOW)).toBe(false);
  });
});

describe('matchReminderPlaces', () => {
  it('pairs a reminder with each place that shares a category, with radius and coordinates', () => {
    const links = matchReminderPlaces({
      reminders: [location('r1', { radiusM: 300 })],
      places: [place('p1', ['grocery_store']), place('p2', ['pharmacy'])],
      nowMs: NOW,
    });
    expect(links).toEqual([
      {
        reminderId: 'r1',
        placeId: 'p1',
        placeLat: 24.4755,
        placeLng: 54.358,
        placeCategories: ['grocery_store'],
        radiusM: 300,
      },
    ]);
  });

  it('matches a place that has several categories when any one of them is wanted', () => {
    const links = matchReminderPlaces({
      reminders: [location('r1', { placeCategories: ['cafe'] })],
      places: [place('p1', ['restaurant', 'cafe'])],
      nowMs: NOW,
    });
    expect(links.map((l) => [l.reminderId, l.placeId])).toEqual([['r1', 'p1']]);
    expect(links[0].placeCategories).toEqual(['restaurant', 'cafe']);
  });

  it('uses the backend default radius when a reminder has none', () => {
    const links = matchReminderPlaces({
      reminders: [location('r1', { radiusM: undefined })],
      places: [place('p1', ['grocery_store'])],
      nowMs: NOW,
    });
    expect(links[0].radiusM).toBe(DEFAULT_REMINDER_RADIUS_M);
    expect(DEFAULT_REMINDER_RADIUS_M).toBe(200);
  });

  it('keeps every association when several reminders match the same place', () => {
    const links = matchReminderPlaces({
      reminders: [location('r2'), location('r1', { radiusM: 150 })],
      places: [place('p1', ['grocery_store'])],
      nowMs: NOW,
    });
    expect(links.map((l) => [l.reminderId, l.placeId, l.radiusM])).toEqual([
      ['r1', 'p1', 150],
      ['r2', 'p1', 200],
    ]);
  });

  it('filters out inactive, completed, cancelled, snoozed and time reminders', () => {
    const links = matchReminderPlaces({
      reminders: [
        location('active'),
        location('done', { status: 'completed', completed: true }),
        location('cancelled', { status: 'cancelled' }),
        location('snoozed', { snoozeUntil: '2026-12-08T12:00:00Z' }),
        time('timed'),
      ],
      places: [place('p1', ['grocery_store'])],
      nowMs: NOW,
    });
    expect(links.map((l) => l.reminderId)).toEqual(['active']);
  });

  it('produces no link for a reminder with no categories', () => {
    expect(
      matchReminderPlaces({
        reminders: [location('r1', { placeCategories: [] }), location('r2', { placeCategories: undefined })],
        places: [place('p1', ['grocery_store'])],
        nowMs: NOW,
      }),
    ).toEqual([]);
  });

  it('does not create duplicate reminder/place pairs from repeated input', () => {
    const links = matchReminderPlaces({
      reminders: [location('r1'), location('r1')],
      places: [place('p1', ['grocery_store']), place('p1', ['grocery_store'])],
      nowMs: NOW,
    });
    expect(links.map((l) => [l.reminderId, l.placeId])).toEqual([['r1', 'p1']]);
  });

  it('returns the same links regardless of input order (deterministic)', () => {
    const reminders = [location('b'), location('a')];
    const places = [place('z', ['grocery_store']), place('m', ['grocery_store'])];
    const first = matchReminderPlaces({ reminders, places, nowMs: NOW });
    const second = matchReminderPlaces({ reminders: [...reminders].reverse(), places: [...places].reverse(), nowMs: NOW });
    expect(second).toEqual(first);
    expect(first.map((l) => `${l.reminderId}/${l.placeId}`)).toEqual(['a/m', 'a/z', 'b/m', 'b/z']);
  });

  it('returns an empty list when nothing matches', () => {
    expect(
      matchReminderPlaces({ reminders: [location('r1')], places: [place('p1', ['pharmacy'])], nowMs: NOW }),
    ).toEqual([]);
  });

  it('does not depend on a real clock: the same inputs at a different time change the snooze outcome only', () => {
    const snoozed = location('r1', { snoozeUntil: '2026-12-08T12:00:00Z' });
    const before = matchReminderPlaces({ reminders: [snoozed], places: [place('p1', ['grocery_store'])], nowMs: NOW });
    const after = matchReminderPlaces({
      reminders: [snoozed],
      places: [place('p1', ['grocery_store'])],
      nowMs: Date.parse('2026-12-08T13:00:00Z'),
    });
    expect(before).toHaveLength(0);
    expect(after).toHaveLength(1);
  });
});
