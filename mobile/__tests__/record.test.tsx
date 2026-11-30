import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import RecordScreen from '../src/features/record/RecordScreen';
import { formatElapsed } from '../src/features/record/formatElapsed';
import { ConnectedRecordingWave, RecordingWave } from '../src/features/record/RecordingWave';
import { useReminders } from '../src/features/reminders/RemindersProvider';
import { colors } from '../src/theme';
import { Providers } from './helpers/Providers';

const SAMPLE = 'Remind me to get milk when I visit the grocery store.';

function Probe() {
  const { reminders } = useReminders();
  return <Text testID="count">{reminders.length}</Text>;
}

async function mount() {
  return render(
    <Providers initialReminders={[]}>
      <RecordScreen />
      <ConnectedRecordingWave bottom={98} />
      <Probe />
    </Providers>,
  );
}

const mic = () => screen.getByTestId('mic-button');
const advance = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

/** Press and hold the mic for `ms`, then release. */
async function hold(ms: number) {
  await fireEvent(mic(), 'pressIn');
  await advance(ms);
  await fireEvent(mic(), 'pressOut');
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

  it('has no demo card and no demo wording, but keeps the typed field and the mic', async () => {
    await mount();
    expect(screen.queryByTestId('demo-notice')).toBeNull();
    expect(screen.queryByText(/demo/i)).toBeNull();
    expect(screen.queryByText(/simulated/i)).toBeNull();
    expect(screen.queryByText('Demo mode')).toBeNull();
    expect(screen.getByLabelText('Or type a reminder')).toBeTruthy();
    expect(mic()).toBeTruthy();
  });

  it('has a red mic button with a white icon and a clear accessibility hint', async () => {
    await mount();
    expect(mic()).toHaveStyle({ backgroundColor: '#E53935' });
    expect(colors.recording).toBe('#E53935');
    expect(screen.getByTestId('icon-record', { includeHiddenElements: true })).toHaveStyle({ color: '#FFFFFF' });
    expect(mic().props.accessibilityLabel).toBe('Start recording');
    expect(mic().props.accessibilityHint).toBe('Hold to speak, or double-tap to start and stop');
    expect(mic().props.accessibilityState).toMatchObject({ busy: false, selected: false });
    expect(screen.queryByTestId('recording-ring')).toBeNull();
  });

  it('press-in starts recording immediately, with the pulsing ring and a live area', async () => {
    await mount();
    await fireEvent(mic(), 'pressIn');
    expect(screen.getByTestId('recording-ring')).toBeTruthy();
    expect(screen.getByTestId('recording-dot')).toBeTruthy();
    expect(screen.getByText('Recording')).toBeTruthy();
    expect(screen.getByTestId('live-transcript')).toBeTruthy();
    expect(mic().props.accessibilityLabel).toBe('Stop recording');
    expect(mic().props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByLabelText('Elapsed time 00:00')).toBeTruthy();
    await fireEvent(mic(), 'pressOut');
  });

  it('press-out stops, then processing, then preview, then saved', async () => {
    await mount();
    await hold(3000);
    expect(screen.queryByTestId('recording-ring')).toBeNull();
    expect(screen.queryByTestId('mic-button')).toBeNull(); // replaced while processing
    expect(screen.getByTestId('loading-indicator')).toBeTruthy();
    expect(screen.getByText('Interpreting…')).toBeTruthy();
    expect(screen.getByLabelText('Interpreting…').props.accessibilityState).toMatchObject({ busy: true });
    expect(screen.queryByTestId('preview-card')).toBeNull();

    await advance(1199);
    expect(screen.queryByTestId('preview-card')).toBeNull();
    await advance(1);
    expect(screen.getByTestId('preview-card')).toBeTruthy();
    expect(screen.getByText('Get milk')).toBeTruthy();
    expect(screen.getByText('When I visit a grocery store')).toBeTruthy();
    expect(screen.getByText('Location trigger: not active yet.')).toBeTruthy();
    expect(screen.getByText(`“${SAMPLE}”`)).toBeTruthy(); // the final transcript

    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Reminder saved')).toBeTruthy();
    expect(screen.getByTestId('count').props.children).toBe(1);
    expect(screen.getByRole('button', { name: 'View on Home' })).toBeTruthy();
  });

  it('sliding off the button (a press-out without a press) stops the recording', async () => {
    await mount();
    await fireEvent(mic(), 'pressIn');
    await advance(500);
    await fireEvent(mic(), 'pressOut'); // Pressable reports this when the finger leaves the button
    expect(screen.getByText('Interpreting…')).toBeTruthy();
  });

  it('a double-tap (activation without a hold) toggles start and stop', async () => {
    await mount();
    await fireEvent.press(mic());
    expect(screen.getByTestId('recording-ring')).toBeTruthy();
    expect(screen.getByText('Recording')).toBeTruthy();
    await advance(1000);
    await fireEvent.press(mic());
    expect(screen.queryByTestId('recording-ring')).toBeNull();
    expect(screen.getByText('Interpreting…')).toBeTruthy();
  });

  it('shows "Listening..." first, reveals the sample word by word, and finishes the text on stop', async () => {
    await mount();
    await fireEvent(mic(), 'pressIn');
    expect(screen.getByText('Listening...')).toBeTruthy();
    await advance(350);
    expect(screen.getByText('Remind')).toBeTruthy();
    expect(screen.queryByText('Listening...')).toBeNull();
    await advance(350);
    expect(screen.getByText('Remind me')).toBeTruthy();
    await advance(350);
    expect(screen.getByText('Remind me to')).toBeTruthy();
    await advance(10_000);
    expect(screen.getByText(SAMPLE)).toBeTruthy(); // fully revealed, and it stays
    await fireEvent(mic(), 'pressOut');
    expect(screen.getByText(`“${SAMPLE}”`)).toBeTruthy();
  });

  it('stopping early still ends with the finished text', async () => {
    await mount();
    await hold(400); // only one word revealed
    expect(screen.getByText(`“${SAMPLE}”`)).toBeTruthy();
  });

  it('discard returns to idle without saving', async () => {
    await mount();
    await hold(1000);
    await advance(1200);
    await fireEvent.press(screen.getByRole('button', { name: 'Discard' }));
    expect(mic()).toBeTruthy();
    expect(screen.queryByTestId('preview-card')).toBeNull();
    expect(screen.getByTestId('count').props.children).toBe(0);
  });

  it('record another returns to idle', async () => {
    await mount();
    await hold(1000);
    await advance(1200);
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Record another' }));
    expect(mic()).toBeTruthy();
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

  it('runs the text flow and saves the typed reminder, with no demo wording', async () => {
    await mount();
    await fireEvent.changeText(screen.getByLabelText('Or type a reminder'), '  Call the dentist  ');
    await fireEvent.press(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByTestId('preview-card')).toBeTruthy();
    expect(screen.getByText('Call the dentist')).toBeTruthy();
    expect(screen.getByText('Typed reminder')).toBeTruthy();
    expect(screen.queryByText('Transcript')).toBeNull();
    expect(screen.queryByText(/demo/i)).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Reminder saved')).toBeTruthy();
    expect(screen.queryByText(/demo/i)).toBeNull();
    expect(screen.getByTestId('count').props.children).toBe(1);
  });

  it('clears every timer and animation when unmounted while recording or processing', async () => {
    const first = await mount();
    await fireEvent(mic(), 'pressIn');
    await advance(1000);
    expect(screen.getByTestId('recording-wave', { includeHiddenElements: true })).toBeTruthy();
    await first.unmount();
    await advance(5000);
    expect(jest.getTimerCount()).toBe(0);

    const second = await mount();
    await hold(1000);
    expect(screen.getByText('Interpreting…')).toBeTruthy();
    await second.unmount();
    await advance(5000);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('makes no network request', async () => {
    const original = globalThis.fetch;
    const fetchMock = jest.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      await mount();
      await hold(1000);
      await advance(1200);
      await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('RecordingWave', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('renders only while recording, and is not interactive', async () => {
    await mount();
    expect(screen.queryByTestId('recording-wave', { includeHiddenElements: true })).toBeNull();

    await fireEvent(mic(), 'pressIn');
    const wave = screen.getByTestId('recording-wave', { includeHiddenElements: true });
    expect(wave.props.pointerEvents).toBe('none');
    expect(wave.props.accessibilityElementsHidden).toBe(true);
    expect(wave.children).toHaveLength(0); // silence: the strip is mounted but draws no bars
    expect(wave).toHaveStyle({ position: 'absolute', bottom: 98 });

    await fireEvent(mic(), 'pressOut');
    expect(screen.queryByTestId('recording-wave', { includeHiddenElements: true })).toBeNull();
  });

  it('draws red bars, anchored at the bottom, while there is sound', async () => {
    await render(<RecordingWave bottom={98} level={0.7} />);
    const bar = screen.getAllByTestId('recording-wave-bar', { includeHiddenElements: true })[0];
    expect(bar.props.style).toMatchObject({ backgroundColor: '#E53935', width: 4, transformOrigin: ['50%', '100%', 0] });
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
