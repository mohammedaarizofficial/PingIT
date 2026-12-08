import { accountWallClockToInstant, reminderFromServer } from '../sync/mapping';
import type { Reminder, ReminderDraft } from '../types/reminders';

import { ApiError } from './http';

/**
 * Online reminder writes for one signed-in account (M2.6). Every write goes to the backend first. Nothing
 * here touches SQLite: the caller stores the reminder the server returns, and only after success.
 *
 * Backend contract (source: `PingitServerWeb.ReminderController`, `PingitServer.Reminders`):
 * - POST   /api/v1/reminders                  body {task, notes?, trigger_type:"time", scheduled_at}  -> 201 {reminder}
 * - PATCH  /api/v1/reminders/{id}             body {lock_version, task, notes?, scheduled_at}          -> 200 {reminder}
 * - POST   /api/v1/reminders/{id}/complete    no body                                                  -> 200 {reminder}
 * - POST   /api/v1/reminders/{id}/snooze      body {snooze_until, lock_version}                        -> 200 {reminder}
 * - DELETE /api/v1/reminders/{id}?lock_version=N                                                       -> 204
 * Instants must carry an explicit offset and be in the future. A stale `lock_version` is 409 with no
 * reminder in the body. A validation failure is 422. Completion and deletion are not reversible by the
 * current backend.
 *
 * Authentication (bearer token and X-Device-Id) is added by the `request` function the caller passes in,
 * which is `AuthProvider.authRequest`. This module never reads or stores either value.
 */

export type ReminderRequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
};

export type ReminderRequest = <T>(path: string, options?: ReminderRequestOptions) => Promise<T>;

export type WriteFailure =
  | 'due_time_required'
  | 'invalid_date'
  | 'invalid_timezone'
  | 'not_synced'
  | 'unsupported_trigger'
  | 'not_reversible'
  | 'conflict'
  | 'validation'
  | 'not_found'
  | 'unauthorized'
  | 'offline'
  | 'unavailable'
  | 'invalid_response'
  | 'failed';

export type WriteResult = { ok: true; reminder: Reminder | null } | { ok: false; failure: WriteFailure };

/** The editable fields of a time reminder. `dueAt` is the account's wall-clock time, or null. */
export type ChangeInput = { title: string; description: string; dueAt: string | null };

export type AccountWriter = {
  /** The account this writer acts for. The provider uses it only for that account's scope. */
  readonly scope: string;
  create(draft: ReminderDraft): Promise<WriteResult>;
  update(reminder: Reminder, change: ChangeInput): Promise<WriteResult>;
  complete(reminder: Reminder): Promise<WriteResult>;
  /** `untilWallClock` is the account's wall-clock time (`YYYY-MM-DDTHH:mm`). */
  snooze(reminder: Reminder, untilWallClock: string): Promise<WriteResult>;
  remove(reminder: Reminder): Promise<WriteResult>;
};

export function failureOf(error: unknown): WriteFailure {
  if (!(error instanceof ApiError)) return 'failed';
  if (error.kind === 'unauthorized') return 'unauthorized';
  if (error.kind === 'network') return 'offline';
  if (error.kind === 'http') {
    if (error.status === 409) return 'conflict';
    if (error.status === 422) return 'validation';
    if (error.status === 404) return 'not_found';
    if (error.status === 503) return 'unavailable';
  }
  return 'failed';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function serverReminder(body: unknown, timeZone: string): Reminder | null {
  if (!isRecord(body) || !isRecord(body.reminder)) return null;
  const mapped = reminderFromServer(body.reminder, timeZone);
  return mapped.ok ? mapped.value : null;
}

function notesOrNull(description: string): string | null {
  return description === '' ? null : description;
}

export function createAccountWriter({
  scope,
  request,
  timeZone,
}: {
  scope: string;
  request: ReminderRequest;
  timeZone: string;
}): AccountWriter {
  const send = async (
    path: string,
    options: ReminderRequestOptions,
    returnsReminder: boolean,
  ): Promise<WriteResult> => {
    try {
      const body = await request<unknown>(path, options);
      if (!returnsReminder) return { ok: true, reminder: null };
      const reminder = serverReminder(body, timeZone);
      return reminder ? { ok: true, reminder } : { ok: false, failure: 'invalid_response' };
    } catch (error) {
      return { ok: false, failure: failureOf(error) };
    }
  };

  const toInstant = (wallClock: string): { ok: true; value: string } | { ok: false; failure: WriteFailure } => {
    const converted = accountWallClockToInstant(wallClock, timeZone);
    if (converted.ok) return converted;
    return { ok: false, failure: converted.reason === 'invalid_timezone' ? 'invalid_timezone' : 'invalid_date' };
  };

  const path = (reminder: Reminder, suffix = '') => `/api/v1/reminders/${encodeURIComponent(reminder.id)}${suffix}`;
  const synced = (reminder: Reminder): WriteResult | null =>
    reminder.lockVersion === undefined ? { ok: false, failure: 'not_synced' } : null;

  return {
    scope,

    async create(draft) {
      if (draft.dueAt === null) return { ok: false, failure: 'due_time_required' };
      const at = toInstant(draft.dueAt);
      if (!at.ok) return at;
      return send(
        '/api/v1/reminders',
        {
          method: 'POST',
          body: {
            task: draft.title,
            notes: notesOrNull(draft.description),
            trigger_type: 'time',
            scheduled_at: at.value,
          },
        },
        true,
      );
    },

    async update(reminder, change) {
      const refused = synced(reminder);
      if (refused) return refused;
      if (reminder.triggerType === 'location') return { ok: false, failure: 'unsupported_trigger' };
      if (change.dueAt === null) return { ok: false, failure: 'due_time_required' };
      const at = toInstant(change.dueAt);
      if (!at.ok) return at;
      return send(
        path(reminder),
        {
          method: 'PATCH',
          body: {
            lock_version: reminder.lockVersion,
            task: change.title,
            notes: notesOrNull(change.description),
            scheduled_at: at.value,
          },
        },
        true,
      );
    },

    async complete(reminder) {
      const refused = synced(reminder);
      if (refused) return refused;
      // Completing a completed reminder changes nothing on the server, so no request is needed.
      if (reminder.completed) return { ok: true, reminder };
      return send(path(reminder, '/complete'), { method: 'POST' }, true);
    },

    async snooze(reminder, untilWallClock) {
      const refused = synced(reminder);
      if (refused) return refused;
      const at = toInstant(untilWallClock);
      if (!at.ok) return at;
      return send(
        path(reminder, '/snooze'),
        { method: 'POST', body: { snooze_until: at.value, lock_version: reminder.lockVersion } },
        true,
      );
    },

    async remove(reminder) {
      const refused = synced(reminder);
      if (refused) return refused;
      return send(path(reminder, `?lock_version=${reminder.lockVersion}`), { method: 'DELETE' }, false);
    },
  };
}
