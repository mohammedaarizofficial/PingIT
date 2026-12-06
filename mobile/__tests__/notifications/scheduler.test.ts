import { NotificationScheduler, type SchedulerContext } from '../../src/notifications/scheduler';
import { createMemoryStore, type NotificationStore } from '../../src/notifications/store';
import type { Notifier, NotificationContent, NotificationPermission } from '../../src/notifications/types';
import type { Reminder } from '../../src/types/reminders';

// The scheduler is tested with fakes only. Nothing here touches expo-notifications or SQLite.
jest.mock('expo-sqlite', () => ({}));

const NOW = new Date(2026, 11, 6, 10, 0).getTime();
const COOLDOWN = 10 * 60 * 1000;

function reminder(overrides: Partial<Reminder> & { id: string }): Reminder {
  return {
    title: `Title ${overrides.id}`,
    description: '',
    dueAt: '2026-12-06T12:00',
    completed: false,
    source: 'user',
    ...overrides,
  };
}

type Fake = Notifier & {
  scheduled: { id: string; content: NotificationContent; fireAt: Date }[];
  presented: { id: string; content: NotificationContent }[];
  cancelled: string[];
  requests: number;
  failCancel: boolean;
  permission: NotificationPermission;
  grantOnRequest: NotificationPermission;
};

function fakeNotifier(permission: NotificationPermission = 'granted'): Fake {
  let nextId = 1;
  const fake: Fake = {
    scheduled: [],
    presented: [],
    cancelled: [],
    requests: 0,
    failCancel: false,
    permission,
    grantOnRequest: 'granted',
    async getPermission() {
      return fake.permission;
    },
    async requestPermission() {
      fake.requests += 1;
      fake.permission = fake.grantOnRequest;
      return fake.permission;
    },
    async schedule(content, fireAt) {
      const id = `n${nextId++}`;
      fake.scheduled.push({ id, content, fireAt });
      return id;
    },
    async present(content) {
      const id = `n${nextId++}`;
      fake.presented.push({ id, content });
      return id;
    },
    async cancel(id) {
      if (fake.failCancel) throw new Error('cancel failed');
      fake.cancelled.push(id);
    },
  };
  return fake;
}

function setup(options: { permission?: NotificationPermission; context?: SchedulerContext } = {}) {
  const notifier = fakeNotifier(options.permission);
  const store: NotificationStore = createMemoryStore();
  let context: SchedulerContext = options.context ?? { reminders: [], scope: 'guest' };
  let now = NOW;
  const scheduler = new NotificationScheduler({
    notifier,
    store,
    context: () => context,
    now: () => now,
    cooldownMs: COOLDOWN,
    copy: () => ({ timeBody: 'Reminder due.', geofenceBody: 'You are near a place for this reminder.' }),
  });
  return {
    notifier,
    store,
    scheduler,
    setContext: (next: SchedulerContext) => {
      context = next;
    },
    setNow: (value: number) => {
      now = value;
    },
  };
}

