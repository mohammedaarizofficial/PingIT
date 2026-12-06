import { parseDueAt } from '../../src/notifications/time';

describe('parseDueAt', () => {
  it('reads a wall-clock local time', () => {
    const date = parseDueAt('2026-12-06T09:30');
    expect(date).not.toBeNull();
    expect([date!.getFullYear(), date!.getMonth(), date!.getDate(), date!.getHours(), date!.getMinutes()]).toEqual([
      2026, 11, 6, 9, 30,
    ]);
  });

  it.each([null, undefined, '', '2026-12-06', '2026-12-06 09:30', '2026-12-06T9:30', 'tomorrow', '2026-13-01T10:00'])(
    'rejects %p',
    (value) => {
      expect(parseDueAt(value as string | null)).toBeNull();
    },
  );

  it('rejects impossible calendar dates', () => {
    expect(parseDueAt('2026-02-31T10:00')).toBeNull();
    expect(parseDueAt('2026-02-29T10:00')).toBeNull(); // 2026 is not a leap year
    expect(parseDueAt('2026-12-06T24:00')).toBeNull();
    expect(parseDueAt('2026-12-06T10:60')).toBeNull();
  });
});
