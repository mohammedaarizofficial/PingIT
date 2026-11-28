import { DEMO_REMINDERS } from '../src/demo/reminderFixtures';
import {
  addOneDay,
  formatDateTime,
  formatDayHeading,
  formatDue,
  groupByDate,
  groupReminders,
  relativeDay,
} from '../src/utils/reminderDates';
import type { Reminder } from '../src/types/reminders';

const TODAY = '2026-11-28';

function reminder(id: string, dueAt: string | null): Reminder {
  return { id, title: id, description: '', dueAt, completed: false, source: 'demo' };
}

describe('groupReminders', () => {
  it('splits today, upcoming and undated, each sorted by dueAt', () => {
    const groups = groupReminders(
      [
        reminder('c', '2026-12-05T12:00'),
        reminder('x', null),
        reminder('b', `${TODAY}T18:30`),
        reminder('a', `${TODAY}T08:00`),
        reminder('d', '2026-11-29T19:00'),
        reminder('e', '2026-12-01T09:00'),
      ],
      TODAY,
    );
    expect(groups.today.map((r) => r.id)).toEqual(['a', 'b']);
    expect(groups.upcoming.map((r) => r.id)).toEqual(['d', 'e', 'c']);
    expect(groups.undated.map((r) => r.id)).toEqual(['x']);
  });

  it('treats the last minute of today as today and the first minute of tomorrow as upcoming', () => {
    const groups = groupReminders([reminder('late', `${TODAY}T23:59`), reminder('early', '2026-11-29T00:00')], TODAY);
    expect(groups.today.map((r) => r.id)).toEqual(['late']);
    expect(groups.upcoming.map((r) => r.id)).toEqual(['early']);
  });

  it('puts overdue reminders in today', () => {
    expect(groupReminders([reminder('old', '2026-11-20T10:00')], TODAY).today).toHaveLength(1);
  });

  it('treats an unparseable date as undated, and does not mutate its input', () => {
    const input = [reminder('b', `${TODAY}T10:00`), reminder('bad', 'tomorrow-ish'), reminder('a', `${TODAY}T09:00`)];
    const copy = [...input];
    const groups = groupReminders(input, TODAY);
    expect(groups.undated.map((r) => r.id)).toEqual(['bad']);
    expect(input).toEqual(copy);
  });

  it('returns empty groups for no reminders', () => {
    expect(groupReminders([], TODAY)).toEqual({ today: [], upcoming: [], undated: [] });
  });
});

describe('addOneDay', () => {
  it.each([
    ['2026-11-28', '2026-11-29'],
    ['2026-11-30', '2026-12-01'],
    ['2026-12-31', '2027-01-01'],
    ['2028-02-28', '2028-02-29'],
    ['2027-02-28', '2027-03-01'],
  ])('%s -> %s', (from, to) => {
    expect(addOneDay(from)).toBe(to);
  });
});

describe('formatDue', () => {
  it('shows only the time for today', () => {
    expect(formatDue(`${TODAY}T18:30`, TODAY, 'en')).toBe('18:30');
    expect(formatDue(`${TODAY}T08:05`, TODAY, 'en')).toBe('08:05');
  });

  it('labels tomorrow, including across a month and year boundary', () => {
    expect(formatDue('2026-11-29T19:00', TODAY, 'en')).toBe('Tomorrow · 19:00');
    expect(formatDue('2027-01-01T07:00', '2026-12-31', 'en')).toBe('Tomorrow · 07:00');
    expect(formatDue('2026-11-29T19:00', TODAY, 'en', 'Morgen')).toBe('Morgen · 19:00');
  });

  it('shows a date and the time for later days', () => {
    const text = formatDue('2026-12-01T09:00', TODAY, 'en');
    expect(text).toMatch(/Dec/);
    expect(text).toMatch(/1/);
    expect(text.endsWith(' · 09:00')).toBe(true);
  });

  it('falls back to a manual English format when Intl rejects the locale', () => {
    expect(formatDue('2026-12-05T12:00', TODAY, 'not a locale!!')).toBe('5 Dec · 12:00');
  });

  it('returns the input unchanged when it cannot be parsed', () => {
    expect(formatDue('soon', TODAY, 'en')).toBe('soon');
  });
});

describe('groupByDate', () => {
  it('groups the demo fixtures by day, days ascending, times ascending', () => {
    const groups = groupByDate(DEMO_REMINDERS);
    expect(groups.map((g) => g.day)).toEqual(['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-03']);
    expect(groups[1].reminders.map((r) => r.id)).toEqual(['demo-1', 'demo-2']); // 17:30 then 19:00
    expect(groups.map((g) => g.reminders.length)).toEqual([1, 2, 1, 1, 1]);
  });

  it('puts undated and invalid dates in a last group with day null', () => {
    const groups = groupByDate([reminder('x', null), reminder('a', '2026-11-28T10:00'), reminder('bad', 'nope')]);
    expect(groups.map((g) => g.day)).toEqual(['2026-11-28', null]);
    expect(groups[1].reminders.map((r) => r.id)).toEqual(['x', 'bad']);
  });

  it('does not mutate its input and handles an empty list', () => {
    const input = [reminder('b', '2026-11-29T10:00'), reminder('a', '2026-11-28T10:00')];
    const copy = [...input];
    groupByDate(input);
    expect(input).toEqual(copy);
    expect(groupByDate([])).toEqual([]);
  });
});

describe('relativeDay', () => {
  it('labels only the exact today and tomorrow', () => {
    expect(relativeDay('2026-11-28', TODAY)).toBe('today');
    expect(relativeDay('2026-11-29', TODAY)).toBe('tomorrow');
    expect(relativeDay('2026-11-30', TODAY)).toBeNull();
    expect(relativeDay('2026-11-27', TODAY)).toBeNull();
    expect(relativeDay('2027-01-01', '2026-12-31')).toBe('tomorrow');
  });
});

describe('date formatting of the fixtures', () => {
  it.each([
    ['demo-1', /Nov 29 · 17:30$/],
    ['demo-2', /Nov 29 · 19:00$/],
    ['demo-3', /Nov 30 · 10:00$/],
    ['demo-4', /Dec 1 · 11:00$/],
    ['demo-5', /Dec 3 · 16:00$/],
    ['demo-6', /Nov 28 · 08:00$/],
  ])('formats %s', (id, expected) => {
    const fixture = DEMO_REMINDERS.find((r) => r.id === id);
    expect(formatDateTime(fixture?.dueAt ?? '', 'en')).toMatch(expected);
  });

  it('formats full day headings in the given locale', () => {
    expect(formatDayHeading('2026-11-29', 'en-GB')).toBe('Sunday 29 November');
    expect(formatDayHeading('2026-11-29', 'en-US')).toBe('Sunday, November 29');
  });

  it('falls back to a manual English heading and date-time when Intl rejects the locale', () => {
    expect(formatDayHeading('2026-11-29', 'not a locale!!')).toBe('Sunday 29 November');
    expect(formatDateTime('2026-12-03T16:00', 'not a locale!!')).toBe('3 Dec · 16:00');
  });

  it('returns the input when it cannot be parsed', () => {
    expect(formatDayHeading('garbage', 'en')).toBe('garbage');
    expect(formatDateTime('garbage', 'en')).toBe('garbage');
  });
});
