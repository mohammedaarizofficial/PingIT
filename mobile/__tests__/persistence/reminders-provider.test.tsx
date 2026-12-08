import { act, render, waitFor } from '@testing-library/react-native';

import { createSqliteReminderStore } from '../../src/features/reminders/reminderStore';
import { RemindersProvider, useReminders } from '../../src/features/reminders/RemindersProvider';
import { createAccountWriter } from '../../src/services/reminders';
import { createFakeReminderApi } from '../helpers/fakeReminderApi';
import { newDatabaseFile } from '../helpers/nodeSqlite';

jest.mock('expo-sqlite', () => ({}));

type Api = ReturnType<typeof useReminders>;
let api: Api | null = null;

// Account writes must be confirmed by the server (M2.6). This fake server confirms them.
const fakeApi = createFakeReminderApi();

function Probe() {
  api = useReminders();
  return null;
}

function Harness({ scope, store }: { scope: string | null; store: ReturnType<typeof createSqliteReminderStore> }) {
  const writer =
    scope !== null && scope !== 'guest'
      ? createAccountWriter({ scope, request: fakeApi.request, timeZone: 'Europe/Berlin' })
      : null;
  return (
    <RemindersProvider scope={scope} store={store} writer={writer}>
      <Probe />
    </RemindersProvider>
  );
}

const titles = () => (api ? api.reminders.map((r) => r.title) : []);

/** Runs a change inside an awaited act, so its asynchronous write and state update are flushed. */
async function change(fn: (a: Api) => void) {
  await act(async () => {
    fn(api!);
  });
}

beforeEach(() => {
  api = null;
});

describe('RemindersProvider with the database', () => {
  it('restores the reminders after a restart and reports ready only once loaded', async () => {
    const db = await newDatabaseFile();
    try {
      const view = await render(<Harness scope="guest" store={createSqliteReminderStore(db.open)} />);
      await waitFor(() => expect(api?.ready).toBe(true));
      await change((a) => a.addReminder({ title: 'Milk', description: '', dueAt: null }));
      await waitFor(() => expect(titles()).toEqual(['Milk']));
      await view.unmount();

      await render(<Harness scope="guest" store={createSqliteReminderStore(db.open)} />);
      await waitFor(() => expect(titles()).toEqual(['Milk']));
      expect(api!.ready).toBe(true);
    } finally {
      db.cleanup();
    }
  });

  it('keeps each account scope separate, in one database', async () => {
    const db = await newDatabaseFile();
    try {
      const view = await render(<Harness scope="guest" store={createSqliteReminderStore(db.open)} />);
      await waitFor(() => expect(api?.ready).toBe(true));
      await change((a) => a.addReminder({ title: 'Guest item', description: '', dueAt: null }));
      await waitFor(() => expect(titles()).toEqual(['Guest item']));

      await view.rerender(<Harness scope="user-a" store={createSqliteReminderStore(db.open)} />);
      await waitFor(() => expect(api?.ready).toBe(true));
      expect(titles()).toEqual([]);
      await change((a) => a.addReminder({ title: 'Alex item', description: '', dueAt: '2026-12-09T10:30' }));
      await waitFor(() => expect(titles()).toEqual(['Alex item']));

      await view.rerender(<Harness scope="guest" store={createSqliteReminderStore(db.open)} />);
      await waitFor(() => expect(titles()).toEqual(['Guest item']));
    } finally {
      db.cleanup();
    }
  });

  it('shows nothing and changes nothing for a null scope (pending logout)', async () => {
    const db = await newDatabaseFile();
    try {
      const store = createSqliteReminderStore(db.open);
      await store.insert('guest', { id: 'g', title: 'Kept', description: '', dueAt: null, completed: false, source: 'user' }, 1);
      await render(<Harness scope={null} store={store} />);
      expect(titles()).toEqual([]);
      await change((a) => a.addReminder({ title: 'Ignored', description: '', dueAt: null }));
      expect(await store.list('guest')).toEqual([expect.objectContaining({ title: 'Kept' })]);
    } finally {
      db.cleanup();
    }
  });

  it('completion and deletion are persisted and never touch another scope', async () => {
    const db = await newDatabaseFile();
    try {
      const view = await render(<Harness scope="user-a" store={createSqliteReminderStore(db.open)} />);
      await waitFor(() => expect(api?.ready).toBe(true));
      await change((a) => a.addReminder({ title: 'Task one', description: '', dueAt: '2026-12-09T10:30' }));
      await change((a) => a.addReminder({ title: 'Task two', description: '', dueAt: '2026-12-09T11:30' }));
      await waitFor(() => expect(titles()).toHaveLength(2));
      const [two, one] = api!.reminders;
      await change((a) => a.completeReminder(two.id));
      await change((a) => a.deleteReminder(one.id));
      await waitFor(() => expect(titles()).toEqual(['Task two']));
      await view.unmount();

      await render(<Harness scope="user-a" store={createSqliteReminderStore(db.open)} />);
      await waitFor(() => expect(api?.ready).toBe(true));
      expect(api!.reminders).toEqual([expect.objectContaining({ title: 'Task two', completed: true })]);
    } finally {
      db.cleanup();
    }
  });

  it('a due time can be set and is persisted', async () => {
    const db = await newDatabaseFile();
    try {
      const view = await render(<Harness scope="guest" store={createSqliteReminderStore(db.open)} />);
      await waitFor(() => expect(api?.ready).toBe(true));
      await change((a) => a.addReminder({ title: 'Dentist', description: '', dueAt: null }));
      await waitFor(() => expect(titles()).toEqual(['Dentist']));
      const id = api!.reminders[0].id;
      await change((a) => a.updateDueAt(id, '2026-12-09T14:30'));
      await waitFor(() => expect(api!.reminders[0].dueAt).toBe('2026-12-09T14:30'));
      await view.unmount();

      await render(<Harness scope="guest" store={createSqliteReminderStore(db.open)} />);
      await waitFor(() => expect(api?.ready).toBe(true));
      expect(api!.reminders[0].dueAt).toBe('2026-12-09T14:30');
    } finally {
      db.cleanup();
    }
  });
});
