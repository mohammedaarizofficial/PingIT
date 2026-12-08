import { ApiError } from '../../src/services/http';
import { isDisplayable } from '../../src/features/reminders/RemindersProvider';
import { createSqliteReminderStore } from '../../src/features/reminders/reminderStore';
import { pullReminders, type PullDeps } from '../../src/sync/reminderSync';
import { type Db } from '../../src/storage/database';
import { getSyncCursor, setSyncCursor } from '../../src/storage/syncState';
import { newDatabaseFile } from '../helpers/nodeSqlite';

// The app's SQL runs on a real file through node:sqlite. expo-sqlite itself is not loaded under Jest.
jest.mock('expo-sqlite', () => ({}));

const ALICE = 'user-alice';
const BOB = 'user-bob';
const TZ = 'Europe/Berlin';
const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function live(n: number, seq: number, overrides: Record<string, unknown> = {}) {
  return {
    id: UUID(n),
    task: `Task ${n}`,
    notes: null,
    trigger_type: 'time',
    scheduled_at: '2026-12-09T09:30:00.000000Z',
    place_categories: [],
    radius_m: 200,
    status: 'active',
    snooze_until: null,
    completed_at: null,
    lock_version: 1,
    inserted_at: '2026-12-08T08:00:00.000000Z',
    updated_at: '2026-12-08T08:00:00.000000Z',
    change_seq: seq,
    ...overrides,
  };
}

function tombstone(n: number, seq: number) {
  return {
    id: UUID(n),
    deleted: true,
    deleted_at: '2026-12-09T10:00:00.000000Z',
    lock_version: 2,
    change_seq: seq,
  };
}

function page(reminders: unknown[], cursor: number, hasMore = false) {
  return { reminders, cursor, has_more: hasMore, full_resync_required: false };
}

function resync() {
  return { reminders: [], cursor: 0, has_more: false, full_resync_required: true };
}

type Harness = {
  /** Every request path, in order. */
  paths: string[];
  /** Scripts the next network responses (a value that is an Error is thrown instead). */
  respond: (responses: unknown[]) => void;
  /** Pull dependencies with a scripted, recording network and the test database. */
  deps: (scope: string, overrides?: Partial<PullDeps>) => PullDeps;
  /** A connection to the test database (the schema is applied on open). */
  db: () => Promise<Db>;
  cleanup: () => void;
};

function harness(): Harness {
  let fixture: Awaited<ReturnType<typeof newDatabaseFile>> | null = null;
  const paths: string[] = [];
  let queue: unknown[] = [];
  const open = async (): Promise<Db> => {
    fixture ??= await newDatabaseFile();
    return fixture.open();
  };
  return {
    paths,
    respond: (responses) => {
      queue = [...responses];
    },
    db: open,
    deps: (_scope, overrides = {}) => ({
      open,
      fetchPage: async (path: string) => {
        paths.push(path);
        if (queue.length === 0) throw new Error('no response scripted');
        const next = queue.shift();
        if (next instanceof Error) throw next;
        return next;
      },
      accountTimeZone: () => TZ,
      isActive: () => true,
      now: () => 1_700_000_000_000,
      ...overrides,
    }),
    cleanup: () => fixture?.cleanup(),
  };
}

async function rows(db: Db, scope: string): Promise<{ id: string; title: string; status: string | null }[]> {
  return db.getAllAsync('SELECT id, title, status FROM reminders WHERE scope = ? ORDER BY id', [scope]);
}

