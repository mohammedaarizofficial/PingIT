/**
 * Parses a reminder's due time. `dueAt` is a wall-clock `YYYY-MM-DDTHH:mm` (API_SPEC section 1),
 * interpreted in the device's local time zone. Returns null for anything that is not a real
 * calendar date and time, including impossible dates such as 2026-02-31 or a local time that does
 * not exist during a daylight-saving change.
 */
const DUE_AT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

export function parseDueAt(dueAt: string | null | undefined): Date | null {
  if (typeof dueAt !== 'string') return null;
  const match = DUE_AT.exec(dueAt);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const date = new Date(year, month - 1, day, hour, minute, 0, 0);
  const valid =
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day &&
    date.getHours() === hour &&
    date.getMinutes() === minute;
  return valid ? date : null;
}
