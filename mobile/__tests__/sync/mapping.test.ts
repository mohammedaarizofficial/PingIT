import {
  classifySyncItem,
  isValidTimeZone,
  reminderFromRow,
  reminderFromServer,
  reminderToRow,
  toAccountWallClock,
  tombstoneFromServer,
} from '../../src/sync/mapping';
import type { Reminder } from '../../src/types/reminders';

// Backend-shaped fixtures, matching PingitServerWeb.ReminderJSON and SyncJSON (see the backend
// `reminder_json.ex` and `sync_json.ex`). Instants carry microseconds, as the backend sends them.
const ID = '8f0c1e2a-0000-4000-8000-000000000001';

function timeReminder(overrides: Record<string, unknown> = {}) {
  return {
    id: ID,
    task: 'Call the bank',
    notes: 'Bring the card',
    trigger_type: 'time',
    scheduled_at: '2026-12-09T09:30:00.000000Z',
    place_categories: [],
    radius_m: 200,
    status: 'active',
    snooze_until: null,
    completed_at: null,
    lock_version: 2,
    inserted_at: '2026-12-08T08:00:00.000000Z',
    updated_at: '2026-12-08T08:05:00.000000Z',
    ...overrides,
  };
}

function locationReminder(overrides: Record<string, unknown> = {}) {
  return {
    ...timeReminder(),
    trigger_type: 'location',
    scheduled_at: null,
    place_categories: ['pharmacy'],
    radius_m: 150,
    ...overrides,
  };
}

function expectOk<T>(result: { ok: boolean; value?: T; reason?: string }): T {
  if (!result.ok) throw new Error(`expected ok, got ${String(result.reason)}`);
  return result.value as T;
}

