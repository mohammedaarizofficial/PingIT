import type { Reminder } from '../types/reminders';
import type { NotificationStore, ScheduledRecord } from './store';
import { parseDueAt } from './time';
import type { Notifier, NotificationContent, NotificationCopy, NotificationPermission } from './types';

/**
 * The notification engine. It owns all scheduling decisions and is independent of expo-notifications
 * and SQLite (both are injected), so it can be tested with fakes.
 *
 * Every operation runs through one queue, so two reconciles, or a reconcile and a geofence event,
 * never interleave. Each reminder has at most one stored notification (the store's primary key), so
 * a reminder can never be scheduled twice.
 */

export type SchedulerContext = {
  reminders: readonly Reminder[];
  /** `guest`, a signed-in user id, or null when no notifications may be scheduled. */
  scope: string | null;
};

export type SchedulerDeps = {
  notifier: Notifier;
  store: NotificationStore;
  context: () => SchedulerContext;
  now: () => number;
  /** Minimum time between two geofence notifications for the same reminder and place. */
  cooldownMs: number;
  copy: () => NotificationCopy;
};

export type GeofenceSkipReason = 'no-scope' | 'unknown-reminder' | 'demo' | 'completed' | 'permission' | 'cooldown';

export type GeofenceOutcome =
  | { status: 'delivered'; notificationId: string }
  | { status: 'skipped'; reason: GeofenceSkipReason };

export class NotificationScheduler {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: SchedulerDeps) {}

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /**
   * Brings the stored and scheduled notifications in line with `reminders` for `scope`. It creates
   * missing notifications, reschedules changed times, and cancels notifications for reminders that
   * are completed, deleted, past, or belong to another scope. It is safe to call on every change.
   */
  reconcile(reminders: readonly Reminder[], scope: string | null): Promise<void> {
    return this.serial(() => this.reconcileNow(reminders, scope));
  }

  /**
   * The entry point for the future geofencing module. The module reports only that a monitored
   * place was entered. It never supplies coordinates. This method checks the reminder, applies the
   * cooldown, and delivers an immediate notification.
   */
  notifyGeofenceReminderEntered(
    reminderId: string,
    placeId: string,
    source?: SchedulerContext,
  ): Promise<GeofenceOutcome> {
    return this.serial(() => this.geofenceNow(reminderId, placeId, source));
  }

  /** Cancels every stored notification. Used when no account scope is active (for example during sign-out). */
  cancelAll(): Promise<void> {
    return this.serial(async () => {
      await this.cancelRecords(await this.deps.store.listScheduled());
    });
  }

  private async reconcileNow(reminders: readonly Reminder[], scope: string | null): Promise<void> {
    if (scope === null) {
      await this.cancelRecords(await this.deps.store.listScheduled());
      return;
    }

    const now = this.deps.now();
    const desired = new Map<string, { reminder: Reminder; fireAt: Date }>();
    for (const reminder of reminders) {
      if (reminder.source === 'demo' || reminder.completed) continue;
      const fireAt = parseDueAt(reminder.dueAt);
      if (fireAt && fireAt.getTime() > now) desired.set(reminder.id, { reminder, fireAt });
    }

    const kept = new Set<string>();
    const blocked = new Set<string>();
    for (const record of await this.deps.store.listScheduled()) {
      const want = desired.get(record.reminderId);
      if (want && record.scope === scope && record.fireAt === want.fireAt.toISOString()) {
        kept.add(record.reminderId);
        continue;
      }
      // A stale record is cancelled. If the cancel fails, the record stays so it is retried later,
      // and the reminder is not scheduled again in this pass.
      if (!(await this.cancelRecord(record))) blocked.add(record.reminderId);
    }

    const missing = [...desired].filter(([id]) => !kept.has(id) && !blocked.has(id));
    if (missing.length > 0 && (await this.ensurePermission()) === 'granted') {
      const copy = this.deps.copy();
      for (const [reminderId, { reminder, fireAt }] of missing) {
        const content = this.timeContent(reminder, reminderId, copy);
        const notificationId = await this.deps.notifier.schedule(content, fireAt);
        await this.deps.store.putScheduled({
          reminderId,
          scope,
          notificationId,
          fireAt: fireAt.toISOString(),
        });
      }
    }

    // Geofence bookkeeping is kept only for reminders that still exist.
    await this.deps.store.pruneGeofenceEvents(reminders.map((r) => r.id));
  }

  private async geofenceNow(reminderId: string, placeId: string, source?: SchedulerContext): Promise<GeofenceOutcome> {
    // A background entry (headless launch) supplies its own reminders, because the React context is not mounted.
    const { reminders, scope } = source ?? this.deps.context();
    if (scope === null) return { status: 'skipped', reason: 'no-scope' };
    const reminder = reminders.find((r) => r.id === reminderId);
    if (!reminder) return { status: 'skipped', reason: 'unknown-reminder' };
    if (reminder.source === 'demo') return { status: 'skipped', reason: 'demo' };
    if (reminder.completed) return { status: 'skipped', reason: 'completed' };
    if ((await this.deps.notifier.getPermission()) !== 'granted') {
      return { status: 'skipped', reason: 'permission' };
    }

    const now = this.deps.now();
    const last = await this.deps.store.lastGeofenceEvent(reminderId, placeId);
    if (last !== null && now - last < this.deps.cooldownMs) return { status: 'skipped', reason: 'cooldown' };

    const content: NotificationContent = {
      title: reminder.title,
      body: this.deps.copy().geofenceBody,
      data: { kind: 'reminder', reminderId, source: 'geofence' },
    };
    const notificationId = await this.deps.notifier.present(content);
    await this.deps.store.putGeofenceEvent(reminderId, placeId, now, notificationId);
    return { status: 'delivered', notificationId };
  }

  private timeContent(reminder: Reminder, reminderId: string, copy: NotificationCopy): NotificationContent {
    return {
      title: reminder.title,
      body: reminder.description.trim() !== '' ? reminder.description : copy.timeBody,
      data: { kind: 'reminder', reminderId, source: 'time' },
    };
  }

  private async ensurePermission(): Promise<NotificationPermission> {
    const current = await this.deps.notifier.getPermission();
    // Ask only while the answer is undetermined. After a denial the system never prompts again.
    return current === 'undetermined' ? this.deps.notifier.requestPermission() : current;
  }

  /** Cancels a stored notification. Returns false (and keeps the record) when the cancel fails. */
  private async cancelRecord(record: ScheduledRecord): Promise<boolean> {
    try {
      await this.deps.notifier.cancel(record.notificationId);
    } catch {
      return false;
    }
    await this.deps.store.deleteScheduled(record.reminderId);
    return true;
  }

  private async cancelRecords(records: readonly ScheduledRecord[]): Promise<void> {
    for (const record of records) await this.cancelRecord(record);
  }
}
