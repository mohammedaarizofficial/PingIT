import { getDatabase, type Db } from '../../storage/database';
import type { Reminder } from '../../types/reminders';

/**
 * Source of truth for persisted reminders. Every row belongs to one scope (`guest` or a signed-in user
 * id). Every read, update and delete is restricted to the requested scope, so one account can never
 * read or change another account's reminders. Demo fixtures are never stored.
 */
export interface ReminderStore {
  list(scope: string): Promise<Reminder[]>;
  insert(scope: string, reminder: Reminder, createdAt: number): Promise<void>;
  /** Updates the mutable fields of a reminder in `scope`. Other scopes are untouched. */
  update(scope: string, reminder: Reminder): Promise<void>;
  remove(scope: string, id: string): Promise<void>;
}

type Row = {
  id: string;
  title: string;
  description: string;
  due_at: string | null;
  completed: number;
  source: string;
};

function toReminder(row: Row): Reminder {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    dueAt: row.due_at,
    completed: row.completed === 1,
    source: row.source === 'demo' ? 'demo' : 'user',
  };
}

/** In-memory store with the same scope rules. Used when persistence is not wanted. */
export function createMemoryReminderStore(): ReminderStore {
  const rows = new Map<string, { scope: string; createdAt: number; reminder: Reminder }>();
  return {
    async list(scope) {
      return [...rows.values()]
        .filter((row) => row.scope === scope)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((row) => ({ ...row.reminder }));
    },
    async insert(scope, reminder, createdAt) {
      rows.set(reminder.id, { scope, createdAt, reminder: { ...reminder } });
    },
    async update(scope, reminder) {
      const row = rows.get(reminder.id);
      if (row && row.scope === scope) row.reminder = { ...reminder };
    },
    async remove(scope, id) {
      const row = rows.get(id);
      if (row && row.scope === scope) rows.delete(id);
    },
  };
}

/** SQLite store. `open` defaults to the app database; tests pass their own connection. */
export function createSqliteReminderStore(open: () => Promise<Db> = getDatabase): ReminderStore {
  return {
    async list(scope) {
      const rows = await (await open()).getAllAsync<Row>(
        `SELECT id, title, description, due_at, completed, source FROM reminders
         WHERE scope = ? ORDER BY created_at DESC, rowid DESC`,
        [scope],
      );
      return rows.map(toReminder);
    },
    async insert(scope, reminder, createdAt) {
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
          reminder.source,
          createdAt,
        ],
      );
    },
    async update(scope, reminder) {
      await (await open()).runAsync(
        `UPDATE reminders SET title = ?, description = ?, due_at = ?, completed = ?
         WHERE id = ? AND scope = ?`,
        [reminder.title, reminder.description, reminder.dueAt, reminder.completed ? 1 : 0, reminder.id, scope],
      );
    },
    async remove(scope, id) {
      await (await open()).runAsync('DELETE FROM reminders WHERE id = ? AND scope = ?', [id, scope]);
    },
  };
}
