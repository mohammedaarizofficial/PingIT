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
}

const USER_SOURCE = 'user';

function assertUserReminder(reminder: Reminder): void {
  if (reminder.source !== USER_SOURCE) throw new Error('Only user reminders are stored.');
}

type Row = {
  id: string;
  title: string;
  description: string;
  due_at: string | null;
  completed: number;
};

function toReminder(row: Row): Reminder {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    dueAt: row.due_at,
    completed: row.completed === 1,
    source: USER_SOURCE,
  };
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
  };
}

/** SQLite store. `open` defaults to the app database; tests pass their own connection. */
export function createSqliteReminderStore(open: () => Promise<Db> = getDatabase): ReminderStore {
  return {
    async list(scope) {
      const rows = await (await open()).getAllAsync<Row>(
        `SELECT id, title, description, due_at, completed FROM reminders
         WHERE scope = ? AND source = ? ORDER BY created_at DESC, rowid DESC`,
        [scope, USER_SOURCE],
      );
      return rows.map(toReminder);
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
  };
}
