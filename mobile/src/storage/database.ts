import * as SQLite from 'expo-sqlite';

/**
 * The single local database. The reminder store owns `reminders` and `sync_state`; the notification
 * store owns its bookkeeping tables. Neither stores coordinates or place names.
 */
export const DATABASE_NAME = 'pingit.db';

/** A minimal view of expo-sqlite used by the stores. Tests supply a Node implementation of it. */
export interface Db {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params?: readonly (string | number | null)[]): Promise<unknown>;
  getAllAsync<T>(sql: string, params?: readonly (string | number | null)[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, params?: readonly (string | number | null)[]): Promise<T | null>;
}

/**
 * Version 1: the original schema. Idempotent, so a database created before versioning existed (where
 * `user_version` is still 0) is brought up to date by the same statements.
 */
export const SCHEMA_SQL = `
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

/**
 * Version 2: backend synchronisation foundation (M2.3).
 *
 * - Reminder columns for the server identity and sync position (`server_id`, `lock_version`,
 *   `change_seq`), and the server-backed time and location fields and status.
 * - `sync_state`: one cursor per account scope. The guest scope never synchronises.
 * - Account-scoped reminder rows are test data and are cleared. Guest rows, notification rows,
 *   geofence rows and credentials are not touched.
 */
const SYNC_FOUNDATION_SQL = `
  ALTER TABLE reminders ADD COLUMN server_id TEXT;
  ALTER TABLE reminders ADD COLUMN lock_version INTEGER;
  ALTER TABLE reminders ADD COLUMN change_seq INTEGER;
  ALTER TABLE reminders ADD COLUMN trigger_type TEXT;
  ALTER TABLE reminders ADD COLUMN place_categories TEXT;
  ALTER TABLE reminders ADD COLUMN radius_m INTEGER;
  ALTER TABLE reminders ADD COLUMN status TEXT;
  ALTER TABLE reminders ADD COLUMN snooze_until TEXT;
  ALTER TABLE reminders ADD COLUMN completed_at TEXT;
  CREATE UNIQUE INDEX IF NOT EXISTS reminders_scope_server_id ON reminders (scope, server_id)
    WHERE server_id IS NOT NULL;
  CREATE TABLE IF NOT EXISTS sync_state (
    scope TEXT PRIMARY KEY NOT NULL,
    cursor INTEGER NOT NULL DEFAULT 0 CHECK (cursor >= 0)
  );
`;

/**
 * Version 3: device-local geofence region state (M15B2). Additive only: no existing table or row is changed.
 *
 * - `geofence_regions`: one row per planned region (one place). Holds place data only: the place id,
 *   provider, coordinates and categories (needed to re-match reminders without refetching), and the
 *   effective radius. It never holds the user's own position.
 * - `geofence_region_reminders`: which reminders a region serves, by reminder id only. Reminder content
 *   stays in `reminders`.
 * - `geofence_state`: small key/value bookkeeping, used for the snapshot of regions last applied to the OS.
 */
const GEOFENCE_REGIONS_SQL = `
  CREATE TABLE IF NOT EXISTS geofence_regions (
    region_id TEXT PRIMARY KEY NOT NULL,
    place_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    categories TEXT NOT NULL,
    radius_m INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS geofence_region_reminders (
    region_id TEXT NOT NULL,
    reminder_id TEXT NOT NULL,
    PRIMARY KEY (region_id, reminder_id)
  );
  CREATE INDEX IF NOT EXISTS geofence_region_reminders_reminder ON geofence_region_reminders (reminder_id);
  CREATE TABLE IF NOT EXISTS geofence_state (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );
`;

type Migration = { readonly version: number; readonly up: (db: Db) => Promise<void> };

/** Ordered schema versions. A version is recorded in `PRAGMA user_version` in the same transaction. */
export const MIGRATIONS: readonly Migration[] = [
  { version: 1, up: (db) => db.execAsync(SCHEMA_SQL) },
  {
    version: 2,
    up: async (db) => {
      await db.execAsync(SYNC_FOUNDATION_SQL);
      // Account reminder rows are disposable test data. Guest rows (scope `guest`) are kept.
      await db.runAsync("DELETE FROM reminders WHERE scope <> 'guest'");
    },
  },
  { version: 3, up: (db) => db.execAsync(GEOFENCE_REGIONS_SQL) },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

let queue: Promise<unknown> = Promise.resolve();

/**
 * Runs `fn` inside one `BEGIN IMMEDIATE` transaction. Everything `fn` writes commits together, or
 * nothing does: an error in `fn` rolls the whole transaction back and is rethrown. Transactions are
 * serialised, so two cannot interleave on the connection. Do not call `withTransaction` from inside
 * `fn`, because the nested call would wait for the outer one to finish.
 */
export function withTransaction<T>(db: Db, fn: (tx: Db) => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      const result = await fn(db);
      await db.execAsync('COMMIT');
      return result;
    } catch (error) {
      await db.execAsync('ROLLBACK').catch(() => undefined);
      throw error;
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

/**
 * Brings the database to `SCHEMA_VERSION`. Each pending migration runs in its own transaction with its
 * `user_version` update, so a failed upgrade leaves the previous version intact. Safe to run on every
 * open: a database already at the current version is not changed.
 */
export async function applySchema(db: Db): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const current = row?.user_version ?? 0;
  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue;
    await withTransaction(db, async (tx) => {
      await migration.up(tx);
      await tx.execAsync(`PRAGMA user_version = ${migration.version}`);
    });
  }
}

let opening: Promise<Db> | null = null;

/** The app's database, opened once. A failed open is retried on the next call. */
export function getDatabase(): Promise<Db> {
  opening ??= SQLite.openDatabaseAsync(DATABASE_NAME)
    .then(async (database) => {
      const db = database as unknown as Db;
      await applySchema(db);
      return db;
    })
    .catch((error: unknown) => {
      opening = null;
      throw error;
    });
  return opening;
}
