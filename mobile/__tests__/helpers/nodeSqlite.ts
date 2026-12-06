import fs from 'fs';
import os from 'os';
import path from 'path';

import { DatabaseSync } from 'node:sqlite';

import { applySchema, type Db } from '../../src/storage/database';

/**
 * Runs the app's real SQL on a real SQLite file through Node's built-in `node:sqlite`. Only the
 * connection is different from the device (expo-sqlite); the statements are the app's own. A restart
 * is simulated by opening the same file again.
 */
type Param = string | number | null;

/** Connections opened for each file, so cleanup can close them before deleting the file (Windows locks it). */
const connections = new Map<string, DatabaseSync[]>();

export function openNodeDb(file: string): Db {
  const db = new DatabaseSync(file);
  connections.set(file, [...(connections.get(file) ?? []), db]);
  return {
    async execAsync(sql: string) {
      db.exec(sql);
    },
    async runAsync(sql: string, params: readonly Param[] = []) {
      db.prepare(sql).run(...params);
    },
    async getAllAsync<T>(sql: string, params: readonly Param[] = []) {
      return db.prepare(sql).all(...params) as T[];
    },
    async getFirstAsync<T>(sql: string, params: readonly Param[] = []) {
      return (db.prepare(sql).get(...params) as T | undefined) ?? null;
    },
  };
}

/** A fresh database file in the OS temp directory, with the app schema applied. */
export async function newDatabaseFile(): Promise<{ file: string; open: () => Promise<Db>; cleanup: () => void }> {
  const file = path.join(os.tmpdir(), `pingit-test-${process.pid}-${Math.random().toString(36).slice(2)}.db`);
  const open = async () => {
    const db = openNodeDb(file);
    await applySchema(db);
    return db;
  };
  return {
    file,
    open,
    cleanup: () => {
      for (const db of connections.get(file) ?? []) db.close();
      connections.delete(file);
      for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
    },
  };
}
