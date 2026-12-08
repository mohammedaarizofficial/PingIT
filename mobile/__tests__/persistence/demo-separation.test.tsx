import { act, render, screen, waitFor } from '@testing-library/react-native';
import { useState } from 'react';

import { DEMO_REMINDERS } from '../../src/demo/reminderFixtures';
import {
  RemindersProvider,
  ScopedRemindersProvider,
  useReminders,
  type RemindersExperience,
} from '../../src/features/reminders/RemindersProvider';
import RemindersScreen from '../../src/features/reminders/RemindersScreen';
import { createMemoryReminderStore } from '../../src/features/reminders/reminderStore';
import type { Reminder } from '../../src/types/reminders';
import { createFakeReminderApi } from '../helpers/fakeReminderApi';
import { Providers } from '../helpers/Providers';

// Storage is the in-memory store with the same scope and user-only rules. The SQL itself is covered in
// reminder-store-ownership.test.ts against a real SQLite file.
jest.mock('expo-sqlite', () => ({}));
jest.mock('../../src/features/reminders/reminderStore', () => {
  const actual = jest.requireActual('../../src/features/reminders/reminderStore');
  return { ...actual, createSqliteReminderStore: () => actual.createMemoryReminderStore() };
});

// The signed-in account talks to a fake server, so its writes are confirmed the way the backend would.
const mockApi = createFakeReminderApi();
const mockAuthState: {
  status: string;
  user: { id: string; timezone: string } | undefined;
  authRequest: typeof mockApi.request;
} = { status: 'signed-out', user: undefined, authRequest: mockApi.request };
jest.mock('../../src/auth/AuthProvider', () => ({ useAuth: () => mockAuthState }));
jest.mock('expo-router', () => ({
  router: { navigate: jest.fn(), push: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => ({}),
}));

type Api = ReturnType<typeof useReminders>;
let api: Api | null = null;
function Probe() {
  api = useReminders();
  return null;
}

function Harness() {
  return (
    <ScopedRemindersProvider initialReminders={DEMO_REMINDERS}>
      <Probe />
    </ScopedRemindersProvider>
  );
}

type View = Awaited<ReturnType<typeof render>>;

const titles = () => (api ? api.reminders.map((r) => r.title) : []);
const demoTitle = DEMO_REMINDERS[0].title;

async function change(fn: (a: Api) => void) {
  await act(async () => {
    fn(api!);
  });
}

async function signIn(view: View, id: string) {
  mockAuthState.status = 'signed-in';
  mockAuthState.user = { id, timezone: 'Europe/Berlin' };
  await view.rerender(<Harness />);
  await waitFor(() => expect(api!.ready).toBe(true));
}

/** Pending logout, then the signed-out (guest) state: a sign-out. */
async function signOut(view: View) {
  mockAuthState.status = 'logout-pending';
  mockAuthState.user = undefined;
  await view.rerender(<Harness />);
  mockAuthState.status = 'signed-out';
  await view.rerender(<Harness />);
  await waitFor(() => expect(api!.ready).toBe(true));
}

async function pending(view: View) {
  mockAuthState.status = 'logout-pending';
  mockAuthState.user = undefined;
  await view.rerender(<Harness />);
}

async function startGuest() {
  mockAuthState.status = 'signed-out';
  mockAuthState.user = undefined;
  const view = await render(<Harness />);
  await waitFor(() => expect(titles()).toContain(demoTitle));
  await waitFor(() => expect(api!.ready).toBe(true));
  return view;
}

beforeEach(() => {
  api = null;
  mockAuthState.status = 'signed-out';
  mockAuthState.user = undefined;
});

describe('demo reminders are shown only in the guest experience', () => {
  it('a guest sees the demo reminders', async () => {
    await startGuest();
    expect(titles()).toEqual(expect.arrayContaining(DEMO_REMINDERS.map((d) => d.title)));
  });

  it('an authenticated account never sees demo reminders', async () => {
    const view = await startGuest();
    await signIn(view, 'user-a');
    expect(titles()).toEqual([]);
    expect(titles().some((t) => DEMO_REMINDERS.some((d) => d.title === t))).toBe(false);
  });

  it('the Reminders screen labels every demo reminder with "Demo data" for a guest', async () => {
    await render(
      <Providers initialReminders={DEMO_REMINDERS}>
        <RemindersScreen />
      </Providers>,
    );
    expect(screen.getAllByTestId('demo-badge')).toHaveLength(DEMO_REMINDERS.length);
    expect(screen.getAllByText('Demo data').length).toBe(DEMO_REMINDERS.length);
  });

  it('the Reminders screen shows no demo label for an account', async () => {
    await render(
      <Providers initialReminders={DEMO_REMINDERS} experience="account">
        <RemindersScreen />
      </Providers>,
    );
    expect(screen.queryAllByTestId('demo-badge')).toHaveLength(0);
    expect(screen.queryByText(demoTitle)).toBeNull();
  });
});

describe('account isolation', () => {
  it('account A cannot see account B reminders, and B cannot see A', async () => {
    const view = await startGuest();
    await signIn(view, 'user-a');
    await change((a) => a.addReminder({ title: 'Alex item', description: '', dueAt: '2026-12-09T10:30' }));
    await waitFor(() => expect(titles()).toEqual(['Alex item']));

    await signOut(view);
    await signIn(view, 'user-b');
    expect(titles()).toEqual([]);
    await change((a) => a.addReminder({ title: 'Bea item', description: '', dueAt: '2026-12-09T10:30' }));
    await waitFor(() => expect(titles()).toEqual(['Bea item']));

    await signOut(view);
    await signIn(view, 'user-a');
    await waitFor(() => expect(titles()).toEqual(['Alex item']));
  });

  it('a pending logout shows no reminders, and an add during it is ignored', async () => {
    const view = await startGuest();
    await signIn(view, 'user-a');
    await change((a) => a.addReminder({ title: 'Alex item', description: '', dueAt: '2026-12-09T10:30' }));
    await waitFor(() => expect(titles()).toEqual(['Alex item']));

    await pending(view);
    expect(titles()).toEqual([]);
    await change((a) => a.addReminder({ title: 'During pending', description: '', dueAt: null }));

    await signIn(view, 'user-a');
    await waitFor(() => expect(titles()).toEqual(['Alex item']));
  });
});

describe('login and logout never merge or expose reminders', () => {
  it('logging in does not merge guest or demo reminders into the account', async () => {
    const view = await startGuest();
    await change((a) => a.addReminder({ title: 'Guest item', description: '', dueAt: null }));
    await waitFor(() => expect(titles()).toContain('Guest item'));

    await signIn(view, 'user-a');
    expect(titles()).toEqual([]);
    expect(titles()).not.toContain('Guest item');
  });

  it('logging out does not expose the previous account reminders as guest reminders', async () => {
    const view = await startGuest();
    await signIn(view, 'user-a');
    await change((a) => a.addReminder({ title: 'Alex item', description: '', dueAt: '2026-12-09T10:30' }));
    await waitFor(() => expect(titles()).toEqual(['Alex item']));

    await signOut(view);
    expect(titles()).not.toContain('Alex item');
    expect(titles()).toEqual(expect.arrayContaining(DEMO_REMINDERS.map((d) => d.title)));
  });

  it('guest reminders survive an account session and are shown again to the guest', async () => {
    const view = await startGuest();
    await change((a) => a.addReminder({ title: 'Guest item', description: '', dueAt: null }));
    await waitFor(() => expect(titles()).toContain('Guest item'));

    await signIn(view, 'user-a');
    await signOut(view);
    await waitFor(() => expect(titles()).toContain('Guest item'));
  });
});

describe('demo edits', () => {
  it('stay available during the guest session, and reset to the original fixtures on sign-out', async () => {
    const view = await startGuest();
    const original = DEMO_REMINDERS.find((d) => d.id === 'demo-1')!;

    await change((a) => a.toggleCompleted('demo-1'));
    await change((a) => a.deleteReminder('demo-2'));
    await waitFor(() => expect(api!.reminders.find((r) => r.id === 'demo-1')?.completed).toBe(!original.completed));
    expect(api!.reminders.some((r) => r.id === 'demo-2')).toBe(false);

    await signIn(view, 'user-a');
    await signOut(view);
    expect(api!.reminders.find((r) => r.id === 'demo-1')?.completed).toBe(original.completed);
    expect(api!.reminders.some((r) => r.id === 'demo-2')).toBe(true);
  });
});

describe('demo reminders never reach the backend', () => {
  it('demo edits and deletes make no network request', async () => {
    const original = globalThis.fetch;
    const fetchSpy = jest.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    try {
      await startGuest();
      await change((a) => a.toggleCompleted('demo-1'));
      await change((a) => a.completeReminder('demo-3'));
      await change((a) => a.updateDueAt('demo-4', '2999-01-01T09:00'));
      await change((a) => a.deleteReminder('demo-5'));
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('explicit experiences (memory mode)', () => {
  function Memory({ experience, scope }: { experience?: RemindersExperience; scope?: string | null }) {
    // One store per mount: a new store on every render would reload the list on every render.
    const [store] = useState(() => createMemoryReminderStore());
    return (
      <RemindersProvider
        initialReminders={DEMO_REMINDERS}
        experience={experience}
        scope={scope}
        store={scope === undefined ? undefined : store}
      >
        <Probe />
      </RemindersProvider>
    );
  }

  it('with no explicit scope or experience, memory mode is the guest experience', async () => {
    await render(<Memory />);
    expect(titles()).toEqual(expect.arrayContaining(DEMO_REMINDERS.map((d) => d.title)));
  });

  it('an explicit account experience shows no demo reminders', async () => {
    await render(<Memory experience="account" />);
    expect(titles()).toEqual([]);
  });

  it('an explicit hidden experience shows nothing and ignores writes', async () => {
    await render(<Memory experience="hidden" />);
    expect(titles()).toEqual([]);
    await change((a) => a.addReminder({ title: 'Ignored', description: '', dueAt: null }));
    expect(titles()).toEqual([]);
  });

  it('an explicit account experience never falls back to guest, even for the guest scope', async () => {
    await render(<Memory scope="guest" experience="account" />);
    await waitFor(() => expect(api!.ready).toBe(true));
    expect(titles()).toEqual([]);
  });
});

describe('existing reminder CRUD still works for each account', () => {
  it('a guest can add, complete, change the time of and delete its own reminder', async () => {
    await startGuest();
    await change((a) => a.addReminder({ title: 'Mine', description: '', dueAt: null }));
    await waitFor(() => expect(titles()).toContain('Mine'));
    const id = api!.reminders.find((r) => r.title === 'Mine')!.id;
    await change((a) => a.completeReminder(id));
    await waitFor(() => expect(api!.reminders.find((r) => r.id === id)?.completed).toBe(true));
    await change((a) => a.updateDueAt(id, '2999-02-02T10:00'));
    await waitFor(() => expect(api!.reminders.find((r) => r.id === id)?.dueAt).toBe('2999-02-02T10:00'));
    await change((a) => a.deleteReminder(id));
    await waitFor(() => expect(titles()).not.toContain('Mine'));
  });
});
