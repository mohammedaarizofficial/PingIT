import type { Reminder } from '../types/reminders';

/**
 * Mapping between backend reminder JSON (`ReminderJSON`, `SyncJSON`) and the mobile model and SQLite
 * row. Pure functions: no network, no storage, no UI.
 *
 * Validation is strict where the mobile model depends on a field, and every failure is a reason code,
 * never an exception. Backend instants are UTC ISO 8601 strings. The mobile `dueAt` is the account's
 * wall-clock time (`YYYY-MM-DDTHH:mm`), derived from `scheduled_at` with the account's IANA timezone
 * (`GET /api/v1/me` -> `timezone`), not with the device timezone.
 */

export type MapError =
  | 'invalid_record'
  | 'invalid_timestamp'
  | 'invalid_timezone'
  | 'missing_field'
  | 'invalid_field';

export type MapResult<T> = { ok: true; value: T } | { ok: false; reason: MapError };

const ok = <T>(value: T): MapResult<T> => ({ ok: true, value });
const fail = <T = never>(reason: MapError): MapResult<T> => ({ ok: false, reason });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// -- Timestamps ------------------------------------------------------------------------------

/**
 * An ISO 8601 instant that carries an explicit offset (`Z` or `±HH:MM`). A value without an offset is
 * rejected, because a naive string would be read as the device's local time.
 */
const INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})$/;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Parses a backend instant to epoch milliseconds, or null. Sub-millisecond digits are truncated before
 * parsing, because backend timestamps carry microseconds and not every JavaScript engine parses them.
 */
export function parseInstant(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = INSTANT.exec(value);
  if (!match) return null;
  const [, y, mo, d, h, mi, s = '00', fraction = '', offset] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  if (Number(h) > 23 || Number(mi) > 59 || Number(s) > 59) return null;
  const millis = fraction.padEnd(3, '0').slice(0, 3);
  const normalised = `${y}-${mo}-${d}T${h}:${mi}:${s}.${millis}${offset}`;
  const parsed = Date.parse(normalised);
  return Number.isNaN(parsed) ? null : parsed;
}

/** True for a non-empty IANA time zone identifier the runtime knows. */
export function isValidTimeZone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== 'string' || timeZone.length === 0) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Converts a backend UTC instant to the account's wall-clock time, `YYYY-MM-DDTHH:mm`, in the account's
 * IANA timezone. The conversion uses the runtime's time zone database, so DST and day boundaries are
 * handled by the runtime, not by manual offsets.
 */
