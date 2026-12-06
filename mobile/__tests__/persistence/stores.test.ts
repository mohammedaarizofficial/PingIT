import { createSqliteReminderStore } from '../../src/features/reminders/reminderStore';
import { NotificationScheduler, type SchedulerContext } from '../../src/notifications/scheduler';
import { createSqliteStore } from '../../src/notifications/store';
import type { Notifier, NotificationContent, NotificationPermission } from '../../src/notifications/types';
import type { Reminder } from '../../src/types/reminders';
import { newDatabaseFile } from '../helpers/nodeSqlite';

// The app's SQL runs on a real file through node:sqlite. expo-sqlite itself is not loaded under Jest.
jest.mock('expo-sqlite', () => ({}));

const NOW = new Date(2026, 11, 6, 10, 0).getTime();
const COOLDOWN = 10 * 60 * 1000;

function reminder(id: string, title: string, dueAt: string | null = null): Reminder {
  return { id, title, description: '', dueAt, completed: false, source: 'user' };
}

function fakeNotifier(permission: NotificationPermission = 'granted') {
  let next = 1;
  const scheduled: string[] = [];
  const cancelled: string[] = [];
  const presented: NotificationContent[] = [];
  const notifier: Notifier = {
    async getPermission() {
      return permission;
    },
    async requestPermission() {
      return permission;
    },
    async schedule() {
      const id = `n${next++}`;
      scheduled.push(id);
      return id;
    },
    async present(content) {
      presented.push(content);
      return `p${next++}`;
    },
    async cancel(id) {
      cancelled.push(id);
    },
  };
  return { notifier, scheduled, cancelled, presented };
}

describe('reminder store (SQLite, real file)', () => {
  it('keeps reminders across a restart, newest first', async () => {
    const db = await newDatabaseFile();
    try {
      const first = createSqliteReminderStore(db.open);
      await first.insert('guest', reminder('a', 'First'), 1000);
      await first.insert('guest', reminder('b', 'Second'), 2000);

      const restarted = createSqliteReminderStore(db.open);
      expect((await restarted.list('guest')).map((r) => r.id)).toEqual(['b', 'a']);
    } finally {
      db.cleanup();
    }
  });

  it('never returns, changes or deletes another scope', async () => {
    const db = await newDatabaseFile();
    try {
      const store = createSqliteReminderStore(db.open);
      await store.insert('guest', reminder('g1', 'Guest item'), 1);
      await store.insert('user-a', reminder('a1', 'Alex item'), 2);

      expect((await store.list('guest')).map((r) => r.id)).toEqual(['g1']);
      expect((await store.list('user-a')).map((r) => r.id)).toEqual(['a1']);

      // Writes from the wrong scope do nothing.
      await store.update('user-b', { ...reminder('a1', 'Hacked'), completed: true });
      await store.remove('user-b', 'a1');
      expect(await store.list('user-a')).toEqual([expect.objectContaining({ id: 'a1', title: 'Alex item', completed: false })]);
    } finally {
      db.cleanup();
    }
  });

  it('persists completion, due time and deletion', async () => {
    const db = await newDatabaseFile();
    try {
      const store = createSqliteReminderStore(db.open);
      await store.insert('guest', reminder('x', 'Pay rent', '2026-12-07T09:00'), 1);
      await store.insert('guest', reminder('y', 'Bin day'), 2);
      await store.update('guest', { ...reminder('x', 'Pay rent', '2026-12-08T09:00'), completed: true });
      await store.remove('guest', 'y');

      const restarted = await createSqliteReminderStore(db.open).list('guest');
      expect(restarted).toEqual([
        expect.objectContaining({ id: 'x', dueAt: '2026-12-08T09:00', completed: true, source: 'user' }),
      ]);
    } finally {
      db.cleanup();
    }
  });
});

