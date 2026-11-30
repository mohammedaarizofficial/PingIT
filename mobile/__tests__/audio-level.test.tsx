import { act, fireEvent, render, screen } from '@testing-library/react-native';
import fs from 'fs';
import path from 'path';
import { Animated, StyleSheet } from 'react-native';

import {
  FLOOR_MARGIN_DB,
  SILENCE_THRESHOLD_DB,
  SPEECH_RANGE_DB,
  createLevelMeter,
  createNoiseFloor,
  createSmoother,
  dbToLevel,
} from '../src/features/record/audioLevel';
import RecordScreen from '../src/features/record/RecordScreen';
import {
  BAR_HEIGHT,
  BAR_WIDTH,
  ConnectedRecordingWave,
  REST_SCALE,
  RecordingWave,
  barTarget,
} from '../src/features/record/RecordingWave';
import { audioMock, control, recorder } from './helpers/audioMock';
import { Providers } from './helpers/Providers';

const mic = () => screen.getByTestId('mic-button');
const advance = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
const wave = () => screen.queryByTestId('recording-wave', { includeHiddenElements: true });
const bars = () => screen.queryAllByTestId('recording-wave-bar', { includeHiddenElements: true });
const scales = () => bars().map((bar) => StyleSheet.flatten(bar.props.style).transform[0].scaleY as number);

async function mount() {
  return render(
    <Providers initialReminders={[]}>
      <RecordScreen />
      <ConnectedRecordingWave bottom={98} />
    </Providers>,
  );
}

// The wave's bar animations last 90 ms; the Record screen's own pulse ring uses another duration.
const waveAnimations = (spy: jest.SpyInstance) =>
  spy.mock.calls.filter(([, config]: [unknown, { duration: number }]) => config.duration === 90);

describe('level mapping', () => {
  it('treats the silence threshold and below as exactly 0 when no floor is known', () => {
    expect(SILENCE_THRESHOLD_DB).toBe(-50);
    expect(dbToLevel(-160)).toBe(0);
    expect(dbToLevel(-50)).toBe(0);
    expect(dbToLevel(undefined)).toBe(0);
    expect(dbToLevel(null)).toBe(0);
    expect(dbToLevel(Number.NaN)).toBe(0);
    expect(dbToLevel(-49)).toBeGreaterThan(0);
  });

  it('maps speech into 0..1 above max(-50 dB, floor + margin)', () => {
    expect(FLOOR_MARGIN_DB).toBe(10);
    expect(SPEECH_RANGE_DB).toBe(20);
    // Quiet room: threshold -50. A square-root curve lifts quieter speech.
    expect(dbToLevel(-45)).toBeCloseTo(Math.sqrt(0.25)); // 5 dB above: 0.5
    expect(dbToLevel(-35)).toBeCloseTo(Math.sqrt(0.75));
    expect(dbToLevel(-30)).toBe(1);
    expect(dbToLevel(0)).toBe(1);
    // Noisy room (floor -40): threshold -30, so -35 is just noise and -15 is 0.87.
    expect(dbToLevel(-35, -40)).toBe(0);
    expect(dbToLevel(-30, -40)).toBe(0);
    expect(dbToLevel(-15, -40)).toBeCloseTo(Math.sqrt(0.75));
  });

  it('smooths with a fast attack and a quicker-than-before release, and settles at exactly 0', () => {
    const smooth = createSmoother();
    const up = smooth(1);
    expect(up).toBeGreaterThan(0.5);
    expect(up).toBeLessThan(1);
    const down = smooth(0);
    expect(down).toBeLessThan(up);
    expect(down).toBeGreaterThan(0); // does not drop to 0 at once
    let value = down;
    for (let i = 0; i < 30; i += 1) value = smooth(0);
    expect(value).toBe(0);
  });
});

describe('bar size', () => {
  it('has a 44 px strip with 4 px bars, 20 of them', async () => {
    expect(BAR_HEIGHT).toBe(44);
    expect(BAR_WIDTH).toBe(4);
    await render(<RecordingWave bottom={98} level={0.8} />);
    expect(bars()).toHaveLength(20);
    expect(StyleSheet.flatten(wave()!.props.style)).toMatchObject({ height: 44 });
    expect(StyleSheet.flatten(bars()[0].props.style)).toMatchObject({ width: 4, height: 44 });
  });

  it('normal speech reaches at least 60% of the strip height', async () => {
    // 15 dB above the threshold is ordinary speech close to a phone.
    const level = dbToLevel(SILENCE_THRESHOLD_DB + 15);
    expect(level).toBeGreaterThan(0.8);
    let n = 0;
    jest.spyOn(Math, 'random').mockImplementation(() => (n++ % 20) / 19);
    const timing = jest.spyOn(Animated, 'timing');
    await render(<RecordingWave bottom={98} level={level} />);
    const heights = timing.mock.calls.map(([, config]) => (config.toValue as number) * BAR_HEIGHT);
    expect(Math.max(...heights) / BAR_HEIGHT).toBeGreaterThanOrEqual(0.6);
    // Even the lowest bar is visible (at least 35% of the level).
    expect(Math.min(...heights) / BAR_HEIGHT).toBeGreaterThan(0.25);
    jest.restoreAllMocks();
  });

  it('keeps the silence gate: no bars at level 0', async () => {
    await render(<RecordingWave bottom={98} level={0} />);
    expect(bars()).toHaveLength(0);
  });
});

