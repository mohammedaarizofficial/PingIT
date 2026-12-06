import { parseDueAt } from '../../notifications/time';

/**
 * Due date and time for a reminder, as the existing model stores it: `YYYY-MM-DDTHH:mm` in device
 * local time. Both fields are plain text, so no calendar component is needed. An empty pair means
 * "no time", which is allowed.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

export type DueResult = { ok: true; dueAt: string | null } | { ok: false; error: 'incomplete' | 'invalid' | 'past' };

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** Tomorrow at 09:00, as the default. The user can clear or change it. */
export function defaultDueParts(now: Date): { date: string; time: string } {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return {
    date: `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`,
    time: '09:00',
  };
}

/**
 * Validates the two fields. Both empty means no time. One empty, a malformed value, an impossible
 * date, or a time that is not in the future is rejected. Nothing is stored for a rejected value.
 */
export function resolveDueInput(dateField: string, timeField: string, now: Date): DueResult {
  const date = dateField.trim();
  const time = timeField.trim();
  if (date === '' && time === '') return { ok: true, dueAt: null };
  if (date === '' || time === '') return { ok: false, error: 'incomplete' };
  if (!DATE.test(date) || !TIME.test(time)) return { ok: false, error: 'invalid' };
  const dueAt = `${date}T${time}`;
  const parsed = parseDueAt(dueAt);
  if (!parsed) return { ok: false, error: 'invalid' };
  if (parsed.getTime() <= now.getTime()) return { ok: false, error: 'past' };
  return { ok: true, dueAt };
}

/** Splits a stored `YYYY-MM-DDTHH:mm` value back into the two fields (for editing). */
export function dueParts(dueAt: string | null): { date: string; time: string } {
  if (!dueAt) return { date: '', time: '' };
  const [date, time] = dueAt.split('T');
  return { date: date ?? '', time: time ?? '' };
}