export function toAccountWallClock(instant: unknown, accountTimeZone: unknown): MapResult<string> {
  const millis = parseInstant(instant);
  if (millis === null) return fail('invalid_timestamp');
  if (!isValidTimeZone(accountTimeZone)) return fail('invalid_timezone');

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: accountTimeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(millis));

  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const wallClock = `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(wallClock) ? ok(wallClock) : fail('invalid_timestamp');
}

const WALL_CLOCK = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** The UTC offset, in milliseconds, that `timeZone` has at the instant `ms` (positive east of UTC). */
function zoneOffsetMs(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 'NaN');
  const wallAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return wallAsUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * Converts an account-local wall-clock time (`YYYY-MM-DDTHH:mm`, the mobile `dueAt`) into a UTC instant
 * written as ISO 8601 with an explicit `Z`. The account timezone is used, not the device timezone.
 *
 * - A local time that does not exist (the spring-forward gap) is refused as `invalid_timestamp`.
 * - A local time that occurs twice (the autumn fall-back hour) resolves to the earlier instant, so the
 *   result is deterministic.
 * - Impossible calendar values (month 13, 30 February, hour 24) are refused.
 */
export function accountWallClockToInstant(wallClock: unknown, accountTimeZone: unknown): MapResult<string> {
  if (typeof wallClock !== 'string') return fail('invalid_timestamp');
  const match = WALL_CLOCK.exec(wallClock);
  if (!match) return fail('invalid_timestamp');
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return fail('invalid_timestamp');
  if (hour > 23 || minute > 59) return fail('invalid_timestamp');
  if (!isValidTimeZone(accountTimeZone)) return fail('invalid_timezone');

  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  // Two candidates cover the offset before and after a transition. Each is kept only if it converts back
  // to exactly the requested wall clock. The offsets are sampled across a window around the local time, so
  // a transition on either side is found: a repeated time has one candidate per offset in effect.
  const offsets = new Set<number>();
  for (let hours = -36; hours <= 36; hours += 3) {
    offsets.add(zoneOffsetMs(asUtc + hours * 3_600_000, accountTimeZone));
  }
  const candidates = new Set<number>();
  for (const offset of offsets) {
    const guess = asUtc - offset;
    const check = toAccountWallClock(new Date(guess).toISOString(), accountTimeZone);
    if (check.ok && check.value === wallClock) candidates.add(guess);
  }
  if (candidates.size === 0) return fail('invalid_timestamp');
  return ok(new Date(Math.min(...candidates)).toISOString());
}

function optionalInstant(value: unknown): MapResult<string | null> {
  if (value === undefined || value === null) return ok(null);
  return parseInstant(value) === null ? fail('invalid_timestamp') : ok(value as string);
}

// -- Server reminder -> mobile reminder ------------------------------------------------------

const STATUSES = ['active', 'completed', 'cancelled'] as const;
const TRIGGERS = ['time', 'location'] as const;

/**
 * Maps one live backend reminder (the `ReminderJSON` representation, optionally with `change_seq`) to
 * the mobile model. Time reminders get `dueAt` from `scheduled_at` in the account timezone. Location
 * reminders have no `dueAt` and keep their place categories and radius.
 */
export function reminderFromServer(raw: unknown, accountTimeZone: unknown): MapResult<Reminder> {
  if (!isRecord(raw)) return fail('invalid_record');

  const { id, task, notes, trigger_type, scheduled_at, place_categories, radius_m } = raw;
  const { status, snooze_until, completed_at, lock_version } = raw;

  if (typeof id !== 'string' || id.length === 0) return fail('missing_field');
  if (typeof task !== 'string' || task.length === 0) return fail('missing_field');
  if (!TRIGGERS.includes(trigger_type as (typeof TRIGGERS)[number])) return fail('invalid_field');
  if (!STATUSES.includes(status as (typeof STATUSES)[number])) return fail('invalid_field');
  if (typeof lock_version !== 'number' || !Number.isSafeInteger(lock_version) || lock_version < 1) {
    return fail('invalid_field');
  }
  if (notes !== undefined && notes !== null && typeof notes !== 'string') return fail('invalid_field');

  const categories = place_categories ?? [];
  if (!Array.isArray(categories) || !categories.every((c) => typeof c === 'string')) {
    return fail('invalid_field');
  }
  if (radius_m !== undefined && (typeof radius_m !== 'number' || !Number.isSafeInteger(radius_m))) {
    return fail('invalid_field');
  }

  const snooze = optionalInstant(snooze_until);
  if (!snooze.ok) return snooze;
  const completedAt = optionalInstant(completed_at);
  if (!completedAt.ok) return completedAt;

  let dueAt: string | null = null;
  if (trigger_type === 'time') {
    if (scheduled_at === undefined || scheduled_at === null) return fail('missing_field');
    const wall = toAccountWallClock(scheduled_at, accountTimeZone);
    if (!wall.ok) return wall;
    dueAt = wall.value;
  } else if (scheduled_at !== undefined && scheduled_at !== null) {
    // The backend never sends scheduled_at for a location reminder. Refusing it surfaces a contract break.
    return fail('invalid_field');
  }

  return ok({
    id,
    title: task,
    description: typeof notes === 'string' ? notes : '',
    dueAt,
    completed: status === 'completed',
    source: 'user',
    triggerType: trigger_type as 'time' | 'location',
    placeCategories: [...(categories as string[])],
    radiusM: typeof radius_m === 'number' ? radius_m : undefined,
    status: status as 'active' | 'completed' | 'cancelled',
    snoozeUntil: snooze.value,
    completedAt: completedAt.value,
    lockVersion: lock_version,
  });
}

// -- Sync records ----------------------------------------------------------------------------

/** A tombstone: only the keys the backend sends for a deleted reminder. Never carries task or notes. */
export type Tombstone = {
  id: string;
  deletedAt: string;
  lockVersion: number;
  changeSeq: number;
};

export type SyncRecord =
  | { kind: 'live'; reminder: Reminder; changeSeq: number; lockVersion: number }
  | ({ kind: 'tombstone' } & Tombstone);

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/** Maps a tombstone. It reads only the permitted keys and copies nothing else. */
export function tombstoneFromServer(raw: unknown): MapResult<Tombstone> {
  if (!isRecord(raw)) return fail('invalid_record');
  const { id, deleted_at, lock_version, change_seq } = raw;
  if (typeof id !== 'string' || id.length === 0) return fail('missing_field');
  if (parseInstant(deleted_at) === null) return fail('invalid_timestamp');
  if (!positiveInteger(lock_version) || !positiveInteger(change_seq)) return fail('invalid_field');
  return ok({ id, deletedAt: deleted_at as string, lockVersion: lock_version, changeSeq: change_seq });
}

/**
 * Classifies one entry of a sync page. `deleted: true` is a tombstone, and never becomes a live
 * reminder. Any other entry must be a live reminder with a `change_seq`.
 */
export function classifySyncItem(raw: unknown, accountTimeZone: unknown): MapResult<SyncRecord> {
  if (!isRecord(raw)) return fail('invalid_record');

  if (raw.deleted === true) {
    const tombstone = tombstoneFromServer(raw);
    return tombstone.ok ? ok({ kind: 'tombstone', ...tombstone.value }) : tombstone;
  }
  if (raw.deleted !== undefined && raw.deleted !== false) return fail('invalid_field');

  if (!positiveInteger(raw.change_seq)) return fail('invalid_field');
  const reminder = reminderFromServer(raw, accountTimeZone);
  if (!reminder.ok) return reminder;
  return ok({
    kind: 'live',
    reminder: { ...reminder.value, changeSeq: raw.change_seq },
    changeSeq: raw.change_seq,
    lockVersion: reminder.value.lockVersion as number,
  });
}

// -- Mobile reminder <-> SQLite row ----------------------------------------------------------

/** One `reminders` row as the migrated schema (version 2) stores it. */
export type ReminderRow = {
  id: string;
  scope: string;
  title: string;
  description: string;
  due_at: string | null;
  completed: number;
  source: string;
  created_at: number;
  server_id: string | null;
  lock_version: number | null;
  change_seq: number | null;
  trigger_type: string | null;
  place_categories: string | null;
  radius_m: number | null;
  status: string | null;
  snooze_until: string | null;
  completed_at: string | null;
};

/** A reminder is backend-backed when it carries the server's optimistic-lock version (every server reminder does). */
export function isServerBacked(reminder: Reminder): boolean {
  return reminder.lockVersion !== undefined;
}

export function reminderToRow(reminder: Reminder, scope: string, createdAt: number): ReminderRow {
  const serverBacked = isServerBacked(reminder);
  return {
    id: reminder.id,
    scope,
    title: reminder.title,
    description: reminder.description,
    due_at: reminder.dueAt,
    completed: reminder.completed ? 1 : 0,
    source: reminder.source,
    created_at: createdAt,
    server_id: serverBacked ? reminder.id : null,
    lock_version: reminder.lockVersion ?? null,
    change_seq: reminder.changeSeq ?? null,
    trigger_type: reminder.triggerType ?? null,
    place_categories: reminder.placeCategories ? JSON.stringify(reminder.placeCategories) : null,
    radius_m: reminder.radiusM ?? null,
    status: reminder.status ?? null,
    snooze_until: reminder.snoozeUntil ?? null,
    completed_at: reminder.completedAt ?? null,
  };
}

/** Reads a stored category list. Anything other than a JSON array of strings is treated as absent. */
function parseCategories(text: string | null): string[] | undefined {
  if (text === null) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) && parsed.every((c) => typeof c === 'string') ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reads a `reminders` row. Server fields are set only for backend-backed rows, so a local-only row
 * keeps no server keys.
 */
export function reminderFromRow(row: ReminderRow): Reminder {
  const reminder: Reminder = {
    id: row.id,
    title: row.title,
    description: row.description,
    dueAt: row.due_at,
    completed: row.completed === 1,
    source: row.source === 'demo' ? 'demo' : 'user',
  };
  if (row.server_id !== null) {
    reminder.changeSeq = row.change_seq ?? undefined;
    reminder.lockVersion = row.lock_version ?? undefined;
    reminder.triggerType = (row.trigger_type as 'time' | 'location' | null) ?? undefined;
    reminder.placeCategories = parseCategories(row.place_categories);
    reminder.radiusM = row.radius_m ?? undefined;
    reminder.status = (row.status as 'active' | 'completed' | 'cancelled' | null) ?? undefined;
    reminder.snoozeUntil = row.snooze_until;
    reminder.completedAt = row.completed_at;
  }
  return reminder;
}
