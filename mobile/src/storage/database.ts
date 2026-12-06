import * as SQLite from 'expo-sqlite';

/**
 * The single local database. The reminder store owns `reminders`; the notification store owns its
 * bookkeeping tables. Neither stores coordinates or place names.
 */
export const DATABASE_NAME = 'pingit.db';

/** A minimal view of expo-sqlite used by the stores. Tests supply a Node implementation of it. */
export interface Db {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params?: readonly (string | number | null)[]): Promise<unknown>;
  getAllAsync<T>(sql: string, params?: readonly (string | number | null)[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, params?: readonly (string | number | null)[]): Promise<T | null>;
}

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

/** Creates the tables if they do not exist. Safe to run on every open. */
export async function applySchema(db: Db): Promise<void> {
  await db.execAsync(SCHEMA_SQL);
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
