import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import RecordScreen from '../src/features/record/RecordScreen';
import { RecordingProvider } from '../src/features/record/RecordingProvider';
import { ApiError } from '../src/services/http';

// Clarification as a focused conversation for signed-in typed reminders. The backend is stateless: every
// follow-up sends the original request plus the accepted answers, and the backend reads them together.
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

const ORIGINAL = 'Remind me to call the bank tomorrow at 10 a';

const clarify = (question: string) => ({
  interpretation: {
    status: 'needs_clarification',
    task: null,
    trigger_type: null,
    scheduled_at: null,
    place_categories: [],
    radius_m: null,
    clarification_question: question,
  },
});

const ready = (task: string, scheduledAt: string) => ({
  interpretation: {
    status: 'ready',
    task,
    trigger_type: 'time',
    scheduled_at: scheduledAt,
    place_categories: [],
    radius_m: null,
    clarification_question: null,
  },
});

const typeAndPreview = async (text: string) => {
  await fireEvent.changeText(screen.getByLabelText('Or type a reminder'), text);
  await fireEvent.press(screen.getByRole('button', { name: 'Preview' }));
};

const answerAndSend = async (answer: string) => {
  await fireEvent.changeText(screen.getByLabelText('Your answer'), answer);
  await fireEvent.press(screen.getByRole('button', { name: 'Send answer' }));
};

/** The text sent by the Nth interpretation request (0-based). */
const sentText = (call: number) => (mockAuthRequest.mock.calls[call][1] as { body: { text: string } }).body.text;

const openClarification = async (question: string) => {
  mockAuthRequest.mockResolvedValueOnce(clarify(question));
  await render(
    <Screen>
      <RecordScreen />
    </Screen>,
  );
  await typeAndPreview(ORIGINAL);
  await waitFor(() => expect(screen.getByText(question)).toBeTruthy());
};

beforeEach(() => {
  mockAuthRequest.mockReset();
  mockAddReminder.mockReset().mockResolvedValue(null);
  mockAuth.status = 'signed-in';
  mockAuth.user = { timezone: 'UTC' };
  mockReminders.accountMode = true;
});

