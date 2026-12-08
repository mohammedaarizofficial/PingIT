import { act, fireEvent, render, screen as rtlScreen } from '@testing-library/react-native';
import { Slot } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import TabsLayout from '../src/app/(tabs)/_layout';
import HouseholdRoute from '../src/app/(tabs)/household';
import HomeRoute from '../src/app/(tabs)/index';
import ProfileRoute from '../src/app/(tabs)/profile';
import RecordRoute from '../src/app/(tabs)/record';
import RemindersRoute from '../src/app/(tabs)/reminders';
import RecordScreen from '../src/features/record/RecordScreen';
import { RecordingProvider, useRecording, type RecordingAction } from '../src/features/record/RecordingProvider';
import { RemindersProvider } from '../src/features/reminders/RemindersProvider';
import { Providers } from './helpers/Providers';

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
const advance = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

describe('bar Record button', () => {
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

  it.each(['/', '/record'])('is a plain red circle with no border at %s', async (url) => {
    await renderRouter(routes, { initialUrl: url });
    const style = StyleSheet.flatten(bar().props.style);
    expect(style.backgroundColor).toBe('#E53935');
    expect(style.borderWidth).toBeUndefined();
    expect(style.borderColor).toBeUndefined();
    expect(Object.values(style)).not.toContain('#FFFFFF');
    expect(style).toMatchObject({ width: 56, height: 56 });
    expect(bar().props.accessibilityHint).toBe('Opens the Record screen. Hold to start recording.');
  });

  it('a short tap only opens the Record screen', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(bar());
    expect(screen).toHavePathname('/record');
    expect(screen.queryByTestId('recording-ring')).toBeNull();
    expect(screen.getByTestId('mic-button').props.accessibilityLabel).toBe('Start recording');
    await advance(1000);
    expect(screen.queryByTestId('recording-ring')).toBeNull();
  });

  it.each(['/', '/profile'])('a long press from %s opens Record and starts recording; release reaches preview', async (url) => {
    await renderRouter(routes, { initialUrl: url });
    await fireEvent(bar(), 'pressIn');
    await advance(250);
    await fireEvent(bar(), 'longPress');
    expect(screen).toHavePathname('/record');
    expect(screen.getByTestId('recording-ring')).toBeTruthy();
    expect(screen.getByText('Recording')).toBeTruthy();
    expect(screen.getByTestId('recording-wave', { includeHiddenElements: true })).toBeTruthy();

    await advance(1500);
    await fireEvent(bar(), 'pressOut');
    expect(screen.queryByTestId('recording-ring')).toBeNull();
    expect(screen.getByText('Interpreting…')).toBeTruthy();
    await finish(SPOKEN);
    expect(screen.getByTestId('preview-card')).toBeTruthy();
    expect(screen.getByText(SPOKEN)).toBeTruthy();
  });

  it('releasing before the long-press delay does not start or stop anything', async () => {
    await renderRouter(routes, { initialUrl: '/record' });
    await fireEvent(bar(), 'pressIn');
    await advance(100);
    await fireEvent(bar(), 'pressOut');
    await advance(1000);
    expect(screen.queryByTestId('recording-ring')).toBeNull();
    expect(screen.getByTestId('mic-button').props.accessibilityLabel).toBe('Start recording');
  });
});

describe('recording requests', () => {
  let trigger: (action: RecordingAction) => void;
  function Trigger() {
    const { requestRecording } = useRecording();
    trigger = requestRecording;
    return null;
  }
  const mount = () =>
    render(
      <Providers initialReminders={[]}>
        <Trigger />
        <RecordScreen />
      </Providers>,
    );
  const send = (action: RecordingAction) =>
    act(async () => {
      trigger(action);
    });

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

  it('a stop without a start does nothing', async () => {
    await mount();
    await send('stop');
    expect(rtlScreen.queryByTestId('recording-ring')).toBeNull();
    expect(rtlScreen.queryByText('Interpreting…')).toBeNull();
    expect(rtlScreen.getByTestId('mic-button').props.accessibilityLabel).toBe('Start recording');
  });

  it('a second start while recording does nothing (the recording is not restarted)', async () => {
    await mount();
    await send('start');
    expect(rtlScreen.getByTestId('recording-ring')).toBeTruthy();
    await advance(2000);
    expect(rtlScreen.getByLabelText('Elapsed time 00:02')).toBeTruthy();
    await send('start');
    expect(rtlScreen.getByLabelText('Elapsed time 00:02')).toBeTruthy(); // elapsed not reset
    expect(rtlScreen.getAllByTestId('recording-ring')).toHaveLength(1);
  });

  it('stop ends the recording once, and a repeated stop does nothing', async () => {
    await mount();
    await send('start');
    await send('stop');
    expect(rtlScreen.getByText('Interpreting…')).toBeTruthy();
    await send('stop');
    await finish(SPOKEN);
    expect(rtlScreen.getByTestId('preview-card')).toBeTruthy();
    await send('stop');
    expect(rtlScreen.getByTestId('preview-card')).toBeTruthy();
  });

  it('a start from the saved state resets and records again', async () => {
    await mount();
    await send('start');
    await send('stop');
    await finish(SPOKEN);
    await fireEvent.press(rtlScreen.getByRole('button', { name: 'Save' }));
    expect(rtlScreen.getByText('Reminder saved')).toBeTruthy();
    await send('start');
    expect(rtlScreen.getByTestId('recording-ring')).toBeTruthy();
  });

  it('consumes a pending start when the Record screen mounts later, and ignores a stale one', async () => {
    function Late({ delayMs }: { delayMs: number }) {
      const [show, setShow] = useState(false);
      const { requestRecording } = useRecording();
      return (
        <>
          {show && <RecordScreen />}
          <Text
            testID="go"
            onPress={() => {
              requestRecording('start'); // the screen is not mounted yet
              setTimeout(() => setShow(true), delayMs);
            }}
          >
            go
          </Text>
        </>
      );
    }

    // Fresh request: consumed on mount.
    const first = await render(<Providers initialReminders={[]}><Late delayMs={100} /></Providers>);
    await fireEvent.press(rtlScreen.getByTestId('go'));
    await advance(150);
    expect(rtlScreen.getByTestId('recording-ring')).toBeTruthy();
    await first.unmount();

    // Stale request (older than the time limit): ignored.
    await render(<Providers initialReminders={[]}><Late delayMs={3000} /></Providers>);
    await fireEvent.press(rtlScreen.getByTestId('go'));
    await advance(3100);
    expect(rtlScreen.queryByTestId('recording-ring')).toBeNull();
    expect(rtlScreen.getByTestId('mic-button').props.accessibilityLabel).toBe('Start recording');
  });
});
