import { getDatabase, type Db } from '../storage/database';

/**
 * Persistence for notification bookkeeping: identifiers, fire times, the account scope, and the last
 * geofence event per reminder and place. Reminder content is not stored here; the reminder store is
 * the source of truth. No coordinates, place names or location history are stored.
 */

export type ScheduledRecord = {
  reminderId: string;
  /** `guest` or the signed-in user id. A record from another scope is cancelled. */
  scope: string;
  notificationId: string;
  /** The fire time as an ISO string. A changed time means the notification is rescheduled. */
  fireAt: string;
};

export interface NotificationStore {
  listScheduled(): Promise<ScheduledRecord[]>;
  putScheduled(record: ScheduledRecord): Promise<void>;
  deleteScheduled(reminderId: string): Promise<void>;
  /** Epoch milliseconds of the last geofence notification for this reminder and place, or null. */
  lastGeofenceEvent(reminderId: string, placeId: string): Promise<number | null>;
  putGeofenceEvent(reminderId: string, placeId: string, at: number, notificationId: string): Promise<void>;
  /** Removes geofence events whose reminder is not in `keepReminderIds`. */
  pruneGeofenceEvents(keepReminderIds: readonly string[]): Promise<void>;
}

/** In-memory store. Used when no database is wanted, and by tests that do not need persistence. */
export function createMemoryStore(): NotificationStore {
  const scheduled = new Map<string, ScheduledRecord>();
  const events = new Map<string, { at: number; reminderId: string }>();
  const key = (reminderId: string, placeId: string) => `${reminderId}\u0000${placeId}`;
  return {
    async listScheduled() {
      return [...scheduled.values()].map((r) => ({ ...r }));
    },
    async putScheduled(record) {
      scheduled.set(record.reminderId, { ...record });
    },
    async deleteScheduled(reminderId) {
      scheduled.delete(reminderId);
    },
    async lastGeofenceEvent(reminderId, placeId) {
      return events.get(key(reminderId, placeId))?.at ?? null;
    },
    async putGeofenceEvent(reminderId, placeId, at) {
      events.set(key(reminderId, placeId), { at, reminderId });
    },
    async pruneGeofenceEvents(keepReminderIds) {
      const keep = new Set(keepReminderIds);
      for (const [k, event] of events) if (!keep.has(event.reminderId)) events.delete(k);
    },
  };
}

type ScheduledRow = { reminder_id: string; scope: string; notification_id: string; fire_at: string };

/** SQLite store. `open` defaults to the app database; tests pass their own connection. */
export function createSqliteStore(open: () => Promise<Db> = getDatabase): NotificationStore {
  return {
    async listScheduled() {
      const rows = await (await open()).getAllAsync<ScheduledRow>(
        'SELECT reminder_id, scope, notification_id, fire_at FROM scheduled_notifications',
      );
      return rows.map((row) => ({
        reminderId: row.reminder_id,
        scope: row.scope,
        notificationId: row.notification_id,
        fireAt: row.fire_at,
      }));
    },
    async putScheduled(record) {
      await (await open()).runAsync(
        `INSERT INTO scheduled_notifications (reminder_id, scope, notification_id, fire_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(reminder_id) DO UPDATE SET
           scope = excluded.scope, notification_id = excluded.notification_id, fire_at = excluded.fire_at`,
        [record.reminderId, record.scope, record.notificationId, record.fireAt],
      );
    },
    async deleteScheduled(reminderId) {
      await (await open()).runAsync('DELETE FROM scheduled_notifications WHERE reminder_id = ?', [reminderId]);
    },
    async lastGeofenceEvent(reminderId, placeId) {
      const row = await (await open()).getFirstAsync<{ occurred_at: number }>(
        'SELECT occurred_at FROM geofence_events WHERE reminder_id = ? AND place_id = ?',
        [reminderId, placeId],
      );
      return row ? row.occurred_at : null;
    },
    async putGeofenceEvent(reminderId, placeId, at, notificationId) {
      await (await open()).runAsync(
        `INSERT INTO geofence_events (reminder_id, place_id, occurred_at, notification_id)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(reminder_id, place_id) DO UPDATE SET
           occurred_at = excluded.occurred_at, notification_id = excluded.notification_id`,
        [reminderId, placeId, at, notificationId],
      );
    },
    async pruneGeofenceEvents(keepReminderIds) {
      const connection = await open();
      if (keepReminderIds.length === 0) {
        await connection.runAsync('DELETE FROM geofence_events');
        return;
      }
      const marks = keepReminderIds.map(() => '?').join(', ');
      await connection.runAsync(`DELETE FROM geofence_events WHERE reminder_id NOT IN (${marks})`, [
        ...keepReminderIds,
      ]);
    },
  };
}
