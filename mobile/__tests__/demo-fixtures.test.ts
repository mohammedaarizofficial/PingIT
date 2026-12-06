import fs from 'fs';
import path from 'path';

import { DEMO_TODAY, demoFixturesEnabled, getDeviceToday, getToday } from '../src/demo/config';
import { DEMO_REMINDERS } from '../src/demo/reminderFixtures';

describe('demo fixtures', () => {
  it('has the six fixed reminders with fixed ids', () => {
    expect(DEMO_REMINDERS.map((r) => r.id)).toEqual(['demo-1', 'demo-2', 'demo-3', 'demo-4', 'demo-5', 'demo-6']);
  });

  it('marks every fixture as demo data', () => {
    expect(DEMO_REMINDERS.every((r) => r.source === 'demo')).toBe(true);
  });

  it('has the fixed titles, descriptions, dates and categories', () => {
    expect(DEMO_REMINDERS.map((r) => [r.id, r.title, r.description, r.dueAt, r.category])).toEqual([
      ['demo-1', 'Pick up groceries', 'Milk, eggs and bread.', '2026-11-29T17:30', 'Shopping'],
      ['demo-2', 'Submit project report', 'Finish and send the final report.', '2026-11-29T19:00', 'Work'],
      ['demo-3', 'Get the car serviced', 'Visit a nearby service centre.', '2026-11-30T10:00', 'Personal'],
      ['demo-4', 'Call Amaan', 'Discuss weekend plans.', '2026-12-01T11:00', 'Personal'],
      ['demo-5', 'Buy a birthday gift', 'Find a gift before the birthday.', '2026-12-03T16:00', 'Shopping'],
      ['demo-6', 'Water the plants', 'Front balcony.', '2026-11-28T08:00', 'Personal'],
    ]);
  });

  it('has only the plants reminder completed', () => {
    expect(DEMO_REMINDERS.filter((r) => r.completed).map((r) => r.id)).toEqual(['demo-6']);
  });

  it('uses only the three known categories', () => {
    expect(DEMO_REMINDERS.every((r) => ['Shopping', 'Work', 'Personal'].includes(r.category ?? ''))).toBe(true);
  });

  it('uses no randomness or clock in the fixture file', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'demo', 'reminderFixtures.ts'), 'utf8');
    expect(source).not.toMatch(/Date\.now|new Date|Math\.random|randomUUID|Date\.parse/);
    expect(source).toContain('DEMO DATA. Not user data and not from the API.');
  });

  it('is off by default: no build variable means no fixtures', () => {
    expect(demoFixturesEnabled()).toBe(false);
  });

  it('dates the fixtures around one fixed reference day', () => {
    expect(getToday()).toBe(DEMO_TODAY);
    expect(DEMO_TODAY).toBe('2026-11-28');
    expect(getDeviceToday()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
