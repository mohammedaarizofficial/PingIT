import { applySchema, SCHEMA_VERSION, type Db } from '../../src/storage/database';
import { newDatabaseFile, openNodeDb } from '../helpers/nodeSqlite';

// The app's SQL runs on a real file through node:sqlite. expo-sqlite itself is not loaded under Jest.
jest.mock('expo-sqlite', () => ({}));

/** The schema exactly as it shipped before versioning (user_version 0). Used to build an upgrade fixture. */
const PRE_VERSION_SCHEMA = `
  CREATE TABLE IF NOT EXISTS reminders (
    id TEXT PRIMARY KEY NOT NULL,
    scope TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    due_at TEXT,
    completed INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS reminders_scope_created ON reminders (scope, created_at);
  CREATE TABLE IF NOT EXISTS scheduled_notifications (
    reminder_id TEXT PRIMARY KEY NOT NULL,
    scope TEXT NOT NULL,
    notification_id TEXT NOT NULL,
    fire_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS geofence_events (
    reminder_id TEXT NOT NULL,
    place_id TEXT NOT NULL,
    occurred_at INTEGER NOT NULL,
    notification_id TEXT NOT NULL,
    PRIMARY KEY (reminder_id, place_id)
  );
`;

async function userVersion(db: Db): Promise<number> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  return row?.user_version ?? -1;
}

async function columns(db: Db, table: string): Promise<string[]> {
  const rows = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`);
  return rows.map((row) => row.name);
}

async function tableNames(db: Db): Promise<string[]> {
  const rows = await db.getAllAsync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  );
  return rows.map((row) => row.name);
}

async function insertReminder(db: Db, id: string, scope: string, source: 'user' | 'demo' = 'user') {
  await db.runAsync(
    `INSERT INTO reminders (id, scope, title, description, due_at, completed, source, created_at)
     VALUES (?, ?, 'Title', 'Desc', NULL, 0, ?, 1)`,
    [id, scope, source],
  );
}

describe('SQLite schema migrations', () => {
  let fixture: Awaited<ReturnType<typeof newDatabaseFile>>;

  beforeEach(async () => {
    fixture = await newDatabaseFile();
  });

  afterEach(() => {
    fixture.cleanup();
  });

  it('creates a fresh database at the current schema version with every table and column', async () => {
    const db = await fixture.open();

    expect(await userVersion(db)).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(3);
    expect(await tableNames(db)).toEqual(
      expect.arrayContaining([
        'reminders',
        'scheduled_notifications',
        'geofence_events',
        'sync_state',
        'geofence_regions',
        'geofence_region_reminders',
        'geofence_state',
      ]),
    );
    expect(await columns(db, 'reminders')).toEqual(
      expect.arrayContaining([
        'id',
        'scope',
        'title',
        'description',
        'due_at',
        'completed',
        'source',
        'created_at',
        'server_id',
        'lock_version',
        'change_seq',
        'trigger_type',
        'place_categories',
        'radius_m',
        'status',
        'snooze_until',
        'completed_at',
      ]),
    );
  });

  it('is idempotent: reopening an up-to-date database changes nothing', async () => {
    const db = await fixture.open();
    await insertReminder(db, 'guest-1', 'guest');

    const reopened = await fixture.open();

    expect(await userVersion(reopened)).toBe(SCHEMA_VERSION);
    const rows = await reopened.getAllAsync<{ id: string }>('SELECT id FROM reminders');
    expect(rows.map((row) => row.id)).toEqual(['guest-1']);
  });

  it('upgrades an unversioned database, clears account reminders and preserves guest, notification and geofence rows', async () => {
    // A database from before versioning: user_version 0, the original tables, and rows in each.
    const legacy = openNodeDb(fixture.file);
    await legacy.execAsync(PRE_VERSION_SCHEMA);
    await insertReminder(legacy, 'account-a-1', 'user-a');
    await insertReminder(legacy, 'account-b-1', 'user-b');
    await insertReminder(legacy, 'guest-1', 'guest');
    await legacy.runAsync(
      'INSERT INTO scheduled_notifications (reminder_id, scope, notification_id, fire_at) VALUES (?, ?, ?, ?)',
      ['account-a-1', 'user-a', 'n-1', '2026-12-09T09:00'],
    );
    await legacy.runAsync(
      'INSERT INTO geofence_events (reminder_id, place_id, occurred_at, notification_id) VALUES (?, ?, ?, ?)',
      ['account-a-1', 'place-1', 1, 'g-1'],
    );
    expect(await userVersion(legacy)).toBe(0);

    const db = await fixture.open();

    expect(await userVersion(db)).toBe(SCHEMA_VERSION);
    const reminders = await db.getAllAsync<{ id: string; scope: string }>('SELECT id, scope FROM reminders');
    expect(reminders).toEqual([{ id: 'guest-1', scope: 'guest' }]);
    expect(await db.getAllAsync('SELECT reminder_id FROM scheduled_notifications')).toHaveLength(1);
    expect(await db.getAllAsync('SELECT reminder_id FROM geofence_events')).toHaveLength(1);
    expect(await columns(db, 'reminders')).toContain('change_seq');
  });

  it('a failed upgrade rolls back its own migration and keeps the last completed version', async () => {
    const legacy = openNodeDb(fixture.file);
    await legacy.execAsync(PRE_VERSION_SCHEMA);
    await insertReminder(legacy, 'account-a-1', 'user-a');

    // Run the version-2 statements (the ALTER TABLEs and sync_state), then fail. The rollback must undo them.
    const failing: Db = {
      ...legacy,
      execAsync: async (sql: string) => {
        await legacy.execAsync(sql);
        if (sql.includes('CREATE TABLE IF NOT EXISTS sync_state')) throw new Error('disk full');
      },
    };

    await expect(applySchema(failing)).rejects.toThrow('disk full');

    // Version 1 is its own completed migration, so it is recorded. Version 2 is rolled back entirely.
    expect(await userVersion(legacy)).toBe(1);
    expect(await columns(legacy, 'reminders')).not.toContain('change_seq');
    expect(await tableNames(legacy)).not.toContain('sync_state');
    const rows = await legacy.getAllAsync<{ id: string }>('SELECT id FROM reminders');
    expect(rows.map((row) => row.id)).toEqual(['account-a-1']);
  });
});