describe('timezone conversion', () => {
  it('converts a UTC instant to the account timezone wall clock (winter, UTC+1)', () => {
    expect(expectOk(toAccountWallClock('2026-12-09T09:30:00Z', 'Europe/Berlin'))).toBe('2026-12-09T10:30');
  });

  it('uses the account timezone, not the device timezone, for the same instant', () => {
    const instant = '2026-12-09T09:30:00Z';
    expect(expectOk(toAccountWallClock(instant, 'Asia/Tokyo'))).toBe('2026-12-09T18:30');
    expect(expectOk(toAccountWallClock(instant, 'America/New_York'))).toBe('2026-12-09T04:30');
  });

  it('handles a day boundary in both directions', () => {
    expect(expectOk(toAccountWallClock('2026-12-31T23:30:00Z', 'Asia/Tokyo'))).toBe('2027-01-01T08:30');
    expect(expectOk(toAccountWallClock('2026-12-31T23:30:00Z', 'America/Los_Angeles'))).toBe('2026-12-31T15:30');
  });

  it('follows daylight saving time through the timezone database (summer, UTC+2)', () => {
    expect(expectOk(toAccountWallClock('2026-07-01T12:00:00Z', 'Europe/Berlin'))).toBe('2026-07-01T14:00');
  });

  it('accepts microsecond precision and zero-offset designators', () => {
    expect(expectOk(toAccountWallClock('2026-12-09T09:30:00.123456Z', 'Europe/Berlin'))).toBe(
      '2026-12-09T10:30',
    );
    expect(expectOk(toAccountWallClock('2026-12-09T09:30:00+00:00', 'UTC'))).toBe('2026-12-09T09:30');
  });

  it('refuses invalid timestamps: naive, malformed, impossible dates and non-strings', () => {
    for (const bad of ['not-a-date', '2026-12-09T09:30:00', '2026-02-30T10:00:00Z', '2026-13-01T00:00:00Z', 42, null]) {
      expect(toAccountWallClock(bad, 'Europe/Berlin')).toEqual({ ok: false, reason: 'invalid_timestamp' });
    }
  });

  it('refuses invalid timezone identifiers without throwing', () => {
    for (const bad of ['Mars/Olympus', '', undefined, 'Europe/Berlin ', 7]) {
      expect(toAccountWallClock('2026-12-09T09:30:00Z', bad)).toEqual({ ok: false, reason: 'invalid_timezone' });
    }
    expect(isValidTimeZone('Europe/Berlin')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });
});

describe('server reminder -> mobile reminder', () => {
  it('maps a time reminder: title, description, dueAt in the account timezone, and server fields', () => {
    const reminder = expectOk(reminderFromServer(timeReminder(), 'Europe/Berlin'));

    expect(reminder).toEqual({
      id: ID,
      title: 'Call the bank',
      description: 'Bring the card',
      dueAt: '2026-12-09T10:30',
      completed: false,
      source: 'user',
      triggerType: 'time',
      placeCategories: [],
      radiusM: 200,
      status: 'active',
      snoozeUntil: null,
      completedAt: null,
      lockVersion: 2,
    });
  });

  it('maps a location reminder: no dueAt, with place categories and radius kept', () => {
    const reminder = expectOk(reminderFromServer(locationReminder(), 'Europe/Berlin'));

    expect(reminder.dueAt).toBeNull();
    expect(reminder.triggerType).toBe('location');
    expect(reminder.placeCategories).toEqual(['pharmacy']);
    expect(reminder.radiusM).toBe(150);
  });

  it('maps a completed reminder to completed: true, and a cancelled one to completed: false', () => {
    const done = expectOk(
      reminderFromServer(timeReminder({ status: 'completed', completed_at: '2026-12-09T09:00:00Z' }), 'UTC'),
    );
    expect(done.completed).toBe(true);
    expect(done.status).toBe('completed');
    expect(done.completedAt).toBe('2026-12-09T09:00:00Z');

    const cancelled = expectOk(reminderFromServer(timeReminder({ status: 'cancelled' }), 'UTC'));
    expect(cancelled.completed).toBe(false);
    expect(cancelled.status).toBe('cancelled');
  });

  it('keeps the snooze timestamp and rejects a malformed one', () => {
    const snoozed = expectOk(reminderFromServer(timeReminder({ snooze_until: '2026-12-09T08:00:00.000000Z' }), 'UTC'));
    expect(snoozed.snoozeUntil).toBe('2026-12-09T08:00:00.000000Z');

    expect(reminderFromServer(timeReminder({ snooze_until: 'tomorrow' }), 'UTC')).toEqual({
      ok: false,
      reason: 'invalid_timestamp',
    });
  });

  it('keeps the server id and lock version', () => {
    const reminder = expectOk(reminderFromServer(timeReminder({ lock_version: 9 }), 'UTC'));
    expect(reminder.id).toBe(ID);
    expect(reminder.lockVersion).toBe(9);
  });

  it('treats missing or optional backend fields safely', () => {
    const reminder = expectOk(
      reminderFromServer(
        {
          id: ID,
          task: 'Plain',
          trigger_type: 'time',
          scheduled_at: '2026-12-09T09:30:00Z',
          status: 'active',
          lock_version: 1,
        },
        'UTC',
      ),
    );
    expect(reminder.description).toBe('');
    expect(reminder.placeCategories).toEqual([]);
    expect(reminder.radiusM).toBeUndefined();
    expect(reminder.snoozeUntil).toBeNull();
    expect(reminder.completedAt).toBeNull();

    expect(expectOk(reminderFromServer(timeReminder({ notes: null }), 'UTC')).description).toBe('');
  });

  it('refuses a time reminder without scheduled_at, and a location reminder with one', () => {
    expect(reminderFromServer(timeReminder({ scheduled_at: null }), 'UTC')).toEqual({ ok: false, reason: 'missing_field' });
    expect(reminderFromServer(locationReminder({ scheduled_at: '2026-12-09T09:30:00Z' }), 'UTC')).toEqual({
      ok: false,
      reason: 'invalid_field',
    });
  });

  it('refuses missing identity and invalid enumerations or counters', () => {
    expect(reminderFromServer(timeReminder({ id: '' }), 'UTC')).toEqual({ ok: false, reason: 'missing_field' });
    expect(reminderFromServer(timeReminder({ task: undefined }), 'UTC')).toEqual({ ok: false, reason: 'missing_field' });
    expect(reminderFromServer(timeReminder({ trigger_type: 'daily' }), 'UTC')).toEqual({ ok: false, reason: 'invalid_field' });
    expect(reminderFromServer(timeReminder({ status: 'paused' }), 'UTC')).toEqual({ ok: false, reason: 'invalid_field' });
    expect(reminderFromServer(timeReminder({ lock_version: 0 }), 'UTC')).toEqual({ ok: false, reason: 'invalid_field' });
    expect(reminderFromServer(timeReminder({ place_categories: 'pharmacy' }), 'UTC')).toEqual({
      ok: false,
      reason: 'invalid_field',
    });
    expect(reminderFromServer('not an object', 'UTC')).toEqual({ ok: false, reason: 'invalid_record' });
  });

  it('refuses an invalid account timezone for a time reminder', () => {
    expect(reminderFromServer(timeReminder(), 'Mars/Olympus')).toEqual({ ok: false, reason: 'invalid_timezone' });
  });
});

describe('sync records', () => {
  it('classifies a live sync item with its change sequence and lock version', () => {
    const record = expectOk(classifySyncItem({ ...timeReminder(), change_seq: 7 }, 'Europe/Berlin'));

    expect(record.kind).toBe('live');
    if (record.kind !== 'live') return;
    expect(record.changeSeq).toBe(7);
    expect(record.lockVersion).toBe(2);
    expect(record.reminder.changeSeq).toBe(7);
    expect(record.reminder.dueAt).toBe('2026-12-09T10:30');
  });

  it('refuses a live sync item without a change sequence', () => {
    expect(classifySyncItem(timeReminder(), 'UTC')).toEqual({ ok: false, reason: 'invalid_field' });
  });

  it('classifies a tombstone and never maps it to a live reminder', () => {
    const tombstone = {
      id: ID,
      deleted: true,
      deleted_at: '2026-12-09T10:00:00.000000Z',
      lock_version: 5,
      change_seq: 413,
      task: 'SECRET TASK',
      notes: 'SECRET NOTES',
    };

    const record = expectOk(classifySyncItem(tombstone, 'Europe/Berlin'));

    expect(record).toEqual({
      kind: 'tombstone',
      id: ID,
      deletedAt: '2026-12-09T10:00:00.000000Z',
      lockVersion: 5,
      changeSeq: 413,
    });
    expect(JSON.stringify(record)).not.toContain('SECRET');
    expect('title' in record).toBe(false);
  });

  it('refuses malformed tombstones and ambiguous deleted flags', () => {
    expect(tombstoneFromServer({ id: ID, deleted: true, lock_version: 1, change_seq: 1 })).toEqual({
      ok: false,
      reason: 'invalid_timestamp',
    });
    expect(tombstoneFromServer({ id: ID, deleted: true, deleted_at: '2026-12-09T10:00:00Z', lock_version: 1, change_seq: 0 })).toEqual({
      ok: false,
      reason: 'invalid_field',
    });
    expect(classifySyncItem({ ...timeReminder(), change_seq: 3, deleted: 'yes' }, 'UTC')).toEqual({
      ok: false,
      reason: 'invalid_field',
    });
  });
});

describe('mobile reminder <-> SQLite row', () => {
  const SCOPE = 'user-a';

  it('stores server fields for a backend-backed reminder and round-trips them', () => {
    const record = expectOk(classifySyncItem({ ...locationReminder(), change_seq: 12 }, 'UTC'));
    if (record.kind !== 'live') throw new Error('expected a live record');
    const original: Reminder = record.reminder;

    const row = reminderToRow(original, SCOPE, 1_700_000_000_000);

    expect(row).toMatchObject({
      id: ID,
      scope: SCOPE,
      server_id: ID,
      lock_version: 2,
      change_seq: 12,
      trigger_type: 'location',
      place_categories: '["pharmacy"]',
      radius_m: 150,
      status: 'active',
      completed: 0,
    });
    expect(reminderFromRow(row)).toEqual(original);
  });

  it('keeps a local-only reminder free of server keys', () => {
    const local: Reminder = { id: 'r-local-1', title: 'Buy milk', description: '', dueAt: null, completed: false, source: 'user' };

    const row = reminderToRow(local, SCOPE, 1);
    expect(row.server_id).toBeNull();
    expect(row.change_seq).toBeNull();

    const back = reminderFromRow(row);
    expect(back).toEqual(local);
    expect('lockVersion' in back).toBe(false);
    expect('changeSeq' in back).toBe(false);
  });

  it('reads a demo row as a demo reminder and ignores a corrupt category list', () => {
    const demo = reminderFromRow({
      id: 'demo-1',
      scope: 'guest',
      title: 'Demo',
      description: '',
      due_at: null,
      completed: 0,
      source: 'demo',
      created_at: 1,
      server_id: 'demo-1',
      lock_version: 1,
      change_seq: 1,
      trigger_type: 'location',
      place_categories: '{not json',
      radius_m: 100,
      status: 'active',
      snooze_until: null,
      completed_at: null,
    });
    expect(demo.source).toBe('demo');
    expect(demo.placeCategories).toBeUndefined();
  });
});
