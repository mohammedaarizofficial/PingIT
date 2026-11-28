import { act, fireEvent, render, screen } from '@testing-library/react-native';

import RecordScreen from '../src/features/record/RecordScreen';
import { formatElapsed } from '../src/features/record/formatElapsed';
import { useReminders } from '../src/features/reminders/RemindersProvider';
import { Providers } from './helpers/Providers';

function Probe() {
  const { reminders } = useReminders();
  const { Text } = require('react-native');
  return <Text testID="count">{reminders.length}</Text>;
}

async function mount() {
  return render(
    <Providers initialReminders={[]}>
      <RecordScreen />
      <Probe />
    </Providers>,
  );
}

async function startAndStop(seconds = 3) {
  await fireEvent.press(screen.getByRole('button', { name: 'Start recording' }));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(seconds * 1000);
  });
  await fireEvent.press(screen.getByRole('button', { name: 'Stop' }));
}

describe('RecordScreen', () => {
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    jest.useFakeTimers();
    errorSpy = jest.spyOn(console, 'error');
  });
  afterEach(() => {
    expect(errorSpy).not.toHaveBeenCalled(); // no act or unmounted-update warnings
    errorSpy.mockRestore();
    jest.useRealTimers();
  });

  it('shows the demo notice and the idle controls', async () => {
    await mount();
    expect(screen.getByText('Demo mode')).toBeTruthy();
    expect(
      screen.getByText('Voice capture is simulated. Nothing is recorded or sent. Typed reminders use a demo parser, not AI.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start recording' })).toBeTruthy();
    expect(screen.getByLabelText('Or type a reminder')).toBeTruthy();
  });

  it('runs the voice flow idle -> recording -> processing -> preview -> saved', async () => {
    await mount();
    await fireEvent.press(screen.getByRole('button', { name: 'Start recording' }));
    expect(screen.getByText('Recording (simulated)')).toBeTruthy();
    expect(screen.getByTestId('recording-dot')).toBeTruthy();
    expect(screen.getByText('00:00')).toBeTruthy();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(65_000);
    });
    expect(screen.getByText('01:05')).toBeTruthy();
    expect(screen.getByLabelText('Elapsed time 01:05')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Stop' }));
    expect(screen.getByText('Interpreting…')).toBeTruthy();
    expect(screen.getByTestId('loading-indicator')).toBeTruthy();
    expect(screen.getByText('Simulated transcript')).toBeTruthy();
    expect(screen.getByText('“Remind me to get milk when I visit the grocery store.”')).toBeTruthy();
    expect(screen.queryByTestId('preview-card')).toBeNull();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(1199);
    });
    expect(screen.queryByTestId('preview-card')).toBeNull();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByTestId('preview-card')).toBeTruthy();
    expect(screen.getByText('Get milk')).toBeTruthy();
    expect(screen.getByText('When I visit a grocery store')).toBeTruthy();
    expect(screen.getByText('Location trigger: not active in this demo.')).toBeTruthy();
    expect(screen.getByText('Simulated transcript')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Reminder saved (demo)')).toBeTruthy();
    expect(screen.getByTestId('count').props.children).toBe(1);
    expect(screen.getByRole('button', { name: 'Record another' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'View on Home' })).toBeTruthy();
  });

  it('has three distinct, accessible states: idle, recording, processing', async () => {
    await mount();
    // Idle: red mic button with a white mic icon, no ring.
    const mic = screen.getByRole('button', { name: 'Start recording' });
    expect(mic).toHaveStyle({ backgroundColor: '#E53935' });
    expect(mic.props.accessibilityState).toMatchObject({ busy: false, selected: false });
    expect(screen.getByTestId('icon-record', { includeHiddenElements: true })).toHaveStyle({ color: '#FFFFFF' });
    expect(screen.queryByTestId('recording-ring')).toBeNull();

    // Recording: static ring, status, elapsed time, Stop with a stop icon; no mic button.
    await fireEvent.press(mic);
    expect(screen.queryByRole('button', { name: 'Start recording' })).toBeNull();
    const ring = screen.getByTestId('recording-ring');
    expect(ring).toHaveStyle({ borderColor: '#E53935' });
    expect(ring.props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByText('Recording (simulated)')).toBeTruthy();
    expect(screen.getByLabelText('Elapsed time 00:00')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    expect(screen.getByTestId('icon-stop', { includeHiddenElements: true })).toBeTruthy();

    // Processing: the mic is replaced by the loading indicator; nothing pressable.
    await fireEvent.press(screen.getByRole('button', { name: 'Stop' }));
    expect(screen.queryByRole('button', { name: 'Start recording' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    expect(screen.queryByTestId('icon-record', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId('loading-indicator')).toBeTruthy();
    expect(screen.getByLabelText('Interpreting…').props.accessibilityState).toMatchObject({ busy: true });
    expect(screen.getByText('Interpreting…')).toBeTruthy();
  });

  it('stops the elapsed counter after stopping', async () => {
    await mount();
    await startAndStop(2);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5000);
    });
    expect(screen.queryByText('00:07')).toBeNull();
  });

  it('discard returns to idle without saving', async () => {
    await mount();
    await startAndStop();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1200);
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByRole('button', { name: 'Start recording' })).toBeTruthy();
    expect(screen.queryByTestId('preview-card')).toBeNull();
    expect(screen.getByTestId('count').props.children).toBe(0);
  });

  it('record another returns to idle', async () => {
    await mount();
    await startAndStop();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1200);
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Record another' }));
    expect(screen.getByRole('button', { name: 'Start recording' })).toBeTruthy();
  });

  it('rejects empty and whitespace-only text with an error, and clears it on typing', async () => {
    await mount();
    await fireEvent.press(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByText('Enter a reminder first.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Or type a reminder'), '    ');
    await fireEvent.press(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByText('Enter a reminder first.')).toBeTruthy();
    expect(screen.queryByTestId('preview-card')).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Or type a reminder'), 'a');
    expect(screen.queryByText('Enter a reminder first.')).toBeNull();
  });

  it('limits typed text to 200 characters', async () => {
    await mount();
    expect(screen.getByLabelText('Or type a reminder').props.maxLength).toBe(200);
  });

  it('runs the text flow and saves the typed reminder', async () => {
    await mount();
    await fireEvent.changeText(screen.getByLabelText('Or type a reminder'), '  Call the dentist  ');
    await fireEvent.press(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByTestId('preview-card')).toBeTruthy();
    expect(screen.getByText('Call the dentist')).toBeTruthy();
    expect(screen.getByText('Typed reminder (demo parser)')).toBeTruthy();
    expect(screen.queryByText('Simulated transcript')).toBeNull();
    expect(screen.queryByText('Location trigger: not active in this demo.')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Reminder saved (demo)')).toBeTruthy();
    expect(screen.getByTestId('count').props.children).toBe(1);
  });

  it('is safe to unmount during recording and during processing', async () => {
    const first = await mount();
    await fireEvent.press(screen.getByRole('button', { name: 'Start recording' }));
    await first.unmount();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5000);
    });
    expect(jest.getTimerCount()).toBe(0);

    const second = await mount();
    await startAndStop(1);
    expect(screen.getByText('Interpreting…')).toBeTruthy();
    await second.unmount();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5000);
    });
    expect(jest.getTimerCount()).toBe(0);
  });

  it('makes no network request', async () => {
    const original = globalThis.fetch;
    const fetchMock = jest.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      await mount();
      await startAndStop();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1200);
      });
      await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('formatElapsed', () => {
  it.each([
    [0, '00:00'],
    [9, '00:09'],
    [65, '01:05'],
    [3599, '59:59'],
    [-3, '00:00'],
  ])('%i -> %s', (seconds, text) => {
    expect(formatElapsed(seconds)).toBe(text);
  });
});
