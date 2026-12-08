import { reminderFromRow, reminderToRow, type ReminderRow } from '../../sync/mapping';
import { getDatabase, type Db } from '../../storage/database';
import type { Reminder } from '../../types/reminders';

/**
 * Source of truth for persisted reminders. Every row belongs to one scope (`guest` or a signed-in user
 * id) and is a user reminder. Every read, update and delete is restricted to the requested scope and to
 * user rows, so one account can never read or change another account's reminders, and demo fixtures are
 * never stored, listed or changed here. An insert of a demo reminder is rejected.
 */
export interface ReminderStore {
  /** The scope's own user reminders, newest first. Demo rows are never returned. */
  list(scope: string): Promise<Reminder[]>;
  /** Stores a user reminder. Rejects any reminder whose source is not `user`. */
  insert(scope: string, reminder: Reminder, createdAt: number): Promise<void>;
  /** Updates the mutable fields of a user reminder in `scope`. Other scopes and demo rows are untouched. */
  update(scope: string, reminder: Reminder): Promise<void>;
  /** Removes a user reminder from `scope`. Other scopes and demo rows are untouched. */
  remove(scope: string, id: string): Promise<void>;
  /**
   * Stores a reminder the backend has confirmed (it carries a lock version), with all of its server
   * fields. Refuses a row that belongs to another scope. Used only after a successful server write or
   * sync page.
   */
  saveServer(scope: string, reminder: Reminder, createdAt: number): Promise<void>;
}

const USER_SOURCE = 'user';

function assertUserReminder(reminder: Reminder): void {
  if (reminder.source !== USER_SOURCE) throw new Error('Only user reminders are stored.');
}

function assertServerReminder(reminder: Reminder): void {
  assertUserReminder(reminder);
  if (reminder.lockVersion === undefined) throw new Error('Only server-confirmed reminders are saved as synced.');
}

/** The server-backed upsert. Keeps `created_at` of an existing row, and refuses another scope's row. */
export const UPSERT_SERVER_REMINDER_SQL = `
  INSERT INTO reminders (
    id, scope, title, description, due_at, completed, source, created_at,
    server_id, lock_version, change_seq, trigger_type, place_categories, radius_m,
    status, snooze_until, completed_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (id) DO UPDATE SET
    title = excluded.title,
    description = excluded.description,
    due_at = excluded.due_at,
    completed = excluded.completed,
    source = excluded.source,
    server_id = excluded.server_id,
    lock_version = excluded.lock_version,
    change_seq = excluded.change_seq,
    trigger_type = excluded.trigger_type,
    place_categories = excluded.place_categories,
    radius_m = excluded.radius_m,
    status = excluded.status,
    snooze_until = excluded.snooze_until,
    completed_at = excluded.completed_at
`;

/**
 * Writes one server-backed reminder for `scope`. Throws, and writes nothing, when the id already belongs
 * to another scope. The caller decides whether this happens inside a transaction.
 */
export async function upsertServerReminder(db: Db, scope: string, reminder: Reminder, createdAt: number): Promise<void> {
  assertServerReminder(reminder);
  const existing = await db.getFirstAsync<{ scope: string }>('SELECT scope FROM reminders WHERE id = ?', [
    reminder.id,
  ]);
  if (existing && existing.scope !== scope) throw new Error('row belongs to another scope');
  const row = reminderToRow(reminder, scope, createdAt);
  await db.runAsync(UPSERT_SERVER_REMINDER_SQL, [
    row.id,
    row.scope,
    row.title,
    row.description,
    row.due_at,
    row.completed,
    row.source,
    row.created_at,
    row.server_id,
    row.lock_version,
    row.change_seq,
    row.trigger_type,
    row.place_categories,
    row.radius_m,
    row.status,
    row.snooze_until,
    row.completed_at,
  ]);
}

/** In-memory store with the same scope and user-only rules. Used when persistence is not wanted. */
export function createMemoryReminderStore(): ReminderStore {
  const rows = new Map<string, { scope: string; createdAt: number; reminder: Reminder }>();
  const ownedBy = (scope: string, id: string) => {
    const row = rows.get(id);
    return row && row.scope === scope && row.reminder.source === USER_SOURCE ? row : undefined;
  };
  return {
    async list(scope) {
      return [...rows.values()]
        .filter((row) => row.scope === scope && row.reminder.source === USER_SOURCE)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((row) => ({ ...row.reminder }));
    },
    async insert(scope, reminder, createdAt) {
      assertUserReminder(reminder);
      rows.set(reminder.id, { scope, createdAt, reminder: { ...reminder } });
    },
    async update(scope, reminder) {
      const row = ownedBy(scope, reminder.id);
      if (row) row.reminder = { ...reminder, source: USER_SOURCE };
    },
    async remove(scope, id) {
      if (ownedBy(scope, id)) rows.delete(id);
    },
    async saveServer(scope, reminder, createdAt) {
      assertServerReminder(reminder);
      const existing = rows.get(reminder.id);
      if (existing && existing.scope !== scope) throw new Error('row belongs to another scope');
      rows.set(reminder.id, {
        scope,
        createdAt: existing?.createdAt ?? createdAt,
        reminder: { ...reminder, source: USER_SOURCE },
      });
    },
  };
}

/** SQLite store. `open` defaults to the app database; tests pass their own connection. */
export function createSqliteReminderStore(open: () => Promise<Db> = getDatabase): ReminderStore {
  return {
    async list(scope) {
      const rows = await (await open()).getAllAsync<ReminderRow>(
        `SELECT * FROM reminders
         WHERE scope = ? AND source = ? ORDER BY created_at DESC, rowid DESC`,
        [scope, USER_SOURCE],
      );
      return rows.map(reminderFromRow);
    },
    async insert(scope, reminder, createdAt) {
      assertUserReminder(reminder);
      await (await open()).runAsync(
        `INSERT INTO reminders (id, scope, title, description, due_at, completed, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          reminder.id,
          scope,
          reminder.title,
          reminder.description,
          reminder.dueAt,
          reminder.completed ? 1 : 0,
          USER_SOURCE,
          createdAt,
        ],
      );
    },
    async update(scope, reminder) {
      await (await open()).runAsync(
        `UPDATE reminders SET title = ?, description = ?, due_at = ?, completed = ?
         WHERE id = ? AND scope = ? AND source = ?`,
        [
          reminder.title,
          reminder.description,
          reminder.dueAt,
          reminder.completed ? 1 : 0,
          reminder.id,
          scope,
          USER_SOURCE,
        ],
      );
    },
    async remove(scope, id) {
      await (await open()).runAsync('DELETE FROM reminders WHERE id = ? AND scope = ? AND source = ?', [
        id,
        scope,
        USER_SOURCE,
      ]);
    },
    async saveServer(scope, reminder, createdAt) {
      await upsertServerReminder(await open(), scope, reminder, createdAt);
    },
  };
}