describe('noise floor', () => {
  it('takes the first real reading as the floor and ignores "no data" readings', () => {
    const floor = createNoiseFloor();
    expect(floor(-160)).toBe(Number.NEGATIVE_INFINITY);
    expect(floor(undefined)).toBe(Number.NEGATIVE_INFINITY);
    expect(floor(-45)).toBe(-45);
  });

  it('follows quieter readings down and adapts up to a louder room', () => {
    const floor = createNoiseFloor();
    floor(-45);
    let value = floor(-60);
    for (let i = 0; i < 20; i += 1) value = floor(-60);
    expect(value).toBeCloseTo(-60, 0);
    for (let i = 0; i < 60; i += 1) value = floor(-52); // within the margin: adapts quickly
    expect(value).toBeCloseTo(-52, 0);
  });

  it('is barely raised by a few seconds of speech', () => {
    const floor = createNoiseFloor();
    for (let i = 0; i < 10; i += 1) floor(-60);
    let value = -60;
    for (let i = 0; i < 40; i += 1) value = floor(-20); // about 3 s of speech at 80 ms
    expect(value).toBeLessThan(-45);
  });

  it('steady room noise reads as level 0 once the floor has adapted', () => {
    const meter = createLevelMeter();
    const levels = Array.from({ length: 60 }, () => meter(-35)); // noisy room, no speech
    expect(levels.every((level) => level === 0)).toBe(true);
  });

  it('speech above the floor gives a level above 0, louder is higher, and it ends at exactly 0', () => {
    const meter = createLevelMeter();
    for (let i = 0; i < 15; i += 1) meter(-45); // learn the background
    const quietSpeech = meter(-25);
    const meter2 = createLevelMeter();
    for (let i = 0; i < 15; i += 1) meter2(-45);
    const loudSpeech = meter2(-10);
    expect(quietSpeech).toBeGreaterThan(0);
    expect(loudSpeech).toBeGreaterThan(quietSpeech);
    let level = 1;
    for (let i = 0; i < 20; i += 1) level = meter(-45);
    expect(level).toBe(0);
  });
});

