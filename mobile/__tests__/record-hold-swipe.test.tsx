import { act, fireEvent } from '@testing-library/react-native';
import { Slot } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';

import TabsLayout, { DRAG_THRESHOLD_PX, dragActionFor } from '../src/app/(tabs)/_layout';
import HouseholdRoute from '../src/app/(tabs)/household';
import HomeRoute from '../src/app/(tabs)/index';
import ProfileRoute from '../src/app/(tabs)/profile';
import RecordRoute from '../src/app/(tabs)/record';
import RemindersRoute from '../src/app/(tabs)/reminders';
import { RecordingProvider } from '../src/features/record/RecordingProvider';
import { RemindersProvider } from '../src/features/reminders/RemindersProvider';

jest.mock('../src/auth/AuthProvider', () => ({
  useAuth: () => ({
    status: 'signed-out',
    user: null,
    sessionExpired: false,
    storageReadFailed: false,
    retry: jest.fn(),
    signOut: jest.fn(),
    signIn: jest.fn(),
    authRequest: jest.fn(),
  }),
}));

import { finish, SPOKEN } from './helpers/recognition';

const routes = {
  _layout: () => (
    <RemindersProvider>
      <RecordingProvider>
        <Slot />
      </RecordingProvider>
    </RemindersProvider>
  ),
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': HomeRoute,
  '(tabs)/record': RecordRoute,
  '(tabs)/profile': ProfileRoute,
  '(tabs)/reminders': RemindersRoute,
  '(tabs)/household': HouseholdRoute,
};

const bar = () => screen.getByRole('button', { name: 'Record' });
const icon = (name: string) => screen.queryAllByTestId(`icon-${name}`, { includeHiddenElements: true });
const advance = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
const touch = (type: 'touchStart' | 'touchMove', pageX: number) =>
  fireEvent(bar(), type, { nativeEvent: { pageX, pageY: 0 } });

/** Press the bar mic and hold it past the long-press delay. */
async function holdBar(from = 0) {
  await touch('touchStart', from);
  await fireEvent(bar(), 'pressIn');
  await advance(250);
  await fireEvent(bar(), 'longPress');
}

