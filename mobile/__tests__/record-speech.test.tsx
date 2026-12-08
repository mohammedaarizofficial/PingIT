import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import RecordScreen from '../src/features/record/RecordScreen';
import { RecordingProvider, useRecording } from '../src/features/record/RecordingProvider';
import { ExpoSpeechRecognitionModule, emitSpeech, speech as speechState } from './helpers/speechMock';
import { finish, heard, SPOKEN } from './helpers/recognition';

// Real on-device speech recognition for the Record screen. The native module is a controllable mock; each test
// emits the events the recognizer would send.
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

/** Reads the recording level from the shared context, so a test can check the waveform input. */
let level = -1;
function LevelProbe() {
  const { level: current, requestRecording } = useRecording();
  level = current;
  return (
    <>
      <Text testID="level">{String(current)}</Text>
      <Text testID="keyboard" onPress={() => requestRecording('keyboard')}>
        keyboard
      </Text>
    </>
  );
}

function Screen({ children }: { children: ReactNode }) {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <RecordingProvider>
        {children}
        <LevelProbe />
      </RecordingProvider>
    </SafeAreaProvider>
  );
}

const mic = () => screen.getByTestId('mic-button');
const SAMPLE_TEXT = SPOKEN;
const ANSWER_TEXT = 'Original: ' + SPOKEN + '\nAnswer: 10 AM';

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

/** Hold and release the mic, as a press-in followed by a press-out. */
async function pressAndRelease() {
  await fireEvent(mic(), 'pressIn');
  await fireEvent(mic(), 'pressOut');
}

beforeEach(() => {
  mockAuthRequest.mockReset();
  mockAddReminder.mockReset().mockResolvedValue(null);
  mockAuth.status = 'signed-in';
  mockAuth.user = { timezone: 'UTC' };
  mockReminders.accountMode = true;
  level = -1;
});

describe('live recognition', () => {
  it('shows the recognized words as they arrive, before the user releases', async () => {
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );
    await fireEvent(mic(), 'pressIn');
    expect(screen.getByText('Listening...')).toBeTruthy();

    await heard('Remind me to');
    expect(screen.getByText('Remind me to')).toBeTruthy();
    expect(mockAuthRequest).not.toHaveBeenCalled();
  });

  it('submits the final transcript exactly once, even if end is reported again', async () => {
    mockAuthRequest.mockResolvedValue(ready('Call the bank', '2099-06-02T10:00:00Z'));
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );
    await pressAndRelease();
    await finish(SAMPLE_TEXT);
    await act(async () => {
      emitSpeech('end');
    });

    await waitFor(() => expect(screen.getByLabelText('Date (YYYY-MM-DD)').props.value).toBe('2099-06-02'));
    expect(mockAuthRequest).toHaveBeenCalledTimes(1);
    expect(mockAuthRequest).toHaveBeenCalledWith('/api/v1/reminders/interpret', {
      method: 'POST',
      body: { text: SAMPLE_TEXT, timezone: 'UTC' },
    });
    expect(mockAddReminder).not.toHaveBeenCalled();
  });

  it('drives the waveform from volume events, and reads silence as zero', async () => {
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );
    await fireEvent(mic(), 'pressIn');
    await act(async () => {
      emitSpeech('volumechange', { value: 5 });
    });
    expect(level).toBeCloseTo(0.5);

    await act(async () => {
      emitSpeech('volumechange', { value: -2 });
    });
    expect(level).toBe(0);
  });

  it('turns on the recognizer with on-device recognition only, in English', async () => {
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );
    await fireEvent(mic(), 'pressIn');
    expect(ExpoSpeechRecognitionModule.start).toHaveBeenCalledTimes(1);
    const options = (ExpoSpeechRecognitionModule.start.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(options).toMatchObject({ lang: 'en-US', requiresOnDeviceRecognition: true, interimResults: true });
  });
});