describe('RecordingWave (pure)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('renders no bar views at all and does not animate at level 0', async () => {
    const timing = jest.spyOn(Animated, 'timing');
    await render(<RecordingWave bottom={98} level={0} />);
    expect(REST_SCALE).toBe(0);
    expect(bars()).toHaveLength(0);
    expect(wave()!.children).toHaveLength(0);
    expect(timing).not.toHaveBeenCalled();
  });

  it('gives every bar a different random height between 0 and the level when there is sound', async () => {
    let n = 0;
    jest.spyOn(Math, 'random').mockImplementation(() => (n++ % 20) / 19); // 0, 1/19, ... 1
    const timing = jest.spyOn(Animated, 'timing');
    await render(<RecordingWave bottom={98} level={0.8} />);
    expect(bars()).toHaveLength(20);
    expect(timing).toHaveBeenCalledTimes(20);
    const targets = timing.mock.calls.map(([, config]) => config.toValue as number);
    for (const target of targets) {
      expect(target).toBeGreaterThan(0);
      expect(target).toBeLessThanOrEqual(0.8);
    }
    expect(Math.min(...targets)).toBeCloseTo(0.8 * 0.35); // factor 0.35 at the low end
    expect(Math.max(...targets)).toBeCloseTo(0.8); // factor 1 at the high end
    expect(new Set(targets).size).toBeGreaterThan(10); // bars are independent
    timing.mock.calls.forEach(([, config]) => {
      expect(config.useNativeDriver).toBe(true);
      expect(config.duration).toBe(90);
    });
  });

  it('draws new random heights on every level update', async () => {
    const view = await render(<RecordingWave bottom={98} level={0.5} />);
    const timing = jest.spyOn(Animated, 'timing');
    await view.rerender(<RecordingWave bottom={98} level={0.6} />);
    const first = timing.mock.calls.map(([, c]) => c.toValue as number);
    await view.rerender(<RecordingWave bottom={98} level={0.7} />);
    const second = timing.mock.calls.slice(20).map(([, c]) => c.toValue as number);
    expect(first).toHaveLength(20);
    expect(second).toHaveLength(20);
    expect(first.map((v) => v / 0.6)).not.toEqual(second.map((v) => v / 0.7));
  });

  it('targets scale with the level: louder is taller on average', async () => {
    let n = 0;
    jest.spyOn(Math, 'random').mockImplementation(() => (n++ % 20) / 19);
    const timing = jest.spyOn(Animated, 'timing');
    const view = await render(<RecordingWave bottom={98} level={0.3} />);
    const quiet = timing.mock.calls.map(([, c]) => c.toValue as number);
    await view.rerender(<RecordingWave bottom={98} level={0.9} />);
    const loud = timing.mock.calls.slice(20).map(([, c]) => c.toValue as number);
    const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
    expect(mean(loud)).toBeCloseTo(mean(quiet) * 3, 5);
    expect(mean(loud)).toBeGreaterThan(mean(quiet));
  });

  it('removes every bar at once, without animating, when the level drops back to 0', async () => {
    const view = await render(<RecordingWave bottom={98} level={0.8} />);
    expect(bars()).toHaveLength(20);
    const timing = jest.spyOn(Animated, 'timing');
    await view.rerender(<RecordingWave bottom={98} level={0} />);
    expect(timing).not.toHaveBeenCalled();
    expect(bars()).toHaveLength(0);
  });

  it('barTarget is 0 in silence and stays within 35% to 100% of the level', () => {
    expect(barTarget(0, 0.9)).toBe(0);
    expect(barTarget(1, 0)).toBeCloseTo(0.35);
    expect(barTarget(1, 1)).toBe(1);
    expect(barTarget(0.5, 0.5)).toBeCloseTo(0.5 * 0.675);
  });

  it('is not interactive and has no timer or loop of its own', async () => {
    await render(<RecordingWave bottom={98} level={0} />);
    expect(screen.getByTestId('recording-wave', { includeHiddenElements: true }).props.pointerEvents).toBe('none');
    const source = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'features', 'record', 'RecordingWave.tsx'),
      'utf8',
    );
    expect(source).not.toMatch(/Animated\.loop|setInterval|setTimeout/);
  });
});

