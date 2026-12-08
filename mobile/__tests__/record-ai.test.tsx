import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import RecordScreen from '../src/features/record/RecordScreen';
import { RecordingProvider } from '../src/features/record/RecordingProvider';
import { ApiError } from '../src/services/http';

// Typed text: signed-in accounts go through the backend interpretation; guests never call it.
const mockAuthRequest = jest.fn();
const mockAuth = {
  status: 'signed-in' as 'signed-in' | 'signed-out',
  user: { timezone: 'UTC' } as { timezone: string } | null,
  authRequest: mockAuthRequest,
};
jest.mock('../src/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));

const mockAddReminder = jest.fn();
const mockReminders = { accountMode: true, addReminder: mockAddReminder };
jest.mock('../src/features/reminders/RemindersProvider', () => ({ useReminders: () => mockReminders }));

jest.mock('expo-router', () => ({
  router: { navigate: jest.fn(), push: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => ({}),
}));

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

function Screen({ children }: { children: ReactNode }) {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <RecordingProvider>{children}</RecordingProvider>
    </SafeAreaProvider>
  );
}

const ready = (overrides: Record<string, unknown> = {}) => ({
  interpretation: {
    status: 'ready',
    task: 'Call the dentist',
    trigger_type: 'time',
    scheduled_at: '2099-06-01T10:30:00Z',
    place_categories: [],
    radius_m: null,
    clarification_question: null,
    ...overrides,
  },
});

const typeAndPreview = async (text: string) => {
  await fireEvent.changeText(screen.getByLabelText('Or type a reminder'), text);
  await fireEvent.press(screen.getByRole('button', { name: 'Preview' }));
};

beforeEach(() => {
  mockAuthRequest.mockReset();
  mockAddReminder.mockReset().mockResolvedValue(null);
  mockAuth.status = 'signed-in';
  mockAuth.user = { timezone: 'UTC' };
  mockReminders.accountMode = true;
});

describe('typed reminders for signed-in accounts', () => {
  it('shows the interpreted task and time for review, and saves only on confirmation', async () => {
    mockAuthRequest.mockResolvedValue(ready());
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );

    await typeAndPreview('call the dentist on June 1 at 10:30');

    await waitFor(() => expect(screen.getByLabelText('Date (YYYY-MM-DD)').props.value).toBe('2099-06-01'));
    expect(screen.getByLabelText('Time (HH:mm)').props.value).toBe('10:30');
    expect(screen.getByText('Call the dentist')).toBeTruthy();
    expect(screen.getByText('At the time shown below')).toBeTruthy();
    expect(mockAuthRequest).toHaveBeenCalledWith('/api/v1/reminders/interpret', {
      method: 'POST',
      body: { text: 'call the dentist on June 1 at 10:30', timezone: 'UTC' },
    });
    expect(mockAddReminder).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(mockAddReminder).toHaveBeenCalledWith({
        title: 'Call the dentist',
        description: '',
        dueAt: '2099-06-01T10:30',
      }),
    );
    expect(mockAddReminder).toHaveBeenCalledTimes(1);
  });

  it('does not save a clarification result, and shows its question', async () => {
    mockAuthRequest.mockResolvedValue({
      interpretation: {
        status: 'needs_clarification',
        task: null,
        trigger_type: null,
        scheduled_at: null,
        place_categories: [],
        radius_m: null,
        clarification_question: 'What time should I remind you?',
      },
    });
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );

    await typeAndPreview('call the dentist');

    await waitFor(() => expect(screen.getByText('What time should I remind you?')).toBeTruthy());
    expect(screen.getByTestId('clarification-card')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(mockAddReminder).not.toHaveBeenCalled();
  });

  it('refuses a location result with a message and saves nothing', async () => {
    mockAuthRequest.mockResolvedValue(
      ready({ trigger_type: 'location', scheduled_at: null, place_categories: ['grocery'], radius_m: 200 }),
    );
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );

    await typeAndPreview('remind me to get milk at the grocery store');

    await waitFor(() =>
      expect(screen.getByText(/needs a trigger the app cannot save yet/)).toBeTruthy(),
    );
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(mockAddReminder).not.toHaveBeenCalled();
  });

  it.each([
    [new ApiError('rate_limited', 'x', { status: 429, retryAfterSeconds: 30 }), 'Too many requests. Wait a moment and try again.'],
    [new ApiError('unauthorized', 'x', { status: 401 }), 'Your session has ended. Sign in again to use AI reminders.'],
    [new ApiError('http', 'x', { status: 422 }), 'That request could not be understood. Try rewording it.'],
    [new ApiError('http', 'x', { status: 503 }), 'The AI service is unavailable right now. Try again later.'],
    [new ApiError('network', 'x'), 'Could not reach the backend. Check your connection and try again.'],
  ])('shows a useful message for a %p failure and saves nothing', async (error, message) => {
    mockAuthRequest.mockRejectedValue(error);
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );

    await typeAndPreview('call the dentist');

    await waitFor(() => expect(screen.getByText(message)).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(mockAddReminder).not.toHaveBeenCalled();
  });

  it('sends one request while one is in flight', async () => {
    let finish: (value: unknown) => void = () => {};
    mockAuthRequest.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );

    await typeAndPreview('call the dentist');
    await fireEvent.press(screen.getByRole('button', { name: 'Preview' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Preview' }));
    expect(mockAuthRequest).toHaveBeenCalledTimes(1);

    finish(ready());
    await waitFor(() => expect(screen.getByLabelText('Date (YYYY-MM-DD)')).toBeTruthy());
  });
});

describe('guest typed reminders stay local', () => {
  it('never calls the interpretation endpoint and is not labelled as AI', async () => {
    mockReminders.accountMode = false;
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );

    await typeAndPreview('call the dentist');

    expect(mockAuthRequest).not.toHaveBeenCalled();
    expect(screen.getByText('Typed reminder')).toBeTruthy();
    expect(screen.queryByText('At the time shown below')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  });
});
