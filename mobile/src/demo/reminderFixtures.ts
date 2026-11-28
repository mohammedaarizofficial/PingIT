// DEMO DATA. Not user data and not from the API. Replace with API-backed reminders.
// `reminderFixtures` is the fixture provider: swap what RemindersProvider reads from here
// for API data later (the `useReminders()` interface stays the same).
import type { Reminder } from '../types/reminders';

export const DEMO_REMINDERS: readonly Reminder[] = [
  {
    id: 'demo-1',
    title: 'Pick up groceries',
    description: 'Milk, eggs and bread.',
    dueAt: '2026-11-29T17:30',
    category: 'Shopping',
    completed: false,
    source: 'demo',
  },
  {
    id: 'demo-2',
    title: 'Submit project report',
    description: 'Finish and send the final report.',
    dueAt: '2026-11-29T19:00',
    category: 'Work',
    completed: false,
    source: 'demo',
  },
  {
    id: 'demo-3',
    title: 'Get the car serviced',
    description: 'Visit a nearby service centre.',
    dueAt: '2026-11-30T10:00',
    category: 'Personal',
    completed: false,
    source: 'demo',
  },
  {
    id: 'demo-4',
    title: 'Call Amaan',
    description: 'Discuss weekend plans.',
    dueAt: '2026-12-01T11:00',
    category: 'Personal',
    completed: false,
    source: 'demo',
  },
  {
    id: 'demo-5',
    title: 'Buy a birthday gift',
    description: 'Find a gift before the birthday.',
    dueAt: '2026-12-03T16:00',
    category: 'Shopping',
    completed: false,
    source: 'demo',
  },
  {
    id: 'demo-6',
    title: 'Water the plants',
    description: 'Front balcony.',
    dueAt: '2026-11-28T08:00',
    category: 'Personal',
    completed: true,
    source: 'demo',
  },
];
