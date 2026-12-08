import { act, render, waitFor } from '@testing-library/react-native';

import { createSqliteReminderStore } from '../../src/features/reminders/reminderStore';
import { RemindersProvider, useReminders } from '../../src/features/reminders/RemindersProvider';
import { ApiError } from '../../src/services/http';
import { createAccountWriter, type AccountWriter, type ReminderRequest } from '../../src/services/reminders';
import { createFakeReminderApi } from '../helpers/fakeReminderApi';
import { newDatabaseFile } from '../helpers/nodeSqlite';

// Account writes are server-first (M2.6): SQLite changes only after the backend confirms the write.
jest.mock('expo-sqlite', () => ({}));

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
}: {
  scope: string | null;
  store: ReturnType<typeof createSqliteReminderStore>;
  writer: AccountWriter | null;
}) {
  return (
    <RemindersProvider scope={scope} store={store} writer={writer}>
      <Probe />
    </RemindersProvider>
  );
}

const titles = () => (api ? api.reminders.map((r) => r.title) : []);

async function act_(fn: (a: Api) => void) {
  await act(async () => {
    fn(api!);
  });
}

async function storedRows(db: Awaited<ReturnType<typeof newDatabaseFile>>, scope: string) {
  const connection = await db.open();
  return connection.getAllAsync<{ id: string; title: string; completed: number; lock_version: number | null; status: string | null; snooze_until: string | null }>(
    'SELECT id, title, completed, lock_version, status, snooze_until FROM reminders WHERE scope = ? ORDER BY id',
    [scope],
  );
}

const DUE = '2026-12-09T10:30';