describe('hold-to-record on the bar mic', () => {
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    jest.useFakeTimers();
    errorSpy = jest.spyOn(console, 'error');
  });
  afterEach(() => {
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
    jest.useRealTimers();
  });

  it('threshold: past 80 px right is finish, past 80 px left is keyboard, otherwise nothing', () => {
    expect(DRAG_THRESHOLD_PX).toBe(80);
    expect(dragActionFor(81)).toBe('finish');
    expect(dragActionFor(80)).toBeNull();
    expect(dragActionFor(0)).toBeNull();
    expect(dragActionFor(-80)).toBeNull();
    expect(dragActionFor(-81)).toBe('keyboard');
  });

  it('swaps the tab icons ONLY while the bar mic is held, and restores them on release', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(icon('home').length).toBeGreaterThan(0);
    expect(icon('profile').length).toBeGreaterThan(0);
    expect(icon('keyboard')).toHaveLength(0);
    expect(icon('check')).toHaveLength(0);

    await holdBar();
    expect(icon('keyboard').length).toBeGreaterThan(0); // Home becomes the keyboard (type instead)
    expect(icon('check').length).toBeGreaterThan(0); // Profile becomes the tick (finish)
    expect(icon('home')).toHaveLength(0);
    expect(icon('profile')).toHaveLength(0);

    await fireEvent(bar(), 'pressOut');
    expect(icon('keyboard')).toHaveLength(0);
    expect(icon('check')).toHaveLength(0);
    expect(icon('home').length).toBeGreaterThan(0);
    expect(icon('profile').length).toBeGreaterThan(0);
  });

  it('a short tap neither starts recording nor changes the icons', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await touch('touchStart', 0);
    await fireEvent(bar(), 'pressIn');
    await touch('touchMove', 200); // a swipe without a hold means nothing
    await advance(100);
    expect(icon('keyboard')).toHaveLength(0);
    await fireEvent(bar(), 'pressOut');
    await fireEvent.press(bar());
    expect(screen).toHavePathname('/record');
    await advance(1500);
    expect(screen.queryByTestId('recording-ring')).toBeNull();
    expect(screen.queryByText('Interpreting…')).toBeNull();
    expect(icon('keyboard')).toHaveLength(0);
  });

  it('dragging right past the threshold, then releasing, finishes: processing, then preview', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await holdBar();
    expect(screen).toHavePathname('/record');
    expect(screen.getByTestId('recording-ring')).toBeTruthy();
    await advance(600);
    await touch('touchMove', 120);
    await fireEvent(bar(), 'pressOut');
    expect(screen.queryByTestId('recording-ring')).toBeNull();
    expect(screen.getByText('Interpreting…')).toBeTruthy();
    await finish(SPOKEN);
    expect(screen.getByTestId('preview-card')).toBeTruthy();
    expect(screen.getByText(SPOKEN)).toBeTruthy();
    expect(icon('check')).toHaveLength(0);
  });

  it('dragging left past the threshold, then releasing, discards the recording and focuses typing', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await holdBar();
    expect(screen.getByTestId('recording-ring')).toBeTruthy();
    await advance(600);
    await touch('touchMove', -120);
    await fireEvent(bar(), 'pressOut');
    await advance(0);
    // No processing and no preview: straight back to the typed-reminder mode.
    expect(screen.queryByText('Interpreting…')).toBeNull();
    expect(screen.queryByTestId('loading-indicator')).toBeNull();
    await advance(3000);
    expect(screen.queryByTestId('preview-card')).toBeNull();
    expect(screen.queryByTestId('recording-ring')).toBeNull();
    expect(screen.getByTestId('mic-button')).toBeTruthy();
    expect(screen.getByLabelText('Or type a reminder').props.autoFocus).toBe(true);
    expect(icon('keyboard')).toHaveLength(0);
    expect(icon('home').length).toBeGreaterThan(0);
  });

  it('releasing without a swipe past the threshold is the normal stop', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await holdBar();
    await advance(600);
    await touch('touchMove', 50);
    await touch('touchMove', -50);
    await fireEvent(bar(), 'pressOut');
    expect(screen.getByText('Interpreting…')).toBeTruthy();
    await finish(SPOKEN);
    expect(screen.getByTestId('preview-card')).toBeTruthy();
  });

  it('the drag direction can change while held: the last position decides', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await holdBar();
    await touch('touchMove', -120);
    await touch('touchMove', 120);
    await fireEvent(bar(), 'pressOut');
    expect(screen.getByText('Interpreting…')).toBeTruthy();
  });
});

describe('accessibility actions on the bar mic', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const act2 = (actionName: 'finish' | 'keyboard') =>
    fireEvent(bar(), 'accessibilityAction', { nativeEvent: { actionName } });

  it('exposes "Finish recording" and "Type instead" and keeps the label and hint', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(bar().props.accessibilityLabel).toBe('Record');
    expect(bar().props.accessibilityHint).toBe('Opens the Record screen. Hold to start recording.');
    expect(bar().props.accessibilityActions).toEqual([
      { name: 'finish', label: 'Finish recording' },
      { name: 'keyboard', label: 'Type instead' },
    ]);
  });

  it('"Finish recording" does what the right swipe does', async () => {
    await renderRouter(routes, { initialUrl: '/record' });
    await fireEvent.press(screen.getByTestId('mic-button')); // double-tap start
    expect(screen.getByTestId('recording-ring')).toBeTruthy();
    await advance(500);
    await act2('finish');
    expect(screen.getByText('Interpreting…')).toBeTruthy();
    await finish(SPOKEN);
    expect(screen.getByTestId('preview-card')).toBeTruthy();
  });

  it('"Type instead" does what the left swipe does, from the Record screen', async () => {
    await renderRouter(routes, { initialUrl: '/record' });
    await fireEvent.press(screen.getByTestId('mic-button'));
    await advance(500);
    await act2('keyboard');
    expect(screen.queryByText('Interpreting…')).toBeNull();
    expect(screen.getByTestId('mic-button')).toBeTruthy();
    expect(screen.queryByTestId('recording-ring')).toBeNull();
    expect(screen.getByLabelText('Or type a reminder').props.autoFocus).toBe(true);
  });

  it('"Type instead" from another tab opens the Record screen with the field focused', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await act2('keyboard');
    await advance(0);
    expect(screen).toHavePathname('/record');
    expect(screen.getByLabelText('Or type a reminder').props.autoFocus).toBe(true);
  });
});
