import { render, waitFor } from '@testing-library/react-native';

import { NotificationSync, scopeFor } from '../../src/notifications/NotificationSync';
import { cancelAllNotifications, notifyGeofenceReminderEntered } from '../../src/notifications';
import type { Reminder } from '../../src/types/reminders';

// Native modules and the database are replaced. The scheduler, store and sync component run for real.
jest.mock('expo-sqlite', () => ({}));
// The SQLite store is replaced by the in-memory store (the same interface). Native storage is not
// available under Jest; the SQLite queries are covered by the store's own shape in `store.ts`.
jest.mock('../../src/notifications/store', () => {
  const actual = jest.requireActual('../../src/notifications/store');
  return { ...actual, createSqliteStore: () => actual.createMemoryStore() };
});

const mockNotifications = {
  listener: null as null | ((response: unknown) => void),
  last: null as unknown,
  scheduleCalls: [] as { content: unknown; trigger: unknown }[],
  cancelCalls: [] as string[],
  nextId: 1,
};

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => undefined),
  AndroidImportance: { HIGH: 4 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
  getPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  scheduleNotificationAsync: jest.fn(async (input: { content: unknown; trigger: unknown }) => {
    mockNotifications.scheduleCalls.push(input);
    return `native-${mockNotifications.nextId++}`;
  }),
  cancelScheduledNotificationAsync: jest.fn(async (id: string) => {
    mockNotifications.cancelCalls.push(id);
  }),
  addNotificationResponseReceivedListener: jest.fn((listener: (response: unknown) => void) => {
    mockNotifications.listener = listener;
    return { remove: jest.fn() };
  }),
  getLastNotificationResponse: jest.fn(() => mockNotifications.last),
}));

const mockNavigate = jest.fn();
jest.mock('expo-router', () => ({ router: { navigate: (...args: unknown[]) => mockNavigate(...args) } }));

const mockAuthState = { status: 'signed-in' as string, user: { id: 'user-a' } as { id: string } | undefined };
jest.mock('../../src/auth/AuthProvider', () => ({ useAuth: () => mockAuthState }));

let mockReminderList: Reminder[] = [];
jest.mock('../../src/features/reminders/RemindersProvider', () => ({
  useReminders: () => ({ reminders: mockReminderList, ready: true }),
}));

function timed(id: string, dueAt: string): Reminder {
  return { id, title: `Title ${id}`, description: '', dueAt, completed: false, source: 'user' };
}

beforeEach(async () => {
  jest.clearAllMocks();
  // The scheduler is a module singleton. Clear what earlier tests stored, then reset the counters.
  await cancelAllNotifications();
  mockNotifications.listener = null;
  mockNotifications.last = null;
  mockNotifications.scheduleCalls = [];
  mockNotifications.cancelCalls = [];
  mockNotifications.nextId = 1;
  mockNavigate.mockReset();
  mockAuthState.status = 'signed-in';
  mockAuthState.user = { id: 'user-a' };
  mockReminderList = [];
});

function response(identifier: string, data: unknown) {
  return { notification: { request: { identifier, content: { data } } } };
}

describe('scopeFor', () => {
  it.each([
    ['signed-in', 'user-a', 'user-a'],
    ['signed-out', undefined, 'guest'],
    ['logout-pending', 'user-a', null],
    ['loading', undefined, undefined],
    ['unreachable', undefined, undefined],
  ])('%s maps to the expected scope', (status, userId, expected) => {
    expect(scopeFor(status as never, userId)).toBe(expected);
  });
});

describe('NotificationSync', () => {
  it('schedules notifications for the signed-in account and ignores demo reminders', async () => {
    mockReminderList = [timed('r1', '2026-12-31T12:00'), { ...timed('demo', '2026-12-31T12:00'), source: 'demo' }];
    render(<NotificationSync />);
    await waitFor(() => expect(mockNotifications.scheduleCalls).toHaveLength(1));
    expect(mockNotifications.scheduleCalls[0].trigger).toMatchObject({ type: 'date', channelId: 'reminders' });
  });

  it('cancels every notification when the account goes into logout-pending', async () => {
    mockReminderList = [timed('r1', '2026-12-31T12:00')];
    const view = await render(<NotificationSync />);
    await waitFor(() => expect(mockNotifications.scheduleCalls).toHaveLength(1));
    mockAuthState.status = 'logout-pending';
    mockAuthState.user = undefined;
    await view.rerender(<NotificationSync />);
    await waitFor(() => expect(mockNotifications.cancelCalls).toHaveLength(1));
  });

  it('a tap on a reminder notification opens the Reminders tab', async () => {
    render(<NotificationSync />);
    await waitFor(() => expect(mockNotifications.listener).not.toBeNull());
    mockNotifications.listener!(response('tap-1', { kind: 'reminder', reminderId: 'r1', source: 'time' }));
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/reminders', params: { reminderId: 'r1' } });
  });

  it('the same response delivered twice is handled once', async () => {
    render(<NotificationSync />);
    await waitFor(() => expect(mockNotifications.listener).not.toBeNull());
    const tap = response('tap-2', { kind: 'reminder', reminderId: 'r1' });
    mockNotifications.last = tap;
    mockNotifications.listener!(tap);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledTimes(1));
    mockNotifications.listener!(tap);
    expect(mockNavigate).toHaveBeenCalledTimes(1);
  });

  it('a tap opens the Reminders tab with the notified reminder selected', async () => {
    render(<NotificationSync />);
    await waitFor(() => expect(mockNotifications.listener).not.toBeNull());
    mockNotifications.listener!(response('tap-3', { kind: 'reminder', reminderId: 'r9', source: 'time' }));
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/reminders', params: { reminderId: 'r9' } });
  });

  it('a cold launch from a notification is handled once', async () => {
    mockNotifications.last = response('cold-1', { kind: 'reminder', reminderId: 'r1' });
    render(<NotificationSync />);
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/reminders', params: { reminderId: 'r1' } }),
    );
    expect(mockNavigate).toHaveBeenCalledTimes(1);
  });

  it('ignores responses that are not reminder notifications, and never crashes on malformed data', async () => {
    render(<NotificationSync />);
    await waitFor(() => expect(mockNotifications.listener).not.toBeNull());
    mockNotifications.listener!(response('other', { kind: 'system' }));
    mockNotifications.listener!({ notification: {} });
    mockNotifications.listener!(response('bad', null));
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('a tap that cannot navigate does not throw', async () => {
    mockNavigate.mockImplementation(() => {
      throw new Error('unroutable');
    });
    render(<NotificationSync />);
    await waitFor(() => expect(mockNotifications.listener).not.toBeNull());
    expect(() => mockNotifications.listener!(response('x', { kind: 'reminder', reminderId: 'r1' }))).not.toThrow();
  });

  it('the geofence entry point is usable once the component is mounted (no scope means no delivery)', async () => {
    mockAuthState.status = 'logout-pending';
    mockAuthState.user = undefined;
    await render(<NotificationSync />);
    await expect(notifyGeofenceReminderEntered('r1', 'place-1')).resolves.toEqual({
      status: 'skipped',
      reason: 'no-scope',
    });
  });

  it('cancelAllNotifications removes stored notifications', async () => {
    mockReminderList = [timed('r1', '2026-12-31T12:00')];
    render(<NotificationSync />);
    await waitFor(() => expect(mockNotifications.scheduleCalls).toHaveLength(1));
    await cancelAllNotifications();
    expect(mockNotifications.cancelCalls).toHaveLength(1);
  });
});