describe('pull synchronisation', () => {
  let h: Harness;

  beforeEach(() => {
    h = harness();
  });

  afterEach(() => {
    h.cleanup();
  });

  it('1. initial cursor-zero sync stores the live snapshot and advances to the last change_seq', async () => {
    h.respond([page([live(1, 1), live(2, 2)], 2)]);
    const deps = h.deps(ALICE);

    const outcome = await pullReminders(ALICE, deps);

    expect(h.paths).toEqual(['/api/v1/sync?cursor=0&limit=100']);
    expect(outcome).toMatchObject({ status: 'completed', pages: 1, applied: 2, deleted: 0 });
    const db = await h.db();
    expect(await rows(db, ALICE)).toEqual([
      { id: UUID(1), title: 'Task 1', status: 'active' },
      { id: UUID(2), title: 'Task 2', status: 'active' },
    ]);
    expect(await getSyncCursor(db, ALICE)).toBe(2);
  });

  it('2. an incremental sync requests from the saved cursor', async () => {
    const db = await h.db();
    await setSyncCursor(db, ALICE, 5);
    h.respond([page([live(3, 6)], 6)]);

    await pullReminders(ALICE, h.deps(ALICE));

    expect(h.paths).toEqual(['/api/v1/sync?cursor=5&limit=100']);
    expect(await getSyncCursor(db, ALICE)).toBe(6);
  });

  it('3. follows has_more across pages, using each page cursor for the next request', async () => {
    h.respond([page([live(1, 1), live(2, 2)], 2, true), page([live(3, 4)], 4, false)]);

    const outcome = await pullReminders(ALICE, h.deps(ALICE));

    expect(h.paths).toEqual(['/api/v1/sync?cursor=0&limit=100', '/api/v1/sync?cursor=2&limit=100']);
    expect(outcome).toMatchObject({ status: 'completed', pages: 2, applied: 3 });
    expect(await getSyncCursor(await h.db(), ALICE)).toBe(4);
  });

  it('4. the cursor is already advanced when each page is reported as applied', async () => {
    h.respond([page([live(1, 1)], 1, true), page([live(2, 2)], 2)]);
    const seen: number[] = [];
    const db = await h.db();

    await pullReminders(
      ALICE,
      h.deps(ALICE, { onApplied: () => void getSyncCursor(db, ALICE).then((c) => seen.push(c)) }),
    );

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen).toEqual([1, 2]);
  });

  it('5. tombstones delete only the matching row and never store the deleted task text', async () => {
    h.respond([page([live(1, 1), live(2, 2)], 2)]);
    await pullReminders(ALICE, h.deps(ALICE));

    h.respond([page([tombstone(1, 3)], 3)]);
    const outcome = await pullReminders(ALICE, h.deps(ALICE));

    expect(outcome).toMatchObject({ status: 'completed', deleted: 1 });
    expect((await rows(await h.db(), ALICE)).map((r) => r.id)).toEqual([UUID(2)]);
  });

  it('6. a failing write rolls back the whole page', async () => {
    const real = await h.db();
    let inserts = 0;
    const failing: Db = {
      ...real,
      runAsync: async (sql, params) => {
        if (sql.includes('INSERT INTO reminders')) {
          inserts += 1;
          if (inserts === 2) throw new Error('disk I/O error');
        }
        return real.runAsync(sql, params);
      },
    };
    h.respond([page([live(1, 1), live(2, 2)], 2)]);

    const outcome = await pullReminders(ALICE, h.deps(ALICE, { open: async () => failing }));

    expect(outcome).toMatchObject({ status: 'failed', reason: 'storage', applied: 0 });
    expect(await rows(real, ALICE)).toEqual([]);
  });

  it('7. the cursor stays unchanged when a page fails, including a malformed page', async () => {
    const db = await h.db();
    await setSyncCursor(db, ALICE, 4);

    // A malformed page: the change sequence does not increase, so nothing is written.
    h.respond([page([live(1, 6), live(2, 5)], 5)]);
    const malformed = await pullReminders(ALICE, h.deps(ALICE));
    expect(malformed.status).toBe('failed');
    expect(await getSyncCursor(db, ALICE)).toBe(4);
    expect(await rows(db, ALICE)).toEqual([]);

    // A page whose cursor does not match its last row is refused the same way.
    h.respond([page([live(1, 6)], 9)]);
    const mismatch = await pullReminders(ALICE, h.deps(ALICE));
    expect(mismatch.status).toBe('failed');
    expect(await getSyncCursor(db, ALICE)).toBe(4);
  });

  it('8. two accounts keep independent cursors, and one account never changes the other', async () => {
    h.respond([page([live(1, 1)], 1)]);
    await pullReminders(ALICE, h.deps(ALICE));
    h.respond([page([live(2, 2), live(3, 3)], 3)]);
    await pullReminders(BOB, h.deps(BOB));

    const db = await h.db();
    expect(await getSyncCursor(db, ALICE)).toBe(1);
    expect(await getSyncCursor(db, BOB)).toBe(3);

    // Alice's tombstone names Bob's reminder: it must not delete Bob's row.
    h.respond([page([tombstone(2, 4)], 4)]);
    await pullReminders(ALICE, h.deps(ALICE));
    expect((await rows(db, BOB)).map((r) => r.id)).toEqual([UUID(2), UUID(3)]);
  });

  it('8b. a page that would take over another account\'s row is refused and writes nothing', async () => {
    h.respond([page([live(7, 1)], 1)]);
    await pullReminders(BOB, h.deps(BOB));

    h.respond([page([live(7, 2, { task: 'takeover' })], 2)]);
    const outcome = await pullReminders(ALICE, h.deps(ALICE));

    expect(outcome.status).toBe('failed');
    const db = await h.db();
    expect(await rows(db, BOB)).toEqual([{ id: UUID(7), title: 'Task 7', status: 'active' }]);
    expect(await getSyncCursor(db, ALICE)).toBe(0);
  });

  it('9. the guest scope never makes a network request', async () => {
    const fetchPage = jest.fn();
    const open = jest.fn();

    const outcome = await pullReminders('guest', h.deps('guest', { fetchPage, open }));

    expect(outcome.status).toBe('skipped');
    expect(fetchPage).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it('10. an account change during an in-flight request discards the result', async () => {
    let active = true;
    h.respond([page([live(1, 1)], 1)]);
    const deps = h.deps(ALICE, {
      isActive: () => active,
      fetchPage: async (path: string) => {
        h.paths.push(path);
        active = false; // the user signs out (or switches account) while the page is on its way
        return page([live(1, 1)], 1);
      },
    });

    const outcome = await pullReminders(ALICE, deps);

    expect(outcome.status).toBe('stopped');
    const db = await h.db();
    expect(await rows(db, ALICE)).toEqual([]);
    expect(await getSyncCursor(db, ALICE)).toBe(0);
  });

  it('11. a pending logout stops sync before any request', async () => {
    const fetchPage = jest.fn();

    const outcome = await pullReminders(ALICE, h.deps(ALICE, { isActive: () => false, fetchPage }));

    expect(outcome.status).toBe('stopped');
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it('12. HTTP 401 stops the run without retrying and keeps the cursor', async () => {
    const db = await h.db();
    await setSyncCursor(db, ALICE, 2);
    h.respond([new ApiError('unauthorized', 'Authentication failed.', { status: 401 })]);

    const outcome = await pullReminders(ALICE, h.deps(ALICE));

    expect(outcome.status).toBe('unauthorized');
    expect(h.paths).toHaveLength(1);
    expect(await getSyncCursor(db, ALICE)).toBe(2);
  });

  it('13. offline failure keeps the cached reminders and the cursor', async () => {
    h.respond([page([live(1, 1)], 1)]);
    await pullReminders(ALICE, h.deps(ALICE));
    h.respond([new ApiError('network', 'Could not reach the server.')]);

    const outcome = await pullReminders(ALICE, h.deps(ALICE));

    expect(outcome.status).toBe('offline');
    const db = await h.db();
    expect(await rows(db, ALICE)).toEqual([{ id: UUID(1), title: 'Task 1', status: 'active' }]);
    expect(await getSyncCursor(db, ALICE)).toBe(1);
  });

  it('14. a cancelled reminder is stored with its status and is not displayed as active', async () => {
    h.respond([page([live(1, 1), live(2, 2, { status: 'cancelled' })], 2)]);
    await pullReminders(ALICE, h.deps(ALICE));

    const stored = await createSqliteReminderStore(h.db).list(ALICE);
    const cancelled = stored.find((r) => r.id === UUID(2));
    expect(cancelled?.status).toBe('cancelled');
    expect(cancelled && isDisplayable(cancelled)).toBe(false);
    expect(isDisplayable(stored.find((r) => r.id === UUID(1))!)).toBe(true);
  });

  it('15. overlapping runs for one account share one request', async () => {
    // The response is held by a gate created up front, so the test can release it after both calls start.
    let release!: (value: unknown) => void;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const fetchPage = jest.fn(() => gate);
    const deps = h.deps(ALICE, { fetchPage });

    const first = pullReminders(ALICE, deps);
    const second = pullReminders(ALICE, deps);

    release(page([live(1, 1)], 1));
    const [a, b] = await Promise.all([first, second]);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(a.status).toBe('completed');
  });
});
describe('full recovery and multi-page failure', () => {
  let h: Harness;

  beforeEach(() => {
    h = harness();
  });

  afterEach(() => {
    h.cleanup();
  });

  /** Inserts a row directly, so the test controls scope, source and server identity. */
  async function insertRow(db: Db, scope: string, id: string, options: { serverId?: string; source?: string } = {}) {
    await db.runAsync(
      `INSERT INTO reminders (id, scope, title, description, due_at, completed, source, created_at, server_id)
       VALUES (?, ?, ?, '', NULL, 0, ?, 1, ?)`,
      [id, scope, `Title ${id}`, options.source ?? 'user', options.serverId ?? null],
    );
  }

  async function idsIn(db: Db, scope: string): Promise<string[]> {
    const rows = await db.getAllAsync<{ id: string }>('SELECT id FROM reminders WHERE scope = ? ORDER BY id', [scope]);
    return rows.map((row) => row.id);
  }

  it("1. a full-resync envelope removes only this account's server-synced rows and resets its cursor", async () => {
    const db = await h.db();
    await insertRow(db, ALICE, UUID(10), { serverId: UUID(10) });
    await insertRow(db, ALICE, 'local-only');
    await setSyncCursor(db, ALICE, 7);
    h.respond([resync(), page([live(3, 1)], 1)]);

    const outcome = await pullReminders(ALICE, h.deps(ALICE));

    expect(outcome).toMatchObject({ status: 'completed' });
    expect(await idsIn(db, ALICE)).toEqual([UUID(3), 'local-only']);
    expect(await getSyncCursor(db, ALICE)).toBe(1);
  });

  it("2. another account's rows and cursor are unchanged by this account's recovery", async () => {
    const db = await h.db();
    await insertRow(db, BOB, UUID(20), { serverId: UUID(20) });
    await setSyncCursor(db, BOB, 9);
    await insertRow(db, ALICE, UUID(10), { serverId: UUID(10) });
    await setSyncCursor(db, ALICE, 7);
    h.respond([resync(), page([], 0)]);

    await pullReminders(ALICE, h.deps(ALICE));

    expect(await idsIn(db, BOB)).toEqual([UUID(20)]);
    expect(await getSyncCursor(db, BOB)).toBe(9);
  });

  it('3. guest and demo rows are never removed by an account recovery', async () => {
    const db = await h.db();
    await insertRow(db, 'guest', 'guest-1');
    await insertRow(db, 'guest', 'demo-1', { source: 'demo' });
    // Synthetic: a guest row that carries a server identity is still outside the account scope.
    await insertRow(db, 'guest', UUID(30), { serverId: UUID(30) });
    await insertRow(db, ALICE, UUID(10), { serverId: UUID(10) });
    await setSyncCursor(db, ALICE, 7);
    h.respond([resync(), page([], 0)]);

    await pullReminders(ALICE, h.deps(ALICE));

    expect(await idsIn(db, 'guest')).toEqual([UUID(30), 'demo-1', 'guest-1'].sort());
  });

  it('4. account-local rows without a server identity survive the recovery', async () => {
    const db = await h.db();
    await insertRow(db, ALICE, 'local-a');
    await insertRow(db, ALICE, 'local-b');
    await insertRow(db, ALICE, UUID(10), { serverId: UUID(10) });
    await setSyncCursor(db, ALICE, 7);
    h.respond([resync(), page([], 0)]);

    await pullReminders(ALICE, h.deps(ALICE));

    expect(await idsIn(db, ALICE)).toEqual(['local-a', 'local-b']);
  });

  it('5. after recovery the run requests cursor zero and applies the fresh snapshot', async () => {
    const db = await h.db();
    await insertRow(db, ALICE, UUID(10), { serverId: UUID(10) });
    await setSyncCursor(db, ALICE, 7);
    h.respond([resync(), page([live(1, 1), live(2, 2)], 2)]);

    await pullReminders(ALICE, h.deps(ALICE));

    expect(h.paths).toEqual(['/api/v1/sync?cursor=7&limit=100', '/api/v1/sync?cursor=0&limit=100']);
    expect(await idsIn(db, ALICE)).toEqual([UUID(1), UUID(2)]);
    expect(await getSyncCursor(db, ALICE)).toBe(2);
  });

  it('6. a failed snapshot after recovery keeps cursor zero, and the next run retries from zero', async () => {
    const db = await h.db();
    await insertRow(db, ALICE, UUID(10), { serverId: UUID(10) });
    await setSyncCursor(db, ALICE, 7);
    h.respond([resync(), new ApiError('network', 'Could not reach the server.')]);

    const first = await pullReminders(ALICE, h.deps(ALICE));

    expect(first.status).toBe('offline');
    expect(await getSyncCursor(db, ALICE)).toBe(0);
    expect(await idsIn(db, ALICE)).toEqual([]);

    h.respond([page([live(1, 1)], 1)]);
    const second = await pullReminders(ALICE, h.deps(ALICE));

    expect(second.status).toBe('completed');
    expect(h.paths.slice(1)).toEqual(['/api/v1/sync?cursor=0&limit=100', '/api/v1/sync?cursor=0&limit=100']);
    expect(await idsIn(db, ALICE)).toEqual([UUID(1)]);
  });

  it.each([
    ['rows present', { reminders: [live(1, 1)], cursor: 0, has_more: false, full_resync_required: true }],
    ['cursor not zero', { reminders: [], cursor: 3, has_more: false, full_resync_required: true }],
    ['more pages flagged', { reminders: [], cursor: 0, has_more: true, full_resync_required: true }],
    ['flag missing', { reminders: [], cursor: 0, has_more: false }],
    ['flag not boolean', { reminders: [], cursor: 0, has_more: false, full_resync_required: 'true' }],
  ])('7. a malformed full-resync envelope (%s) clears nothing and keeps the cursor', async (_label, body) => {
    const db = await h.db();
    await insertRow(db, ALICE, UUID(10), { serverId: UUID(10) });
    await setSyncCursor(db, ALICE, 7);
    h.respond([body]);

    const outcome = await pullReminders(ALICE, h.deps(ALICE));

    expect(outcome).toMatchObject({ status: 'failed', reason: 'invalid_response' });
    expect(await idsIn(db, ALICE)).toEqual([UUID(10)]);
    expect(await getSyncCursor(db, ALICE)).toBe(7);
  });

  it('8. a full-resync request at cursor zero stops the run instead of looping', async () => {
    const db = await h.db();
    await insertRow(db, ALICE, UUID(10), { serverId: UUID(10) });
    h.respond([resync()]);

    const outcome = await pullReminders(ALICE, h.deps(ALICE));

    expect(outcome).toMatchObject({ status: 'failed', reason: 'resync_loop' });
    expect(h.paths).toHaveLength(1);
    expect(await idsIn(db, ALICE)).toEqual([UUID(10)]);
    expect(await getSyncCursor(db, ALICE)).toBe(0);
  });

  it('8b. a second full-resync request within one run stops after the single reset', async () => {
    const db = await h.db();
    await insertRow(db, ALICE, UUID(10), { serverId: UUID(10) });
    await setSyncCursor(db, ALICE, 7);
    h.respond([resync(), resync()]);

    const outcome = await pullReminders(ALICE, h.deps(ALICE));

    expect(outcome).toMatchObject({ status: 'failed', reason: 'resync_loop' });
    expect(h.paths).toEqual(['/api/v1/sync?cursor=7&limit=100', '/api/v1/sync?cursor=0&limit=100']);
    expect(await idsIn(db, ALICE)).toEqual([]);
    expect(await getSyncCursor(db, ALICE)).toBe(0);
  });

  it('9. a scope change while the recovery request is in flight prevents the reset', async () => {
    const db = await h.db();
    await insertRow(db, ALICE, UUID(10), { serverId: UUID(10) });
    await setSyncCursor(db, ALICE, 7);
    let active = true;
    const deps = h.deps(ALICE, {
      isActive: () => active,
      fetchPage: async (path: string) => {
        h.paths.push(path);
        active = false; // sign-out or account switch while the envelope is on its way
        return resync();
      },
    });

    const outcome = await pullReminders(ALICE, deps);

    expect(outcome.status).toBe('stopped');
    expect(await idsIn(db, ALICE)).toEqual([UUID(10)]);
    expect(await getSyncCursor(db, ALICE)).toBe(7);
  });

  it('10. a multi-page run that fails on page two keeps page one, and the next run resumes from its cursor', async () => {
    const db = await h.db();
    h.respond([page([live(1, 1)], 1, true), new ApiError('network', 'Could not reach the server.')]);

    const first = await pullReminders(ALICE, h.deps(ALICE));

    expect(first).toMatchObject({ status: 'offline', pages: 1, applied: 1 });
    expect(await idsIn(db, ALICE)).toEqual([UUID(1)]);
    expect(await getSyncCursor(db, ALICE)).toBe(1);

    h.respond([page([live(2, 2)], 2)]);
    const second = await pullReminders(ALICE, h.deps(ALICE));

    expect(second.status).toBe('completed');
    expect(h.paths.at(-1)).toBe('/api/v1/sync?cursor=1&limit=100');
    expect(await idsIn(db, ALICE)).toEqual([UUID(1), UUID(2)]);
    expect(await getSyncCursor(db, ALICE)).toBe(2);
  });
});

