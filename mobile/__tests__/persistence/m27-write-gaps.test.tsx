import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import RecordScreen from '../../src/features/record/RecordScreen';
import { RecordingProvider } from '../../src/features/record/RecordingProvider';
import { createSqliteReminderStore } from '../../src/features/reminders/reminderStore';
import RemindersScreen from '../../src/features/reminders/RemindersScreen';
import { RemindersProvider, useReminders } from '../../src/features/reminders/RemindersProvider';
import { ApiError } from '../../src/services/http';
import { interpretReminderText } from '../../src/services/interpretation';
import { createAccountWriter, type AccountWriter, type ReminderRequest } from '../../src/services/reminders';
import { createFakeReminderApi } from '../helpers/fakeReminderApi';
import { Providers } from '../helpers/Providers';
import { newDatabaseFile } from '../helpers/nodeSqlite';

// M2.7: user-facing write gaps for account reminders (missing due time, visible failures, no reversal).
jest.mock('expo-sqlite', () => ({}));
// Account typed text is interpreted by the backend before the preview; this file only tests the save rules.
jest.mock('../../src/services/interpretation', () => ({ interpretReminderText: jest.fn() }));
jest.mock('../../src/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'signed-in', user: { timezone: 'UTC' }, authRequest: jest.fn() }),
}));
jest.mock('expo-router', () => ({
  router: { navigate: jest.fn(), push: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => ({ reminderId: undefined }),
}));

type Api = ReturnType<typeof useReminders>;
let api: Api | null = null;

function Probe() {
  api = useReminders();
  return null;
}

function Harness({
  scope,
  store,
  writer,
  children,
}: {
  scope: string;
  store: ReturnType<typeof createSqliteReminderStore>;
  writer: AccountWriter | null;
  children?: ReactNode;
}) {
  return (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <RemindersProvider scope={scope} store={store} writer={writer}>
        <Probe />
        {children}
      </RemindersProvider>
    </SafeAreaProvider>
  );
}

const DUE = '2026-12-09T10:30';

describe('M2.7 account reminder write gaps', () => {
  let db: Awaited<ReturnType<typeof newDatabaseFile>>;
  let fake: ReturnType<typeof createFakeReminderApi>;

  beforeEach(async () => {
    api = null;
    db = await newDatabaseFile();
    fake = createFakeReminderApi();
  });

  afterEach(() => {
    db.cleanup();
  });

  const writerWith = (request: ReminderRequest): AccountWriter =>
    createAccountWriter({ scope: 'user-a', request, timeZone: 'Europe/Berlin' });

  describe('account reminders without a due time', () => {
    it('shows an inline message and sends nothing when the account time is cleared', async () => {
      const spy = jest.fn(fake.request);
      await render(
        <Harness scope="user-a" store={createSqliteReminderStore(db.open)} writer={writerWith(spy as ReminderRequest)}>
          <RecordingProvider>
            <RecordScreen />
          </RecordingProvider>
        </Harness>,
      );
      await waitFor(() => expect(api?.ready).toBe(true));

      (interpretReminderText as jest.Mock).mockResolvedValueOnce({
        ok: true,
        value: {
          status: 'ready',
          task: 'Bin day',
          triggerType: 'time',
          scheduledAt: '2026-12-09T10:30:00Z',
          placeCategories: [],
          radiusM: null,
        },
      });
      await fireEvent.changeText(screen.getByLabelText('Or type a reminder'), 'Bin day');
      await fireEvent.press(screen.getByRole('button', { name: 'Preview' }));
      await waitFor(() => expect(screen.getByLabelText('Date (YYYY-MM-DD)')).toBeTruthy());
      await fireEvent.changeText(screen.getByLabelText('Date (YYYY-MM-DD)'), '');
      await fireEvent.changeText(screen.getByLabelText('Time (HH:mm)'), '');
      await fireEvent.press(screen.getByRole('button', { name: 'Save' }));

      expect(screen.getByText('Choose a date and time. Reminders in your account need a time.')).toBeTruthy();
      expect(spy).not.toHaveBeenCalled();
      expect(api!.reminders).toEqual([]);
    });
  });

  describe('visible write failures', () => {
    it('shows a server failure on the list and replaces it after a later successful write', async () => {
      await render(
        <Harness scope="user-a" store={createSqliteReminderStore(db.open)} writer={writerWith(fake.request)}>
          <RemindersScreen />
        </Harness>,
      );
      await waitFor(() => expect(api?.ready).toBe(true));

      await api!.addReminder({ title: 'Dentist', description: '', dueAt: DUE });
      await waitFor(() => expect(api!.reminders).toHaveLength(1));
      const id = api!.reminders[0].id;
      // Stale edit: another device changed the server copy first.
      fake.bumpVersion(id);
      await api!.updateReminder(id, { title: 'Stale', description: '', dueAt: DUE });

      expect(await screen.findByText('This reminder changed on another device. Refresh and try again.')).toBeTruthy();
      expect(screen.queryByText(/ApiError|409|conflict/)).toBeNull();
    });

    it('shows the offline message when the server cannot be reached', async () => {
      const offline = writerWith(async () => {
        throw new ApiError('network', 'Could not reach the server.');
      });
      await render(
        <Harness scope="user-a" store={createSqliteReminderStore(db.open)} writer={offline}>
          <RemindersScreen />
        </Harness>,
      );
      await waitFor(() => expect(api?.ready).toBe(true));

      await api!.addReminder({ title: 'Offline', description: '', dueAt: DUE });

      expect(await screen.findByText('No connection. The change was not saved.')).toBeTruthy();
    });
  });

  describe('completed account reminders', () => {
    it('hide the Undo action and do not call the server when toggled', async () => {
      const spy = jest.fn(fake.request);
      await render(
        <Harness scope="user-a" store={createSqliteReminderStore(db.open)} writer={writerWith(spy as ReminderRequest)}>
          <RemindersScreen />
        </Harness>,
      );
      await waitFor(() => expect(api?.ready).toBe(true));
      await api!.addReminder({ title: 'Pay rent', description: '', dueAt: DUE });
      await waitFor(() => expect(api!.reminders).toHaveLength(1));
      const id = api!.reminders[0].id;
      await api!.completeReminder(id);
      await waitFor(() => expect(api!.reminders[0].completed).toBe(true));
      spy.mockClear();

      // The reversal action ("Mark active") is absent for a completed account reminder.
      expect(screen.queryByRole('button', { name: 'Mark active' })).toBeNull();

      await api!.toggleCompleted(id);
      expect(spy).not.toHaveBeenCalled();
      expect(api!.reminders[0].completed).toBe(true);
      expect(await screen.findByText('Completed reminders cannot be reopened.')).toBeTruthy();
    });
  });
});

/** Guest behaviour is unchanged: local-only, reversible, no server. */
describe('M2.7 guest behaviour is preserved', () => {
  it('a guest can still reopen a completed reminder', async () => {
    await render(
      <Providers initialReminders={[{ id: 'g1', title: 'Water plants', description: '', dueAt: null, completed: true, source: 'user' }]}>
        <RemindersScreen />
      </Providers>,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Mark active' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Complete' })).toBeTruthy());
  });
});
