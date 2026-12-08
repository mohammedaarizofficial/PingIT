import { ApiError } from '../services/http';
import { withTransaction, type Db } from '../storage/database';
import { getSyncCursor, setSyncCursor } from '../storage/syncState';

import { upsertServerReminder } from '../features/reminders/reminderStore';

import { classifySyncItem, type SyncRecord } from './mapping';

/**
 * Pull synchronisation of one account's reminders from `GET /api/v1/sync` (M2.5). Server changes only:
 * no online writes, no offline queue.
 *
 * Each page is applied in one SQLite transaction together with the account cursor. The cursor moves
 * only after that transaction commits, so a failed page leaves the previous cursor and the previous
 * rows in place. Account isolation is enforced at every write: rows are keyed by the account scope,
 * tombstones delete only the row of that scope, and nothing is written once the scope is no longer
 * active.
 *
 * A valid full-resync envelope (`full_resync_required: true`, no rows, cursor 0, no more pages) resets the
 * account instead: its server-synced rows are removed and its cursor set to zero in one transaction, and
 * the run then pulls the fresh snapshot from zero. At most one reset happens per run.
 */

export const SYNC_PAGE_LIMIT = 100;
const GUEST_SCOPE = 'guest';

export type PullStatus = 'completed' | 'skipped' | 'stopped' | 'unauthorized' | 'offline' | 'failed';

export type PullOutcome = {
  status: PullStatus;
  /** Pages fetched and committed by this run. */
  pages: number;
  /** Live reminders written by this run. */
  applied: number;
  /** Tombstones applied by this run. */
  deleted: number;
  /** Why a `failed` run failed. Never contains tokens, headers or response bodies. */
  reason?: string;
};

export type PullDeps = {
  /** The app database, or a test connection. */
  open: () => Promise<Db>;
  /** An authenticated GET (bearer token and X-Device-Id), returning the parsed JSON body. */
  fetchPage: (path: string) => Promise<unknown>;
  /** The active account's IANA timezone, or null when the active account is not `scope`. */
  accountTimeZone: () => string | null;
  /** True while `scope` is still the active, signed-in, non-logging-out account. */
  isActive: () => boolean;
  now?: () => number;
  /** Called after each committed page, so the UI can read the new rows. */
  onApplied?: () => void;
};

/** Raised inside a transaction when the scope stops being active. The transaction then rolls back. */
class SyncStopped extends Error {}

const inFlight = new Map<string, Promise<PullOutcome>>();

function outcome(status: PullStatus, totals?: Totals, reason?: string): PullOutcome {
  return {
    status,
    pages: totals?.pages ?? 0,
    applied: totals?.applied ?? 0,
    deleted: totals?.deleted ?? 0,
    ...(reason === undefined ? {} : { reason }),
  };
}

type Totals = { pages: number; applied: number; deleted: number };

/**
 * Pulls every page for `scope` until `has_more` is false. Only one run per scope is in flight at a time:
 * a second call for the same scope returns the running one. The guest scope never synchronises.
 */
export function pullReminders(scope: string, deps: PullDeps): Promise<PullOutcome> {
  if (scope.length === 0 || scope === GUEST_SCOPE) return Promise.resolve(outcome('skipped'));
  const running = inFlight.get(scope);
  if (running) return running;
  const run = runPull(scope, deps).finally(() => inFlight.delete(scope));
  inFlight.set(scope, run);
  return run;
}

async function runPull(scope: string, deps: PullDeps): Promise<PullOutcome> {
  const totals: Totals = { pages: 0, applied: 0, deleted: 0 };
  // At most one full recovery per run. A second request for it stops the run instead of looping.
  let resetDone = false;
  try {
    const db = await deps.open();
    for (;;) {
      if (!deps.isActive()) return outcome('stopped', totals);
      const timeZone = deps.accountTimeZone();
      if (timeZone === null) return outcome('stopped', totals);

      const cursor = await getSyncCursor(db, scope);
      const raw = await deps.fetchPage(`/api/v1/sync?cursor=${cursor}&limit=${SYNC_PAGE_LIMIT}`);

      const parsed = parsePage(raw, cursor, timeZone);
      if (!parsed.ok) return outcome('failed', totals, parsed.reason);

      if (parsed.value.kind === 'resync') {
        // Asked for at cursor zero, or again in this run: a protocol failure, not a recovery to repeat.
        if (cursor === 0 || resetDone) return outcome('failed', totals, 'resync_loop');
        await resetForFullResync(db, scope, deps);
        resetDone = true;
        deps.onApplied?.();
        continue;
      }

      const page = parsed.value;
      const written = await applyPage(db, scope, page, deps);
      totals.pages += 1;
      totals.applied += written.applied;
      totals.deleted += written.deleted;
      deps.onApplied?.();

      if (!page.hasMore) return outcome('completed', totals);
    }
  } catch (error) {
    return classifyFailure(error, totals);
  }
}