describe('account writes are confirmed by the server before SQLite changes', () => {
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

  function writerFor(scope: string, request: ReminderRequest = fake.request): AccountWriter {
    return createAccountWriter({ scope, request, timeZone: 'Europe/Berlin' });
  }

  it('a successful create stores the server reminder with its server id and lock version', async () => {
    const view = await render(<Harness scope="user-a" store={createSqliteReminderStore(db.open)} writer={writerFor('user-a')} />);
    await waitFor(() => expect(api?.ready).toBe(true));

    await act_((a) => a.addReminder({ title: 'Dentist', description: '', dueAt: DUE }));

    await waitFor(() => expect(titles()).toEqual(['Dentist']));
    const rows = await storedRows(db, 'user-a');
    expect(rows).toEqual([expect.objectContaining({ title: 'Dentist', lock_version: 1, status: 'active', completed: 0 })]);
    expect(rows[0].id).toMatch(/^srv-/);
    expect(api!.writeFailure).toBeNull();
    await view.unmount();
  });

  it('a server rejection leaves SQLite and the list unchanged, and reports the reason', async () => {
    const view = await render(<Harness scope="user-a" store={createSqliteReminderStore(db.open)} writer={writerFor('user-a')} />);
    await waitFor(() => expect(api?.ready).toBe(true));

    await act_((a) => a.addReminder({ title: '', description: '', dueAt: DUE }));

    await waitFor(() => expect(api!.writeFailure).toBe('validation'));
    expect(titles()).toEqual([]);
    expect(await storedRows(db, 'user-a')).toEqual([]);
    await view.unmount();
  });

  it('an offline create is not shown as persisted, and nothing is queued', async () => {
    const offline = writerFor('user-a', async () => {
      throw new ApiError('network', 'Could not reach the server.');
    });
    const view = await render(<Harness scope="user-a" store={createSqliteReminderStore(db.open)} writer={offline} />);
    await waitFor(() => expect(api?.ready).toBe(true));

    await act_((a) => a.addReminder({ title: 'Offline', description: '', dueAt: DUE }));

    await waitFor(() => expect(api!.writeFailure).toBe('offline'));
    expect(titles()).toEqual([]);
    expect(await storedRows(db, 'user-a')).toEqual([]);
    await view.unmount();
  });

  it('a successful edit stores the new server version; a stale edit is a conflict and changes nothing locally', async () => {
    const view = await render(<Harness scope="user-a" store={createSqliteReminderStore(db.open)} writer={writerFor('user-a')} />);
    await waitFor(() => expect(api?.ready).toBe(true));
    await act_((a) => a.addReminder({ title: 'Dentist', description: '', dueAt: DUE }));
    await waitFor(() => expect(titles()).toEqual(['Dentist']));
    const id = api!.reminders[0].id;

    await act_((a) => a.updateReminder(id, { title: 'Dentist (moved)', description: 'Bring card', dueAt: DUE }));
    await waitFor(() => expect(titles()).toEqual(['Dentist (moved)']));
    expect(await storedRows(db, 'user-a')).toEqual([expect.objectContaining({ title: 'Dentist (moved)', lock_version: 2 })]);

    // Another device changes the server copy. This device's next edit must not overwrite it.
    fake.bumpVersion(id);
    await act_((a) => a.updateReminder(id, { title: 'Stale edit', description: '', dueAt: DUE }));
    await waitFor(() => expect(api!.writeFailure).toBe('conflict'));
    expect(titles()).toEqual(['Dentist (moved)']);
    expect(await storedRows(db, 'user-a')).toEqual([expect.objectContaining({ title: 'Dentist (moved)', lock_version: 2 })]);
    await view.unmount();
  });

  it('completion is stored after the server confirms it, and cannot be reversed', async () => {
    const view = await render(<Harness scope="user-a" store={createSqliteReminderStore(db.open)} writer={writerFor('user-a')} />);
    await waitFor(() => expect(api?.ready).toBe(true));
    await act_((a) => a.addReminder({ title: 'Pay rent', description: '', dueAt: DUE }));
    await waitFor(() => expect(titles()).toEqual(['Pay rent']));
    const id = api!.reminders[0].id;

    await act_((a) => a.completeReminder(id));
    await waitFor(() => expect(api!.reminders[0].completed).toBe(true));
    expect(await storedRows(db, 'user-a')).toEqual([expect.objectContaining({ completed: 1, status: 'completed' })]);

    await act_((a) => a.toggleCompleted(id));
    await waitFor(() => expect(api!.writeFailure).toBe('not_reversible'));
    expect(api!.reminders[0].completed).toBe(true);
    await view.unmount();
  });

  it('a snooze is stored with its time once the server has confirmed it', async () => {
    const view = await render(<Harness scope="user-a" store={createSqliteReminderStore(db.open)} writer={writerFor('user-a')} />);
    await waitFor(() => expect(api?.ready).toBe(true));
    await act_((a) => a.addReminder({ title: 'Stretch', description: '', dueAt: DUE }));
    await waitFor(() => expect(titles()).toEqual(['Stretch']));
    const id = api!.reminders[0].id;

    await act_((a) => a.snoozeReminder(id, '2026-12-09T11:30'));

    await waitFor(() => expect(storedRows(db, 'user-a')).resolves.toEqual([expect.objectContaining({ snooze_until: '2026-12-09T10:30:00.000Z' })]));
    await view.unmount();
  });

  it('a confirmed delete removes the row; a refused delete keeps it', async () => {
    const view = await render(<Harness scope="user-a" store={createSqliteReminderStore(db.open)} writer={writerFor('user-a')} />);
    await waitFor(() => expect(api?.ready).toBe(true));
    await act_((a) => a.addReminder({ title: 'Keep me', description: '', dueAt: DUE }));
    await act_((a) => a.addReminder({ title: 'Remove me', description: '', dueAt: DUE }));
    await waitFor(() => expect(titles()).toHaveLength(2));
    const keep = api!.reminders.find((r) => r.title === 'Keep me')!.id;
    const remove = api!.reminders.find((r) => r.title === 'Remove me')!.id;

    fake.bumpVersion(keep);
    await act_((a) => a.deleteReminder(keep));
    await waitFor(() => expect(api!.writeFailure).toBe('conflict'));
    expect(titles()).toContain('Keep me');

    await act_((a) => a.deleteReminder(remove));
    await waitFor(() => expect(titles()).toEqual(expect.arrayContaining(['Keep me'])));
    expect(titles()).not.toContain('Remove me');
    expect((await storedRows(db, 'user-a')).map((r) => r.title)).not.toContain('Remove me');
    await view.unmount();
  });

  it('a local-only account row cannot be changed on the server, and is not changed locally either', async () => {
    const store = createSqliteReminderStore(db.open);
    const connection = await db.open();
    await connection.runAsync(
      `INSERT INTO reminders (id, scope, title, description, due_at, completed, source, created_at)
       VALUES ('r-local', 'user-a', 'Local only', '', ?, 0, 'user', 1)`,
      [DUE],
    );
    const view = await render(<Harness scope="user-a" store={store} writer={writerFor('user-a')} />);
    await waitFor(() => expect(api?.ready).toBe(true));

    await act_((a) => a.completeReminder('r-local'));

    await waitFor(() => expect(api!.writeFailure).toBe('not_synced'));
    expect(await storedRows(db, 'user-a')).toEqual([expect.objectContaining({ id: 'r-local', completed: 0 })]);
    await view.unmount();
  });

  it('the account writer is not used for another scope, and guest changes stay local', async () => {
    const spy = jest.fn(fake.request);
    const view = await render(<Harness scope="guest" store={createSqliteReminderStore(db.open)} writer={writerFor('user-a', spy as ReminderRequest)} />);
    await waitFor(() => expect(api?.ready).toBe(true));

    await act_((a) => a.addReminder({ title: 'Guest item', description: '', dueAt: null }));

    await waitFor(() => expect(titles()).toEqual(['Guest item']));
    expect(spy).not.toHaveBeenCalled();
    expect(await (await db.open()).getAllAsync('SELECT id FROM reminders WHERE scope = ?', ['guest'])).toHaveLength(1);
    await view.unmount();
  });

  it('an account cannot write through another account\'s writer', async () => {
    const spy = jest.fn(fake.request);
    const view = await render(<Harness scope="user-b" store={createSqliteReminderStore(db.open)} writer={writerFor('user-a', spy as ReminderRequest)} />);
    await waitFor(() => expect(api?.ready).toBe(true));

    await act_((a) => a.addReminder({ title: 'Bea item', description: '', dueAt: DUE }));

    await waitFor(() => expect(api!.writeFailure).toBe('unavailable'));
    expect(spy).not.toHaveBeenCalled();
    expect(await storedRows(db, 'user-b')).toEqual([]);
    await view.unmount();
  });

  it('an account with no writer (signed out, or unreachable) cannot change anything', async () => {
    const view = await render(<Harness scope="user-a" store={createSqliteReminderStore(db.open)} writer={null} />);
    await waitFor(() => expect(api?.ready).toBe(true));

    await act_((a) => a.addReminder({ title: 'No session', description: '', dueAt: DUE }));

    await waitFor(() => expect(api!.writeFailure).toBe('unavailable'));
    expect(titles()).toEqual([]);
    expect(await storedRows(db, 'user-a')).toEqual([]);
    await view.unmount();
  });
});
