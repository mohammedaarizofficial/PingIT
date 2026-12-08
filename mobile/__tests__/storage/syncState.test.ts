import { withTransaction, type Db } from '../../src/storage/database';
import { getSyncCursor, setSyncCursor } from '../../src/storage/syncState';
import { newDatabaseFile } from '../helpers/nodeSqlite';

// The app's SQL runs on a real file through node:sqlite. expo-sqlite itself is not loaded under Jest.
jest.mock('expo-sqlite', () => ({}));

async function insertAccountReminder(db: Db, id: string, scope: string) {
  await db.runAsync(
    `INSERT INTO reminders (id, scope, title, description, due_at, completed, source, created_at)
     VALUES (?, ?, 'Title', 'Desc', NULL, 0, 'user', 1)`,
    [id, scope],
  );
}

async function reminderIds(db: Db, scope: string): Promise<string[]> {
  const rows = await db.getAllAsync<{ id: string }>('SELECT id FROM reminders WHERE scope = ? ORDER BY id', [scope]);
  return rows.map((row) => row.id);
}

describe('sync cursors', () => {
  let fixture: Awaited<ReturnType<typeof newDatabaseFile>>;

  beforeEach(async () => {
    fixture = await newDatabaseFile();
  });

  afterEach(() => {
    fixture.cleanup();
  });

  it('starts at zero for an account that has never synchronised', async () => {
    const db = await fixture.open();
    expect(await getSyncCursor(db, 'user-a')).toBe(0);
  });

  it('keeps one cursor per account: two accounts never share a position', async () => {
    const db = await fixture.open();

    await setSyncCursor(db, 'user-a', 5);
    await setSyncCursor(db, 'user-b', 9);

    expect(await getSyncCursor(db, 'user-a')).toBe(5);
    expect(await getSyncCursor(db, 'user-b')).toBe(9);

    await setSyncCursor(db, 'user-a', 12);
    expect(await getSyncCursor(db, 'user-a')).toBe(12);
    expect(await getSyncCursor(db, 'user-b')).toBe(9);
  });

  it('persists the cursor across a restart', async () => {
    const db = await fixture.open();
    await setSyncCursor(db, 'user-a', 42);

    const reopened = await fixture.open();

    expect(await getSyncCursor(reopened, 'user-a')).toBe(42);
  });

  it('never gives the guest scope a cursor', async () => {
    const db = await fixture.open();
    await expect(getSyncCursor(db, 'guest')).rejects.toThrow('signed-in account scope');
    await expect(setSyncCursor(db, 'guest', 1)).rejects.toThrow('signed-in account scope');
  });

  it('rejects values that are not non-negative safe integers', async () => {
    const db = await fixture.open();
    for (const bad of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(setSyncCursor(db, 'user-a', bad)).rejects.toThrow('Invalid sync cursor');
    }
    expect(await getSyncCursor(db, 'user-a')).toBe(0);
  });

  it('commits a cursor and the reminders it covers together', async () => {
    const db = await fixture.open();

    await withTransaction(db, async (tx) => {
      await insertAccountReminder(tx, 'r-1', 'user-a');
      await setSyncCursor(tx, 'user-a', 3);
    });

    expect(await reminderIds(db, 'user-a')).toEqual(['r-1']);
    expect(await getSyncCursor(db, 'user-a')).toBe(3);
  });

  it('rolls back the reminders and the cursor together when the transaction fails', async () => {
    const db = await fixture.open();
    await setSyncCursor(db, 'user-a', 3);

    await expect(
      withTransaction(db, async (tx) => {
        await insertAccountReminder(tx, 'r-2', 'user-a');
        await setSyncCursor(tx, 'user-a', 7);
        throw new Error('network dropped mid-page');
      }),
    ).rejects.toThrow('network dropped mid-page');

    expect(await reminderIds(db, 'user-a')).toEqual([]);
    expect(await getSyncCursor(db, 'user-a')).toBe(3);
  });

  it('rolls back a reminder write when a later cursor write in the same transaction is refused', async () => {
    const db = await fixture.open();

    await expect(
      withTransaction(db, async (tx) => {
        await insertAccountReminder(tx, 'r-3', 'user-a');
        await setSyncCursor(tx, 'user-a', -1);
      }),
    ).rejects.toThrow('Invalid sync cursor');

    expect(await reminderIds(db, 'user-a')).toEqual([]);
    expect(await getSyncCursor(db, 'user-a')).toBe(0);
  });

  it('serialises transactions: a second transaction starts only after the first has finished', async () => {
    const db = await fixture.open();
    const order: string[] = [];

    const first = withTransaction(db, async () => {
      order.push('first-start');
      await new Promise((resolve) => setTimeout(resolve, 10));
      order.push('first-end');
    });
    const second = withTransaction(db, async () => {
      order.push('second');
    });

    await Promise.all([first, second]);
    expect(order).toEqual(['first-start', 'first-end', 'second']);
  });
});
