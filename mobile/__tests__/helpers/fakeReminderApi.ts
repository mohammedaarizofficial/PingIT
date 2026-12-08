import { ApiError } from '../../src/services/http';
import type { ReminderRequest } from '../../src/services/reminders';

/**
 * An in-memory stand-in for the backend reminder API, shaped like `PingitServerWeb.ReminderJSON`. It
 * enforces the same contract the backend does: `lock_version` must match (409 otherwise), a time
 * reminder needs `scheduled_at`, and a cancelled reminder cannot be completed. Responses are the
 * server's JSON, so the mobile mapping and the write service run for real.
 */
export function createFakeReminderApi() {
  const rows = new Map<string, Record<string, unknown>>();
  let counter = 0;
  let clock = 0;
  const stamp = () => new Date(Date.UTC(2026, 11, 8, 9, 0, clock++)).toISOString();

  const conflict = () => new ApiError('http', 'conflict', { status: 409, code: 'conflict' });
  const notFound = () => new ApiError('http', 'not found', { status: 404, code: 'not_found' });
  const validation = (message: string) =>
    new ApiError('http', message, { status: 422, code: 'validation_failed' });

  function checkVersion(row: Record<string, unknown>, lockVersion: unknown) {
    if (lockVersion !== row.lock_version) throw conflict();
  }

  const request: ReminderRequest = (async <T>(path: string, options: { method?: string; body?: unknown } = {}) => {
    const method = options.method ?? 'GET';
    const body = (options.body ?? {}) as Record<string, unknown>;
    const url = new URL(path, 'http://fake.test');
    const parts = url.pathname.split('/').filter(Boolean); // ['api','v1','reminders', id?, action?]

    if (method === 'POST' && url.pathname === '/api/v1/reminders') {
      if (typeof body.task !== 'string' || body.task.length === 0) throw validation('task is required');
      if (typeof body.scheduled_at !== 'string') throw validation('scheduled_at is required');
      const id = `srv-${++counter}`;
      const row = {
        id,
        task: body.task,
        notes: body.notes ?? null,
        trigger_type: 'time',
        scheduled_at: body.scheduled_at,
        place_categories: [],
        radius_m: 200,
        status: 'active',
        snooze_until: null,
        completed_at: null,
        lock_version: 1,
        inserted_at: stamp(),
        updated_at: stamp(),
      };
      rows.set(id, row);
      return { reminder: row } as T;
    }

    if (parts[2] !== 'reminders' || parts.length < 4) throw notFound();
    const row = rows.get(parts[3]);
    if (!row) throw notFound();
    const action = parts[4];

    if (method === 'PATCH' && action === undefined) {
      checkVersion(row, body.lock_version);
      if (typeof body.task === 'string') row.task = body.task;
      if ('notes' in body) row.notes = body.notes;
      if ('scheduled_at' in body) row.scheduled_at = body.scheduled_at;
      row.lock_version = (row.lock_version as number) + 1;
      row.updated_at = stamp();
      return { reminder: row } as T;
    }

    if (method === 'POST' && action === 'complete') {
      if (row.status === 'cancelled') throw conflict();
      if (row.status === 'active') {
        row.status = 'completed';
        row.completed_at = stamp();
        row.lock_version = (row.lock_version as number) + 1;
      }
      return { reminder: row } as T;
    }

    if (method === 'POST' && action === 'snooze') {
      checkVersion(row, body.lock_version);
      row.snooze_until = body.snooze_until;
      row.lock_version = (row.lock_version as number) + 1;
      return { reminder: row } as T;
    }

    if (method === 'DELETE' && action === undefined) {
      checkVersion(row, Number(url.searchParams.get('lock_version')));
      rows.delete(row.id as string);
      return undefined as T;
    }

    throw notFound();
  }) as ReminderRequest;

  return {
    request,
    /** The server's current rows, for assertions about what the server holds. */
    serverRows: () => [...rows.values()],
    /** Changes a row as another device would, so a later write can be stale. */
    bumpVersion: (id: string) => {
      const row = rows.get(id);
      if (row) row.lock_version = (row.lock_version as number) + 1;
    },
  };
}
