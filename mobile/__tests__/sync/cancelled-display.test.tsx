import { act, render, waitFor } from '@testing-library/react-native';

import { createSqliteReminderStore } from '../../src/features/reminders/reminderStore';
import { RemindersProvider, useReminders } from '../../src/features/reminders/RemindersProvider';
import { newDatabaseFile } from '../helpers/nodeSqlite';

jest.mock('expo-sqlite', () => ({}));

type Api = ReturnType<typeof useReminders>;
let api: Api | null = null;

function Probe() {
  api = useReminders();
  return null;
}

beforeEach(() => {
  api = null;
});

describe('cancelled reminders are not displayed as active', () => {
  it('a synced cancelled reminder is absent from the list the screens render', async () => {
    const fixture = await newDatabaseFile();
    try {
      const db = await fixture.open();
      await db.runAsync(
        `INSERT INTO reminders (id, scope, title, description, due_at, completed, source, created_at,
           server_id, lock_version, change_seq, trigger_type, place_categories, radius_m, status)
         VALUES ('r-live', 'user-a', 'Still due', '', NULL, 0, 'user', 1, 'r-live', 1, 1, 'time', '[]', 200, 'active'),
                ('r-gone', 'user-a', 'Cancelled', '', NULL, 0, 'user', 2, 'r-gone', 2, 2, 'time', '[]', 200, 'cancelled')`,
      );

      render(
        <RemindersProvider scope="user-a" store={createSqliteReminderStore(async () => db)}>
          <Probe />
        </RemindersProvider>,
      );

      await waitFor(() => expect(api?.ready).toBe(true));
      const titles = api!.reminders.map((r) => r.title);
      expect(titles).toEqual(['Still due']);
      expect(titles).not.toContain('Cancelled');
      await act(async () => undefined);
    } finally {
      fixture.cleanup();
    }
  });
});