describe('notification store (SQLite, real file)', () => {
  it('keeps scheduled records and geofence cooldown events across a restart', async () => {
    const db = await newDatabaseFile();
    try {
      const store = createSqliteStore(db.open);
      await store.putScheduled({ reminderId: 'r1', scope: 'guest', notificationId: 'n1', fireAt: '2026-12-07T09:00:00.000Z' });
      await store.putGeofenceEvent('r1', 'place-1', NOW, 'p1');

      const restarted = createSqliteStore(db.open);
      expect(await restarted.listScheduled()).toEqual([
        { reminderId: 'r1', scope: 'guest', notificationId: 'n1', fireAt: '2026-12-07T09:00:00.000Z' },
      ]);
      expect(await restarted.lastGeofenceEvent('r1', 'place-1')).toBe(NOW);
      expect(await restarted.lastGeofenceEvent('r1', 'place-2')).toBeNull();
    } finally {
      db.cleanup();
    }
  });

  it('prunes geofence events for reminders that no longer exist', async () => {
    const db = await newDatabaseFile();
    try {
      const store = createSqliteStore(db.open);
      await store.putGeofenceEvent('keep', 'p', NOW, 'a');
      await store.putGeofenceEvent('gone', 'p', NOW, 'b');
      await store.pruneGeofenceEvents(['keep']);
      expect(await store.lastGeofenceEvent('gone', 'p')).toBeNull();
      expect(await store.lastGeofenceEvent('keep', 'p')).toBe(NOW);
    } finally {
      db.cleanup();
    }
  });
});

describe('scheduling across restarts (scheduler + SQLite)', () => {
  const copy = () => ({ timeBody: 'Reminder due.', geofenceBody: 'Near a place.' });

  function schedulerFor(open: Parameters<typeof createSqliteStore>[0], context: SchedulerContext, notifier: Notifier) {
    return new NotificationScheduler({
      notifier,
      store: createSqliteStore(open),
      context: () => context,
      now: () => NOW,
      cooldownMs: COOLDOWN,
      copy,
    });
  }

  it('keeps a valid notification after a restart, and cancels it when the reminder is deleted', async () => {
    const db = await newDatabaseFile();
    try {
      const list = [reminder('r1', 'Milk', '2026-12-07T09:00')];

      // Session 1: the reminder is scheduled.
      const first = fakeNotifier();
      await schedulerFor(db.open, { reminders: list, scope: 'guest' }, first.notifier).reconcile(list, 'guest');
      expect(first.scheduled).toHaveLength(1);

      // Session 2 (after a restart): the same reminder keeps its notification. Nothing is scheduled or cancelled.
      const second = fakeNotifier();
      await schedulerFor(db.open, { reminders: list, scope: 'guest' }, second.notifier).reconcile(list, 'guest');
      expect(second.scheduled).toHaveLength(0);
      expect(second.cancelled).toHaveLength(0);

      // Session 3: the reminder was deleted. Its notification is cancelled and its record removed.
      const third = fakeNotifier();
      await schedulerFor(db.open, { reminders: [], scope: 'guest' }, third.notifier).reconcile([], 'guest');
      expect(third.cancelled).toEqual([first.scheduled[0]]);
      expect(await createSqliteStore(db.open).listScheduled()).toHaveLength(0);
    } finally {
      db.cleanup();
    }
  });

  it('applies the geofence cooldown across a restart', async () => {
    const db = await newDatabaseFile();
    try {
      const list = [reminder('r1', 'Bread')];
      const context = { reminders: list, scope: 'guest' };
      const first = fakeNotifier();
      const delivered = await schedulerFor(db.open, context, first.notifier).notifyGeofenceReminderEntered('r1', 'p1');
      expect(delivered.status).toBe('delivered');

      const second = fakeNotifier();
      const skipped = await schedulerFor(db.open, context, second.notifier).notifyGeofenceReminderEntered('r1', 'p1');
      expect(skipped).toEqual({ status: 'skipped', reason: 'cooldown' });
      expect(second.presented).toHaveLength(0);
    } finally {
      db.cleanup();
    }
  });

  it('a different account never receives another account stored notifications', async () => {
    const db = await newDatabaseFile();
    try {
      const alex = [reminder('a1', 'Alex item', '2026-12-07T09:00')];
      const first = fakeNotifier();
      await schedulerFor(db.open, { reminders: alex, scope: 'user-a' }, first.notifier).reconcile(alex, 'user-a');

      // The same database is opened under another account. Alex's record is cancelled, not kept.
      const second = fakeNotifier();
      await schedulerFor(db.open, { reminders: [], scope: 'user-b' }, second.notifier).reconcile([], 'user-b');
      expect(second.cancelled).toEqual([first.scheduled[0]]);
      expect(await createSqliteStore(db.open).listScheduled()).toHaveLength(0);
    } finally {
      db.cleanup();
    }
  });
});
