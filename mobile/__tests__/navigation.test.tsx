import { Slot } from 'expo-router';
import { render, screen as rtlScreen } from '@testing-library/react-native';
import { renderRouter, screen } from 'expo-router/testing-library';

import { Providers } from './helpers/Providers';
import TabsLayout from '../src/app/(tabs)/_layout';
import HouseholdRoute from '../src/app/(tabs)/household';
import HomeRoute from '../src/app/(tabs)/index';
import ProfileRoute from '../src/app/(tabs)/profile';
import RemindersRoute from '../src/app/(tabs)/reminders';
import RecordRoute from '../src/app/(tabs)/record';
import DevHealthRoute from '../src/app/dev/health';
import type { ReactNode } from 'react';

import { colors } from '../src/theme';
import { RecordingProvider } from '../src/features/record/RecordingProvider';
import { DEMO_REMINDERS } from '../src/demo/reminderFixtures';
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

const routes = {
  _layout: () => (
    <RemindersProvider initialReminders={DEMO_REMINDERS}>
      <RecordingProvider>
        <Slot />
      </RecordingProvider>
    </RemindersProvider>
  ),
  '(tabs)/record': RecordRoute,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': HomeRoute,
  '(tabs)/reminders': RemindersRoute,
  '(tabs)/household': HouseholdRoute,
  '(tabs)/profile': ProfileRoute,
  'dev/health': DevHealthRoute,
};

describe('navigation (real expo-router test renderer)', () => {
  it('serves / as the Home tab (the (tabs) group is the root, no redirect route needed)', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(screen).toHavePathname('/');
    expect(screen.getByLabelText('Home').props.accessibilityState.selected).toBe(true);
    expect(screen.getByText('Pick up groceries')).toBeTruthy();
  });

  it('renders exactly three tabs (Home, Record, Profile), in order', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    // React Navigation labels each tab "<title>, tab, <n> of <total>"; Record is a custom button.
    const tabs = screen.getAllByLabelText(/^(Home|Record|Profile)(, tab, \d of \d)?$/);
    expect(tabs.map((tab) => tab.props.accessibilityLabel)).toEqual([
      'Home',
      'Record',
      'Profile',
    ]);
  });

  it('uses the recording red token for the Record button, and the accent for the selected tab', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    const record = screen.getByRole('button', { name: 'Record' });
    expect(record).toHaveStyle({ backgroundColor: '#E53935' });
    expect(colors.recording).toBe('#E53935');
    expect(colors.onRecording).toBe('#FFFFFF');
    expect(record.props.accessibilityState.selected).toBe(false);
    expect(screen.getByLabelText('Home').props.accessibilityState.selected).toBe(true);
  });

  it('shows no page title on Home and Profile, but keeps the Record header', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(screen.getAllByText('Home')).toHaveLength(1); // the tab label only, no header title
    await renderRouter(routes, { initialUrl: '/profile' });
    expect(screen.getAllByText('Profile')).toHaveLength(1);
    await renderRouter(routes, { initialUrl: '/record' });
    expect(screen.getAllByText('Record').length).toBeGreaterThan(0); // header title kept
  });

  it('keeps Reminders and Household out of the tab bar', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(screen.queryByLabelText(/^Reminders/)).toBeNull();
    expect(screen.queryByLabelText(/^Household/)).toBeNull();
  });

  it('marks the Record button as selected on /record', async () => {
    await renderRouter(routes, { initialUrl: '/record' });
    expect(screen.getByRole('button', { name: 'Record' }).props.accessibilityState.selected).toBe(true);
  });

  it('renders the placeholder at /profile', async () => {
    await renderRouter(routes, { initialUrl: '/profile' });
    expect(screen.getByText("You're using PingIT as a guest")).toBeTruthy();
  });

  // In SDK 58, `href: null` hides a tab AND redirects its URL to the first route.
  it.each(['/reminders', '/household'])('%s is not reachable as a tab route (redirects to /)', async (url) => {
    await renderRouter(routes, { initialUrl: url });
    expect(screen).toHavePathname('/');
    expect(screen.getByText('Pick up groceries')).toBeTruthy();
  });

  it('keeps the household placeholder renderable', async () => {
    await render(<HouseholdRoute />);
    expect(rtlScreen.getByText('Household sharing is coming soon.')).toBeTruthy();
  });

  it('the Reminders tab renders its empty state inside the providers it needs', async () => {
    await render(<RemindersRoute />, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <Providers initialReminders={[]}>{children}</Providers>
      ),
    });
    expect(rtlScreen.getByText('No reminders yet')).toBeTruthy();
  });

  it('wraps the dev-only link in a 44 px touch-target container', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(screen.getByTestId('dev-health-link-container').props.style).toMatchObject({ minHeight: 44 });
  });

  it('serves the diagnostic at /dev/health in development', async () => {
    await renderRouter(routes, { initialUrl: '/dev/health' });
    expect(screen).toHavePathname('/dev/health');
    expect(screen.getByRole('button', { name: 'Test backend connection' })).toBeTruthy();
  });

  it('redirects /dev/health to / when __DEV__ is false', async () => {
    const globals = globalThis as unknown as { __DEV__: boolean };
    const previous = globals.__DEV__;
    globals.__DEV__ = false;
    try {
      await renderRouter(routes, { initialUrl: '/dev/health' });
      expect(screen).toHavePathname('/');
      expect(screen.queryByRole('button', { name: 'Test backend connection' })).toBeNull();
    } finally {
      globals.__DEV__ = previous;
    }
  });
});
