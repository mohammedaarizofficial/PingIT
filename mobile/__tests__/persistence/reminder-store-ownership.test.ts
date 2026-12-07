import { createSqliteReminderStore } from '../../src/features/reminders/reminderStore';
import type { Reminder } from '../../src/types/reminders';
import { newDatabaseFile } from '../helpers/nodeSqlite';

// The app's SQL runs on a real file through node:sqlite. expo-sqlite itself is not loaded under Jest.
jest.mock('expo-sqlite', () => ({}));

const user = (id: string, title: string): Reminder => ({
  id,
  title,
  description: '',
  dueAt: null,
  completed: false,
  source: 'user',
});

const demo: Reminder = {
  id: 'demo-1',
  title: 'Demo fixture',
  description: '',
  dueAt: null,
  completed: false,
  source: 'demo',
};

describe('reminder store ownership (SQLite, real file)', () => {
  it('refuses to insert a demo reminder, and stores nothing', async () => {
    const db = await newDatabaseFile();
    try {
      const store = createSqliteReminderStore(db.open);
      await expect(store.insert('guest', demo, 1)).rejects.toThrow('Only user reminders are stored.');
      expect(await store.list('guest')).toEqual([]);
    } finally {
      db.cleanup();
    }
  });

  it('never returns a demo row, even one written directly into the table', async () => {
    const db = await newDatabaseFile();
    try {
      const store = createSqliteReminderStore(db.open);
      await store.insert('guest', user('u1', 'Real'), 1);
      const connection = await db.open();
      await connection.runAsync(
        `INSERT INTO reminders (id, scope, title, description, due_at, completed, source, created_at)
         VALUES ('demo-x', 'guest', 'Injected demo', '', NULL, 0, 'demo', 2)`,
      );
      expect((await store.list('guest')).map((r) => r.id)).toEqual(['u1']);
    } finally {
      db.cleanup();
    }
  });

  it('cannot update or remove a demo row, even by its id and scope', async () => {
    const db = await newDatabaseFile();
    try {
      const store = createSqliteReminderStore(db.open);
      const connection = await db.open();
      await connection.runAsync(
        `INSERT INTO reminders (id, scope, title, description, due_at, completed, source, created_at)
         VALUES ('demo-x', 'guest', 'Injected demo', '', NULL, 0, 'demo', 2)`,
      );
      await store.update('guest', { ...demo, id: 'demo-x', title: 'Changed', completed: true });
      await store.remove('guest', 'demo-x');
      const rows = await connection.getAllAsync<{ title: string; completed: number }>(
        `SELECT title, completed FROM reminders WHERE id = 'demo-x'`,
      );
      expect(rows).toEqual([{ title: 'Injected demo', completed: 0 }]);
    } finally {
      db.cleanup();
    }
  });

  it('a stored user reminder is still updated and removed in its own scope only', async () => {
    const db = await newDatabaseFile();
    try {
      const store = createSqliteReminderStore(db.open);
      await store.insert('user-a', user('a1', 'Alex'), 1);
      await store.update('user-b', { ...user('a1', 'Hacked'), completed: true });
      await store.update('user-a', { ...user('a1', 'Alex, edited'), completed: true });
      expect(await store.list('user-a')).toEqual([expect.objectContaining({ title: 'Alex, edited', completed: true })]);
      await store.remove('user-b', 'a1');
      expect(await store.list('user-a')).toHaveLength(1);
      await store.remove('user-a', 'a1');
      expect(await store.list('user-a')).toEqual([]);
    } finally {
      db.cleanup();
    }
  });
});