describe('clarification is a focused conversation step', () => {
  it('hides the original composer and preview, and shows only the question and an answer input', async () => {
    await openClarification('Did you mean 10 AM?');

    expect(screen.queryByLabelText('Or type a reminder')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
    expect(screen.queryByTestId('preview-card')).toBeNull();
    expect(screen.getByLabelText('Your answer')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send answer' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit request' })).toBeTruthy();
  });

  it('sends the exact Original and Answer text to the same endpoint, and saves nothing', async () => {
    await openClarification('Did you mean 10 AM?');
    mockAuthRequest.mockResolvedValueOnce(ready('Call the bank', '2099-06-02T10:00:00Z'));

    await answerAndSend('10 AM');

    await waitFor(() => expect(screen.getByLabelText('Date (YYYY-MM-DD)').props.value).toBe('2099-06-02'));
    expect(mockAuthRequest).toHaveBeenCalledTimes(2);
    expect(mockAuthRequest.mock.calls[1]).toEqual([
      '/api/v1/reminders/interpret',
      { method: 'POST', body: { text: `Original: ${ORIGINAL}\nAnswer: 10 AM`, timezone: 'UTC' } },
    ]);
    expect(mockAddReminder).not.toHaveBeenCalled();
  });

  it('a ready follow-up opens the preview with the corrected result, and saves only after confirmation', async () => {
    await openClarification('Did you mean 10 AM?');
    mockAuthRequest.mockResolvedValueOnce(ready('Call the bank', '2099-06-02T10:00:00Z'));

    await answerAndSend('10 AM');

    await waitFor(() => expect(screen.getByText('Call the bank')).toBeTruthy());
    expect(screen.queryByText('Did you mean 10 AM?')).toBeNull();
    expect(screen.getByLabelText('Time (HH:mm)').props.value).toBe('10:00');
    expect(mockAddReminder).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(mockAddReminder).toHaveBeenCalledWith({
        title: 'Call the bank',
        description: '',
        dueAt: '2099-06-02T10:00',
      }),
    );
    expect(mockAddReminder).toHaveBeenCalledTimes(1);
  });

  it('another clarification keeps the original request and every earlier answer', async () => {
    await openClarification('Did you mean 10 AM?');
    mockAuthRequest.mockResolvedValueOnce(clarify('Which day?'));
    await answerAndSend('10 AM');
    await waitFor(() => expect(screen.getByText('Which day?')).toBeTruthy());
    // The answer field is cleared for the next question.
    expect(screen.getByLabelText('Your answer').props.value).toBe('');

    mockAuthRequest.mockResolvedValueOnce(ready('Call the bank', '2099-06-02T10:00:00Z'));
    await answerAndSend('June 2');

    await waitFor(() => expect(screen.getByText('Call the bank')).toBeTruthy());
    expect(sentText(1)).toBe(`Original: ${ORIGINAL}\nAnswer: 10 AM`);
    expect(sentText(2)).toBe(`Original: ${ORIGINAL}\nAnswer: 10 AM\nAnswer: June 2`);
    expect(mockAddReminder).not.toHaveBeenCalled();
  });

  it('a failed follow-up keeps the question and the typed answer, and a retry sends the same text once', async () => {
    await openClarification('Did you mean 10 AM?');
    mockAuthRequest.mockRejectedValueOnce(new ApiError('network', 'x'));

    await answerAndSend('10 AM');

    await waitFor(() =>
      expect(screen.getByText('Could not reach the backend. Check your connection and try again.')).toBeTruthy(),
    );
    expect(screen.getByText('Did you mean 10 AM?')).toBeTruthy();
    expect(screen.getByLabelText('Your answer').props.value).toBe('10 AM');
    expect(mockAddReminder).not.toHaveBeenCalled();

    mockAuthRequest.mockResolvedValueOnce(ready('Call the bank', '2099-06-02T10:00:00Z'));
    await fireEvent.press(screen.getByRole('button', { name: 'Send answer' }));

    await waitFor(() => expect(screen.getByText('Call the bank')).toBeTruthy());
    expect(mockAuthRequest).toHaveBeenCalledTimes(3);
    expect(sentText(1)).toBe(sentText(2));
    expect(sentText(2)).toBe(`Original: ${ORIGINAL}\nAnswer: 10 AM`);
  });

  it('cancel returns to the composer with the original text, and sends nothing more', async () => {
    await openClarification('Did you mean 10 AM?');

    await fireEvent.press(screen.getByRole('button', { name: 'Edit request' }));

    expect(screen.queryByText('Did you mean 10 AM?')).toBeNull();
    expect(screen.queryByLabelText('Your answer')).toBeNull();
    expect(screen.getByLabelText('Or type a reminder').props.value).toBe(ORIGINAL);
    expect(screen.getByRole('button', { name: 'Preview' })).toBeTruthy();
    expect(mockAuthRequest).toHaveBeenCalledTimes(1);
  });

  it('a reply that arrives after cancel cannot change the screen', async () => {
    await openClarification('Did you mean 10 AM?');
    let finish: (value: unknown) => void = () => {};
    mockAuthRequest.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await answerAndSend('10 AM');

    await fireEvent.press(screen.getByRole('button', { name: 'Edit request' }));
    await act(async () => finish(ready('Call the bank', '2099-06-02T10:00:00Z')));

    expect(screen.getByLabelText('Or type a reminder').props.value).toBe(ORIGINAL);
    expect(screen.queryByTestId('preview-card')).toBeNull();
    expect(mockAddReminder).not.toHaveBeenCalled();
  });

  it('a second submission while one is in flight sends nothing', async () => {
    await openClarification('Did you mean 10 AM?');
    let finish: (value: unknown) => void = () => {};
    mockAuthRequest.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await answerAndSend('10 AM');
    await fireEvent.press(screen.getByRole('button', { name: 'Send answer' }));

    expect(mockAuthRequest).toHaveBeenCalledTimes(2);
    await act(async () => finish(ready('Call the bank', '2099-06-02T10:00:00Z')));
    await waitFor(() => expect(screen.getByText('Call the bank')).toBeTruthy());
  });

  it('an empty answer is refused without a request', async () => {
    await openClarification('Did you mean 10 AM?');

    await fireEvent.press(screen.getByRole('button', { name: 'Send answer' }));

    expect(mockAuthRequest).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Write an answer first.')).toBeTruthy();
  });
});
