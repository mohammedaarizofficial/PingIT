import type { Reminder } from '../types/reminders';

type Parts = { y: number; mo: number; d: number; h: number; mi: number };

const WALL_CLOCK = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/;

/** Parses `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm` from its parts (never `new Date(string)`). */
function parse(value: string): Parts | null {
  const m = WALL_CLOCK.exec(value);
  if (!m) return null;
  return { y: +m[1], mo: +m[2], d: +m[3], h: m[4] ? +m[4] : 0, mi: m[5] ? +m[5] : 0 };
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** The calendar day after `day` (`YYYY-MM-DD`). */
export function addOneDay(day: string): string {
  const p = parse(day);
  if (!p) return day;
  const next = new Date(Date.UTC(p.y, p.mo - 1, p.d + 1));
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

function byDueAt(a: Reminder, b: Reminder): number {
  // Wall-clock strings of equal shape sort chronologically; ids keep ties stable.
  const left = a.dueAt ?? '';
  const right = b.dueAt ?? '';
  if (left !== right) return left < right ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export type GroupedReminders = { today: Reminder[]; upcoming: Reminder[]; undated: Reminder[] };

/**
 * Splits reminders by day relative to `today` (`YYYY-MM-DD`), each group sorted by `dueAt`.
 * Anything dated today or earlier (overdue) is in `today`; reminders without a date are `undated`.
 */
export function groupReminders(reminders: readonly Reminder[], today: string): GroupedReminders {
  const groups: GroupedReminders = { today: [], upcoming: [], undated: [] };
  for (const reminder of reminders) {
    if (!reminder.dueAt || !parse(reminder.dueAt)) groups.undated.push(reminder);
    else if (reminder.dueAt.slice(0, 10) <= today) groups.today.push(reminder);
    else groups.upcoming.push(reminder);
  }
  groups.today.sort(byDueAt);
  groups.upcoming.sort(byDueAt);
  groups.undated.sort(byDueAt);
  return groups;
}

function time(p: Parts): string {
  return `${pad(p.h)}:${pad(p.mi)}`;
}

const ENGLISH_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatDate(p: Parts, locale: string): string {
  try {
    // Local-time date built from parts, formatted in local time.
    return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(
      new Date(p.y, p.mo - 1, p.d, p.h, p.mi),
    );
  } catch {
    return `${p.d} ${ENGLISH_MONTHS[p.mo - 1] ?? ''}`.trim();
  }
}

const ENGLISH_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ENGLISH_MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Full localised date for a section header, for example "Sunday 29 November" (en-GB) or "Sunday, November 29" (en-US). */
export function formatDayHeading(day: string, locale: string): string {
  const p = parse(day);
  if (!p) return day;
  const local = new Date(p.y, p.mo - 1, p.d, 12, 0);
  try {
    return new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(local);
  } catch {
    return `${ENGLISH_WEEKDAYS[local.getDay()]} ${p.d} ${ENGLISH_MONTHS_LONG[p.mo - 1]}`;
  }
}

/** Short localised date plus 24-hour time, for example "Sun, Nov 29 · 17:30". Always includes the date. */
export function formatDateTime(dueAt: string, locale: string): string {
  const p = parse(dueAt);
  if (!p) return dueAt;
  return `${formatDate(p, locale)} · ${time(p)}`;
}

export type DayGroup = { day: string | null; reminders: Reminder[] };

/**
 * Groups reminders by calendar day, days in ascending order, each day sorted by time.
 * Reminders without a (valid) date form one final group with `day: null`.
 */
export function groupByDate(reminders: readonly Reminder[]): DayGroup[] {
  const byDay = new Map<string, Reminder[]>();
  const undated: Reminder[] = [];
  for (const reminder of reminders) {
    if (!reminder.dueAt || !parse(reminder.dueAt)) {
      undated.push(reminder);
      continue;
    }
    const day = reminder.dueAt.slice(0, 10);
    byDay.set(day, [...(byDay.get(day) ?? []), reminder]);
  }
  const groups: DayGroup[] = [...byDay.keys()]
    .sort()
    .map((day) => ({ day, reminders: (byDay.get(day) ?? []).sort(byDueAt) }));
  if (undated.length > 0) groups.push({ day: null, reminders: undated.sort(byDueAt) });
  return groups;
}

/** Which relative label a day gets. Only the exact day is "today" and the next day "tomorrow". */
export function relativeDay(day: string, today: string): 'today' | 'tomorrow' | null {
  if (day === today) return 'today';
  if (day === addOneDay(today)) return 'tomorrow';
  return null;
}

/**
 * "18:30" for today, "Tomorrow · 19:00" for the next day, otherwise "<date> · <time>".
 * `tomorrowLabel` is supplied by the caller from i18n.
 */
export function formatDue(dueAt: string, today: string, locale: string, tomorrowLabel = 'Tomorrow'): string {
  const p = parse(dueAt);
  if (!p) return dueAt;
  const day = dueAt.slice(0, 10);
  if (day === today) return time(p);
  if (day === addOneDay(today)) return `${tomorrowLabel} · ${time(p)}`;
  return `${formatDate(p, locale)} · ${time(p)}`;
}
