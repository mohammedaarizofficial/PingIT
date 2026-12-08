import type { Db } from './database';

/**
 * The synchronisation cursor for one account scope (the signed-in user id). Each account has its own
 * cursor, so accounts on one device never share a position. The guest scope never synchronises and
 * has no cursor.
 *
 * Cursor values are the backend `change_seq` of the last applied row. Write the cursor in the same
 * transaction as the reminder changes it covers (see `withTransaction`), so a page is either fully
 * applied with its cursor or not applied at all.
 */

const GUEST_SCOPE = 'guest';

function assertAccountScope(scope: string): void {
  if (scope.length === 0 || scope === GUEST_SCOPE) {
    throw new Error('A sync cursor belongs to a signed-in account scope.');
  }
}

/** The stored cursor for `scope`, or 0 when the account has never synchronised. */
export async function getSyncCursor(db: Db, scope: string): Promise<number> {
  assertAccountScope(scope);
  const row = await db.getFirstAsync<{ cursor: number }>('SELECT cursor FROM sync_state WHERE scope = ?', [
    scope,
  ]);
  return row?.cursor ?? 0;
}

/** Stores the cursor for `scope`. Rejects values that are not non-negative safe integers. */
export async function setSyncCursor(db: Db, scope: string, cursor: number): Promise<void> {
  assertAccountScope(scope);
  if (!Number.isSafeInteger(cursor) || cursor < 0) throw new Error('Invalid sync cursor.');
  await db.runAsync(
    `INSERT INTO sync_state (scope, cursor) VALUES (?, ?)
     ON CONFLICT (scope) DO UPDATE SET cursor = excluded.cursor`,
    [scope, cursor],
  );
}
