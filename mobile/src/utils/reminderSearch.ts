import type { Reminder } from '../types/reminders';

/**
 * Filters a derived reminder list. Matches title and description, case-insensitively, after
 * trimming the query. An empty query returns the input.
 */
export function filterReminders(reminders: readonly Reminder[], query: string): readonly Reminder[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return reminders;
  return reminders.filter((reminder) =>
    [reminder.title, reminder.description].some((field) =>
      field.toLowerCase().includes(needle),
    ),
  );
}