describe('microphone flow on the Record screen', () => {
  let errorSpy: jest.SpyInstance;
  let logSpies: jest.SpyInstance[];
  beforeEach(() => {
    jest.useFakeTimers();
    errorSpy = jest.spyOn(console, 'error');
    logSpies = (['log', 'info', 'warn', 'debug'] as const).map((m) => jest.spyOn(console, m));
  });
  afterEach(() => {
    expect(errorSpy).not.toHaveBeenCalled();
    for (const spy of logSpies) {
      expect(spy).not.toHaveBeenCalled(); // no levels, audio data or paths are logged
      spy.mockRestore();
    }
    errorSpy.mockRestore();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('does not ask for the microphone at launch, only when recording first starts', async () => {
    await mount();
    expect(audioMock.getRecordingPermissionsAsync).not.toHaveBeenCalled();
    expect(audioMock.requestRecordingPermissionsAsync).not.toHaveBeenCalled();
    await fireEvent(mic(), 'pressIn');
    await advance(100);
    expect(audioMock.getRecordingPermissionsAsync).toHaveBeenCalled();
    await fireEvent(mic(), 'pressOut');
  });

  it('denied permission: nothing records, a message shows, and the typed path still works', async () => {
    control.granted = false;
    await mount();
    await fireEvent(mic(), 'pressIn');
    await advance(100);
    await fireEvent(mic(), 'pressOut');
    expect(screen.getByText('Microphone access is off. Turn it on in Settings to record.')).toBeTruthy();
    expect(screen.queryByTestId('recording-ring')).toBeNull();
    expect(wave()).toBeNull();
    expect(audioMock.requestRecordingPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(recorder.prepareToRecordAsync).not.toHaveBeenCalled();
    expect(recorder.record).not.toHaveBeenCalled();
    expect(audioMock.setAudioModeAsync).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByLabelText('Or type a reminder'), 'Call the dentist');
    await fireEvent.press(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByTestId('preview-card')).toBeTruthy();
  });

  it('granted permission: records with metering enabled and keeps the transcript simulated', async () => {
    await mount();
    await fireEvent(mic(), 'pressIn');
    await advance(100);
    expect(screen.getByTestId('recording-ring')).toBeTruthy();
    expect(recorder.prepareToRecordAsync).toHaveBeenCalledTimes(1);
    expect(recorder.record).toHaveBeenCalledTimes(1);
    expect(audioMock.useAudioRecorder).toHaveBeenCalledWith(
      expect.objectContaining({ isMeteringEnabled: true, directory: 'cache', fileName: 'level-meter' }),
    );
    await advance(400);
    expect(screen.getByText('Remind')).toBeTruthy(); // simulated words, not speech recognition
    await fireEvent(mic(), 'pressOut');
  });

  it('speech above the noise floor raises the bars', async () => {
    control.metering = -60; // quiet room first: the floor is learned
    const timing = jest.spyOn(Animated, 'timing');
    await mount();
    await fireEvent(mic(), 'pressIn');
    await advance(600);
    expect(wave()).toBeTruthy();
    expect(bars()).toHaveLength(0);
    control.metering = -20; // speech
    await advance(400);
    expect(bars()).toHaveLength(20);
    const moved = waveAnimations(timing).filter(([, config]) => (config.toValue as number) > 0);
    expect(moved.length).toBeGreaterThan(0);
    expect(moved.every(([, config]) => config.useNativeDriver === true)).toBe(true);
    expect(new Set(moved.slice(-20).map(([, config]) => config.toValue)).size).toBeGreaterThan(1);
    await fireEvent(mic(), 'pressOut');
  });

  it('silence draws no bars and runs no wave animation', async () => {
    control.metering = -160;
    const timing = jest.spyOn(Animated, 'timing');
    await mount();
    await fireEvent(mic(), 'pressIn');
    await advance(2100);
    expect(wave()).toBeTruthy();
    expect(bars()).toHaveLength(0);
    expect(waveAnimations(timing)).toHaveLength(0);
    await fireEvent(mic(), 'pressOut');
  });

  it('steady room noise above the old fixed threshold stays at level 0 once the floor adapts', async () => {
    control.metering = -35; // louder than -50 dB, but constant: just the room
    const timing = jest.spyOn(Animated, 'timing');
    await mount();
    await fireEvent(mic(), 'pressIn');
    await advance(3000);
    expect(bars()).toHaveLength(0);
    expect(waveAnimations(timing)).toHaveLength(0);
    await fireEvent(mic(), 'pressOut');
  });

  it('speech ending hides the bars straight away', async () => {
    control.metering = -60;
    await mount();
    await fireEvent(mic(), 'pressIn');
    await advance(600);
    control.metering = -20;
    await advance(400);
    expect(bars()).toHaveLength(20);
    control.metering = -60; // speech stops
    await advance(800);
    expect(bars()).toHaveLength(0);
    await fireEvent(mic(), 'pressOut');
  });

  it('stopping releases the recorder, clears the meter and removes the wave', async () => {
    control.metering = -20;
    await mount();
    await fireEvent(mic(), 'pressIn');
    await advance(500);
    expect(wave()).toBeTruthy();
    await fireEvent(mic(), 'pressOut');
    await advance(0);
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(audioMock.setAudioModeAsync).toHaveBeenLastCalledWith({ allowsRecording: false });
    expect(wave()).toBeNull();
    const reads = recorder.getStatus.mock.calls.length;
    await advance(1500); // the preview timer finishes; the meter must not poll any more
    expect(recorder.getStatus.mock.calls.length).toBe(reads);
  });

  it('unmounting while recording releases the recorder and clears every timer', async () => {
    control.metering = -20;
    const view = await mount();
    await fireEvent(mic(), 'pressIn');
    await advance(500);
    await view.unmount();
    await advance(0);
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    await advance(5000);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('a recorder that cannot start shows a message and does not pretend to record', async () => {
    control.failPrepare = true;
    await mount();
    await fireEvent(mic(), 'pressIn');
    await advance(200);
    expect(screen.getByText('The microphone could not be started. Try again.')).toBeTruthy();
    expect(screen.queryByTestId('recording-ring')).toBeNull();
    expect(recorder.record).not.toHaveBeenCalled();
  });
});

describe('privacy of the audio module', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'features', 'record', 'audioLevel.ts'), 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

  it('never logs, uploads or reads the recorded file', () => {
    expect(code).not.toMatch(/console\./);
    expect(code).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket/);
    expect(code).not.toMatch(/\.uri\b|\.url\b|getStatus\(\)\.(?!metering)/);
    expect(code).not.toMatch(/AsyncStorage|SecureStore|writeAsString/);
  });

  it('documents the privacy rules and the threshold', () => {
    expect(source).toContain('PRIVACY');
    expect(source).toContain('SIMULATED');
    expect(source).toMatch(/silence/i);
  });
});