// -- Page validation -------------------------------------------------------------------------

type Page = { kind: 'page'; records: SyncRecord[]; cursor: number; hasMore: boolean };

/** The server asks for a fresh initial snapshot. Nothing else from that response is used. */
type ResyncRequest = { kind: 'resync' };

/** A page result. `reason` is a short code, never response content. */
type PageResult = { ok: true; value: Page | ResyncRequest } | { ok: false; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates a whole page before anything is written. Any defect (a wrong shape, an entry that does not
 * map, a change sequence that does not increase, a cursor that does not match the last row) refuses
 * the page, and the cursor does not move.
 */
function parsePage(raw: unknown, requestCursor: number, timeZone: string): PageResult {
  const fail = (reason: string): PageResult => ({ ok: false, reason });
  if (!isRecord(raw)) return fail('invalid_response');

  const { reminders, cursor, has_more, full_resync_required } = raw;
  if (typeof full_resync_required !== 'boolean') return fail('invalid_response');
  if (full_resync_required) {
    // A full resynchronisation is accepted only in its exact form: no rows, cursor zero, no more pages.
    if (!Array.isArray(reminders) || reminders.length !== 0) return fail('invalid_response');
    if (cursor !== 0 || has_more !== false) return fail('invalid_response');
    return { ok: true, value: { kind: 'resync' } };
  }
  if (!Array.isArray(reminders)) return fail('invalid_response');
  if (typeof cursor !== 'number' || !Number.isSafeInteger(cursor) || cursor < requestCursor) {
    return fail('invalid_response');
  }
  if (typeof has_more !== 'boolean') return fail('invalid_response');

  const records: SyncRecord[] = [];
  let previous = requestCursor;
  for (const item of reminders) {
    const mapped = classifySyncItem(item, timeZone);
    if (!mapped.ok) return fail(`invalid_item:${mapped.reason}`);
    const seq = mapped.value.changeSeq;
    if (seq <= previous) return fail('invalid_response');
    previous = seq;
    records.push(mapped.value);
  }

  // With no rows the cursor stays where it was. With rows it is the last row's sequence.
  if (records.length === 0 ? cursor !== requestCursor : cursor !== previous) return fail('invalid_response');
  // A page that says "more" must move the cursor, or the loop would never end.
  if (has_more && cursor === requestCursor) return fail('invalid_response');

  return { ok: true, value: { kind: 'page', records, cursor, hasMore: has_more } };
}

// -- Atomic application ----------------------------------------------------------------------

/**
 * Applies one validated page and its cursor in one transaction. Live reminders are upserted and
 * tombstones delete only the matching row of this scope. A row that already exists under another scope
 * is never taken over: the page fails and nothing is written.
 */
function applyPage(
  db: Db,
  scope: string,
  page: Page,
  deps: PullDeps,
): Promise<{ applied: number; deleted: number }> {
  const now = deps.now ?? Date.now;
  return withTransaction(db, async (tx) => {
    // Checked again inside the transaction: the scope may have changed while this page was waiting.
    if (!deps.isActive()) throw new SyncStopped('scope changed');

    let applied = 0;
    let deleted = 0;
    for (const record of page.records) {
      if (record.kind === 'live') {
        await upsertServerReminder(tx, scope, record.reminder, now());
        applied += 1;
      } else {
        await tx.runAsync('DELETE FROM reminders WHERE id = ? AND scope = ?', [record.id, scope]);
        deleted += 1;
      }
    }
    await setSyncCursor(tx, scope, page.cursor);
    return { applied, deleted };
  });
}

/**
 * Full recovery: removes this account's server-synced reminders and resets its cursor to zero, in one
 * transaction. Only rows of `scope` that have a server identity are deleted. Local-only rows, other
 * accounts, the guest scope, notifications, geofence records and credentials are not touched. Nothing is
 * written once the scope is no longer active. The caller reloads the list, then pulls from zero.
 */
function resetForFullResync(db: Db, scope: string, deps: PullDeps): Promise<void> {
  return withTransaction(db, async (tx) => {
    if (!deps.isActive()) throw new SyncStopped('scope changed');
    await tx.runAsync('DELETE FROM reminders WHERE scope = ? AND server_id IS NOT NULL', [scope]);
    await setSyncCursor(tx, scope, 0);
  });
}

// -- Failure classification ------------------------------------------------------------------

function classifyFailure(error: unknown, totals: Totals): PullOutcome {
  if (error instanceof SyncStopped) return outcome('stopped', totals);
  if (error instanceof ApiError) {
    if (error.kind === 'unauthorized') return outcome('unauthorized', totals);
    if (error.kind === 'network') return outcome('offline', totals);
    return outcome('failed', totals, error.kind);
  }
  return outcome('failed', totals, 'storage');
}