describe('failures are visible, and typed entry stays available', () => {
  it('no speech: nothing is submitted, the message shows, and typing still works', async () => {
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );
    await pressAndRelease();
    await act(async () => {
      emitSpeech('end');
    });
    expect(screen.getByText('No speech was heard. Try again, or type your reminder.')).toBeTruthy();
    expect(mockAuthRequest).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Or type a reminder')).toBeTruthy();
  });

  it('partial words alone are not submitted when recognition ends without a final result', async () => {
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );
    await fireEvent(mic(), 'pressIn');
    await heard('Remind me to get');
    await fireEvent(mic(), 'pressOut');
    await act(async () => {
      emitSpeech('end');
    });
    expect(mockAuthRequest).not.toHaveBeenCalled();
    expect(screen.getByText('No speech was heard. Try again, or type your reminder.')).toBeTruthy();
  });

  it('a recognizer error is reported and nothing is submitted, even if words were heard', async () => {
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );
    await fireEvent(mic(), 'pressIn');
    await heard('Remind me');
    await act(async () => {
      emitSpeech('error', { error: 'audio-capture', message: 'capture failed' });
    });
    await pressAndRelease();
    await act(async () => {
      emitSpeech('end');
    });
    expect(mockAuthRequest).not.toHaveBeenCalled();
    expect(screen.getByText('Speech recognition stopped unexpectedly. Try again, or type your reminder.')).toBeTruthy();
  });

  it('on-device recognition unavailable: a clear message, and no network fallback', async () => {
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );
    await fireEvent(mic(), 'pressIn');
    await act(async () => {
      emitSpeech('error', { error: 'not-allowed', message: 'on-device unavailable' });
    });
    await pressAndRelease();
    await act(async () => {
      emitSpeech('end');
    });
    expect(
      screen.getByText('Offline speech recognition is not available on this phone. Type your reminder instead.'),
    ).toBeTruthy();
    expect(mockAuthRequest).not.toHaveBeenCalled();
  });

  it('microphone permission denied: nothing starts and the denial message shows', async () => {
    speechState.granted = false;
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );
    await fireEvent(mic(), 'pressIn');
    expect(ExpoSpeechRecognitionModule.start).not.toHaveBeenCalled();
    expect(screen.getByText('Microphone access is off. Turn it on in Settings to record.')).toBeTruthy();
  });

  it('a recognizer that cannot start shows the could-not-start message', async () => {
    speechState.failStart = true;
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );
    await fireEvent(mic(), 'pressIn');
    expect(screen.getByText('The microphone could not be started. Try again.')).toBeTruthy();
    expect(mockAuthRequest).not.toHaveBeenCalled();
  });
});

describe('session control', () => {
  it('a release before the start event still stops, and the final transcript is still handed on', async () => {
    mockAuthRequest.mockResolvedValue(ready('Call the bank', '2099-06-02T10:00:00Z'));
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );
    await pressAndRelease(); // no start event has been emitted
    expect(ExpoSpeechRecognitionModule.stop).toHaveBeenCalledTimes(1);
    await finish(SAMPLE_TEXT);
    await waitFor(() => expect(mockAuthRequest).toHaveBeenCalledTimes(1));
  });

  it('a second press while a session runs starts nothing new', async () => {
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );
    await fireEvent(mic(), 'pressIn');
    await fireEvent(mic(), 'pressIn');
    expect(ExpoSpeechRecognitionModule.start).toHaveBeenCalledTimes(1);
  });

  it('typing instead cancels the recognition, and a transcript that arrives later is ignored', async () => {
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );
    await fireEvent(mic(), 'pressIn');
    await heard('Remind me');
    await act(async () => {
      await fireEvent.press(screen.getByTestId('keyboard'));
    });
    expect(ExpoSpeechRecognitionModule.abort).toHaveBeenCalled();
    await finish(SAMPLE_TEXT);
    expect(mockAuthRequest).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Or type a reminder')).toBeTruthy();
  });

  it('leaving the screen aborts a running recognition and submits nothing from it', async () => {
    const view = await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );
    await fireEvent(mic(), 'pressIn');
    await view.unmount();
    expect(ExpoSpeechRecognitionModule.abort).toHaveBeenCalled();
    await finish(SAMPLE_TEXT);
    expect(mockAuthRequest).not.toHaveBeenCalled();
  });
});

describe('the handoff into the existing flows', () => {
  it('guest transcripts stay local: no authenticated call, and the preview is the typed-style local draft', async () => {
    mockReminders.accountMode = false;
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );
    await pressAndRelease();
    await finish(SAMPLE_TEXT);

    expect(mockAuthRequest).not.toHaveBeenCalled();
    expect(screen.getByText(SAMPLE_TEXT)).toBeTruthy();
    expect(screen.getByText('Typed reminder')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(mockAddReminder).toHaveBeenCalledWith(expect.objectContaining({ title: SAMPLE_TEXT }));
    expect(mockAuthRequest).not.toHaveBeenCalled();
  });

  it('a signed-in transcript that needs a time opens the clarification, and the answer goes back with the original', async () => {
    mockAuthRequest.mockResolvedValueOnce(clarify('Did you mean 10 AM?'));
    await render(
      <Screen>
        <RecordScreen />
      </Screen>,
    );
    await pressAndRelease();
    await finish(SAMPLE_TEXT);

    await waitFor(() => expect(screen.getByText('Did you mean 10 AM?')).toBeTruthy());
    expect(screen.queryByLabelText('Or type a reminder')).toBeNull();
    expect(mockAddReminder).not.toHaveBeenCalled();

    mockAuthRequest.mockResolvedValueOnce(ready('Call the bank', '2099-06-02T10:00:00Z'));
    await fireEvent.changeText(screen.getByLabelText('Your answer'), '10 AM');
    await fireEvent.press(screen.getByRole('button', { name: 'Send answer' }));

    await waitFor(() => expect(screen.getByText('Call the bank')).toBeTruthy());
    expect(mockAuthRequest.mock.calls[1][1]).toMatchObject({ body: { text: ANSWER_TEXT } });
    expect(mockAddReminder).not.toHaveBeenCalled();
  });
});