describe('time-based scheduling', () => {
  it('schedules one notification at the due time, stored against its reminder', async () => {
    const { notifier, store, scheduler } = setup();
    await scheduler.reconcile([reminder({ id: 'r1' })], 'guest');
    expect(notifier.scheduled).toHaveLength(1);
    expect(notifier.scheduled[0].fireAt.getHours()).toBe(12);
    expect(notifier.scheduled[0].content.data).toEqual({ kind: 'reminder', reminderId: 'r1', source: 'time' });
    expect(notifier.scheduled[0].content.title).toBe('Title r1');
    expect(await store.listScheduled()).toEqual([
      expect.objectContaining({ reminderId: 'r1', scope: 'guest', notificationId: notifier.scheduled[0].id }),
    ]);
  });

  it('uses the description as the body and falls back to the default copy', async () => {
    const { notifier, scheduler } = setup();
    await scheduler.reconcile(
      [reminder({ id: 'a', description: 'Bring the card' }), reminder({ id: 'b', description: '  ' })],
      'guest',
    );
    const byId = Object.fromEntries(notifier.scheduled.map((s) => [s.content.data.reminderId, s.content.body]));
    expect(byId).toEqual({ a: 'Bring the card', b: 'Reminder due.' });
  });

  it('does not schedule a duplicate when reconciled again with the same reminders', async () => {
    const { notifier, scheduler } = setup();
    const list = [reminder({ id: 'r1' })];
    await scheduler.reconcile(list, 'guest');
    await scheduler.reconcile(list, 'guest');
    await scheduler.reconcile(list, 'guest');
    expect(notifier.scheduled).toHaveLength(1);
    expect(notifier.cancelled).toHaveLength(0);
  });

  it('reschedules when the due time changes, cancelling the old notification', async () => {
    const { notifier, store, scheduler } = setup();
    await scheduler.reconcile([reminder({ id: 'r1', dueAt: '2026-12-06T12:00' })], 'guest');
    const first = notifier.scheduled[0].id;
    await scheduler.reconcile([reminder({ id: 'r1', dueAt: '2026-12-06T15:30' })], 'guest');
    expect(notifier.cancelled).toEqual([first]);
    expect(notifier.scheduled).toHaveLength(2);
    expect(notifier.scheduled[1].fireAt.getHours()).toBe(15);
    expect(await store.listScheduled()).toHaveLength(1);
  });

  it('cancels when the reminder is completed or deleted', async () => {
    const { notifier, store, scheduler } = setup();
    await scheduler.reconcile([reminder({ id: 'r1' }), reminder({ id: 'r2' })], 'guest');
    await scheduler.reconcile([reminder({ id: 'r1', completed: true }), reminder({ id: 'r2' })], 'guest');
    expect(notifier.cancelled).toEqual([notifier.scheduled[0].id]);
    await scheduler.reconcile([reminder({ id: 'r2' })], 'guest'); // r1 deleted
    expect(await store.listScheduled()).toEqual([expect.objectContaining({ reminderId: 'r2' })]);
  });

  it('skips past, invalid and demo reminders without storing anything', async () => {
    const { notifier, store, scheduler } = setup();
    await scheduler.reconcile(
      [
        reminder({ id: 'past', dueAt: '2026-12-06T09:00' }),
        reminder({ id: 'bad', dueAt: '2026-02-31T10:00' }),
        reminder({ id: 'none', dueAt: null }),
        reminder({ id: 'demo', source: 'demo' }),
      ],
      'guest',
    );
    expect(notifier.scheduled).toHaveLength(0);
    expect(await store.listScheduled()).toHaveLength(0);
  });

  it('cancels every notification when the scope is null (logout pending)', async () => {
    const { notifier, store, scheduler } = setup();
    await scheduler.reconcile([reminder({ id: 'r1' })], 'user-a');
    await scheduler.reconcile([reminder({ id: 'r1' })], null);
    expect(notifier.cancelled).toEqual([notifier.scheduled[0].id]);
    expect(await store.listScheduled()).toHaveLength(0);
  });

  it('a different account never keeps the previous account notifications', async () => {
    const { notifier, store, scheduler } = setup();
    await scheduler.reconcile([reminder({ id: 'r1' })], 'user-a');
    await scheduler.reconcile([reminder({ id: 'r1' })], 'user-b');
    expect(notifier.cancelled).toEqual([notifier.scheduled[0].id]);
    expect(notifier.scheduled).toHaveLength(2);
    expect(await store.listScheduled()).toEqual([expect.objectContaining({ scope: 'user-b' })]);
  });

  it('cancels everything on startup when the reminder list is empty (no orphans)', async () => {
    const store = createMemoryStore();
    await store.putScheduled({ reminderId: 'old', scope: 'guest', notificationId: 'x1', fireAt: 'a' });
    const notifier = fakeNotifier();
    const scheduler = new NotificationScheduler({
      notifier,
      store,
      context: () => ({ reminders: [], scope: 'guest' }),
      now: () => NOW,
      cooldownMs: COOLDOWN,
      copy: () => ({ timeBody: 't', geofenceBody: 'g' }),
    });
    await scheduler.reconcile([], 'guest');
    expect(notifier.cancelled).toEqual(['x1']);
    expect(await store.listScheduled()).toHaveLength(0);
  });
});

