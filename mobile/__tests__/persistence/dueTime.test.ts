import { defaultDueParts, dueParts, resolveDueInput } from '../../src/features/reminders/dueTime';

const NOW = new Date(2026, 11, 6, 10, 0);

describe('resolveDueInput', () => {
  it('accepts a future date and time', () => {
    expect(resolveDueInput('2026-12-07', '09:30', NOW)).toEqual({ ok: true, dueAt: '2026-12-07T09:30' });
  });

  it('accepts two empty fields as no time', () => {
    expect(resolveDueInput('', '', NOW)).toEqual({ ok: true, dueAt: null });
    expect(resolveDueInput('  ', ' ', NOW)).toEqual({ ok: true, dueAt: null });
  });

  it('rejects one empty field', () => {
    expect(resolveDueInput('2026-12-07', '', NOW)).toEqual({ ok: false, error: 'incomplete' });
    expect(resolveDueInput('', '09:00', NOW)).toEqual({ ok: false, error: 'incomplete' });
  });

  it.each([
    ['2026-02-31', '09:00'],
    ['2026-12-7', '09:00'],
    ['2026-12-07', '9:00'],
    ['2026-12-07', '24:00'],
    ['tomorrow', '09:00'],
  ])('rejects malformed or impossible %s %s', (date, time) => {
    expect(resolveDueInput(date, time, NOW)).toEqual({ ok: false, error: 'invalid' });
  });

  it('rejects a time in the past or exactly now', () => {
    expect(resolveDueInput('2026-12-06', '09:59', NOW)).toEqual({ ok: false, error: 'past' });
    expect(resolveDueInput('2026-12-06', '10:00', NOW)).toEqual({ ok: false, error: 'past' });
  });
});

describe('defaultDueParts and dueParts', () => {
  it('defaults to tomorrow at 09:00, across a month boundary', () => {
    expect(defaultDueParts(new Date(2026, 11, 31, 20, 0))).toEqual({ date: '2027-01-01', time: '09:00' });
    expect(defaultDueParts(NOW)).toEqual({ date: '2026-12-07', time: '09:00' });
  });

  it('splits a stored value back into the two fields', () => {
    expect(dueParts('2026-12-07T09:30')).toEqual({ date: '2026-12-07', time: '09:30' });
    expect(dueParts(null)).toEqual({ date: '', time: '' });
  });
});