describe('notification permission', () => {
  it('asks once while undetermined, then schedules when granted', async () => {
    const { notifier, scheduler } = setup({ permission: 'undetermined' });
    await scheduler.reconcile([reminder({ id: 'r1' })], 'guest');
    expect(notifier.requests).toBe(1);
    expect(notifier.scheduled).toHaveLength(1);
  });

  it('never asks again after a denial, and schedules nothing', async () => {
    const { notifier, store, scheduler } = setup({ permission: 'denied' });
    await scheduler.reconcile([reminder({ id: 'r1' })], 'guest');
    await scheduler.reconcile([reminder({ id: 'r2' })], 'guest');
    expect(notifier.requests).toBe(0);
    expect(notifier.scheduled).toHaveLength(0);
    expect(await store.listScheduled()).toHaveLength(0);
  });

  it('does not ask when nothing needs scheduling', async () => {
    const { notifier, scheduler } = setup({ permission: 'undetermined' });
    await scheduler.reconcile([], 'guest');
    expect(notifier.requests).toBe(0);
  });
});

describe('robustness', () => {
  it('keeps the record and does not schedule again when a cancel fails', async () => {
    const { notifier, store, scheduler } = setup();
    await scheduler.reconcile([reminder({ id: 'r1', dueAt: '2026-12-06T12:00' })], 'guest');
    const original = notifier.scheduled[0].id;
    notifier.failCancel = true;
    await scheduler.reconcile([reminder({ id: 'r1', dueAt: '2026-12-06T15:00' })], 'guest');
    expect(notifier.scheduled).toHaveLength(1); // no second notification while the first cannot be cancelled
    expect(await store.listScheduled()).toEqual([expect.objectContaining({ notificationId: original })]);

    notifier.failCancel = false;
    await scheduler.reconcile([reminder({ id: 'r1', dueAt: '2026-12-06T15:00' })], 'guest');
    expect(notifier.scheduled).toHaveLength(2);
    expect(await store.listScheduled()).toHaveLength(1);
  });

  it('serialises overlapping reconciles, so one reminder is never scheduled twice', async () => {
    const { notifier, scheduler } = setup();
    const list = [reminder({ id: 'r1' })];
    await Promise.all([scheduler.reconcile(list, 'guest'), scheduler.reconcile(list, 'guest')]);
    expect(notifier.scheduled).toHaveLength(1);
  });
});

describe('geofence entry interface', () => {
  const ctx = (reminders: Reminder[], scope: string | null = 'guest'): SchedulerContext => ({ reminders, scope });

  it('delivers an immediate notification for an active reminder and records it', async () => {
    const { notifier, store, scheduler } = setup({ context: ctx([reminder({ id: 'r1' })]) });
    const outcome = await scheduler.notifyGeofenceReminderEntered('r1', 'place-1');
    expect(outcome).toEqual({ status: 'delivered', notificationId: expect.any(String) });
    expect(notifier.presented).toHaveLength(1);
    expect(notifier.presented[0].content).toEqual({
      title: 'Title r1',
      body: 'You are near a place for this reminder.',
      data: { kind: 'reminder', reminderId: 'r1', source: 'geofence' },
    });
    expect(await store.lastGeofenceEvent('r1', 'place-1')).toBe(NOW);
  });

  it('never puts the place identifier into the notification content', async () => {
    const { notifier, scheduler } = setup({ context: ctx([reminder({ id: 'r1' })]) });
    await scheduler.notifyGeofenceReminderEntered('r1', 'place-secret-42');
    expect(JSON.stringify(notifier.presented[0].content)).not.toContain('place-secret-42');
  });

  it('applies the cooldown per reminder and place, and allows the event again after it', async () => {
    const context = { reminders: [reminder({ id: 'r1' })], scope: 'guest' };
    const { notifier, scheduler, setNow } = setup({ context });
    await scheduler.notifyGeofenceReminderEntered('r1', 'p1');
    expect((await scheduler.notifyGeofenceReminderEntered('r1', 'p1')).status).toBe('skipped');
    expect(notifier.presented).toHaveLength(1);

    setNow(NOW + COOLDOWN + 1);
    expect((await scheduler.notifyGeofenceReminderEntered('r1', 'p1')).status).toBe('delivered');
    expect(notifier.presented).toHaveLength(2);
  });

  it('keeps multiple reminders and places separate, so identifiers never cross', async () => {
    const context = { reminders: [reminder({ id: 'r1' }), reminder({ id: 'r2' })], scope: 'guest' };
    const { notifier, scheduler } = setup({ context });
    const results = await Promise.all([
      scheduler.notifyGeofenceReminderEntered('r1', 'p1'),
      scheduler.notifyGeofenceReminderEntered('r2', 'p1'),
      scheduler.notifyGeofenceReminderEntered('r1', 'p2'),
    ]);
    expect(results.every((r) => r.status === 'delivered')).toBe(true);
    expect(notifier.presented.map((p) => p.content.data.reminderId).sort()).toEqual(['r1', 'r1', 'r2']);
  });

  it('delivers only once for two simultaneous entries to the same place', async () => {
    const context = { reminders: [reminder({ id: 'r1' })], scope: 'guest' };
    const { notifier, scheduler } = setup({ context });
    const results = await Promise.all([
      scheduler.notifyGeofenceReminderEntered('r1', 'p1'),
      scheduler.notifyGeofenceReminderEntered('r1', 'p1'),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['delivered', 'skipped']);
    expect(notifier.presented).toHaveLength(1);
  });

  it.each([
    ['unknown reminder', [] as Reminder[], 'guest', 'unknown-reminder'],
    ['completed reminder', [reminder({ id: 'r1', completed: true })], 'guest', 'completed'],
    ['demo reminder', [reminder({ id: 'r1', source: 'demo' })], 'guest', 'demo'],
    ['no scope (logout pending)', [reminder({ id: 'r1' })], null, 'no-scope'],
  ])('skips a %s', async (_label, reminders, scope, reason) => {
    const { notifier, scheduler } = setup({ context: { reminders, scope } });
    expect(await scheduler.notifyGeofenceReminderEntered('r1', 'p1')).toEqual({ status: 'skipped', reason });
    expect(notifier.presented).toHaveLength(0);
  });

  it('skips delivery when permission is not granted', async () => {
    const { notifier, scheduler } = setup({
      permission: 'denied',
      context: { reminders: [reminder({ id: 'r1' })], scope: 'guest' },
    });
    expect(await scheduler.notifyGeofenceReminderEntered('r1', 'p1')).toEqual({
      status: 'skipped',
      reason: 'permission',
    });
    expect(notifier.presented).toHaveLength(0);
  });

  it('drops geofence bookkeeping for reminders that no longer exist', async () => {
    const context = { reminders: [reminder({ id: 'r1' }), reminder({ id: 'r2' })], scope: 'guest' };
    const { store, scheduler, setContext } = setup({ context });
    await scheduler.notifyGeofenceReminderEntered('r1', 'p1');
    await scheduler.reconcile([reminder({ id: 'r2' })], 'guest'); // r1 deleted
    expect(await store.lastGeofenceEvent('r1', 'p1')).toBeNull();
    setContext({ reminders: [reminder({ id: 'r2' })], scope: 'guest' });
  });
});
