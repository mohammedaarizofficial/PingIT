import { renderRouter, screen } from 'expo-router/testing-library';

import TabsLayout from '../src/app/(tabs)/_layout';
import HouseholdRoute from '../src/app/(tabs)/household';
import HomeRoute from '../src/app/(tabs)/index';
import ProfileRoute from '../src/app/(tabs)/profile';
import RemindersRoute from '../src/app/(tabs)/reminders';
import DevHealthRoute from '../src/app/dev/health';

const routes = {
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
    expect(screen.getByLabelText('Home, tab, 1 of 4').props.accessibilityState.selected).toBe(true);
    expect(screen.getByText('Your reminders overview is coming soon.')).toBeTruthy();
  });

  it('renders exactly four tabs, in order, with translated labels', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    // React Navigation labels each tab "<title>, tab, <n> of <total>".
    const tabs = screen.getAllByLabelText(/, tab, \d of \d$/);
    expect(tabs.map((tab) => tab.props.accessibilityLabel)).toEqual([
      'Home, tab, 1 of 4',
      'Reminders, tab, 2 of 4',
      'Household, tab, 3 of 4',
      'Profile, tab, 4 of 4',
    ]);
  });

  it.each([
    ['/reminders', 'Reminders are coming soon.'],
    ['/household', 'Household sharing is coming soon.'],
    ['/profile', 'Your profile is coming soon.'],
  ])('renders the placeholder at %s', async (url, text) => {
    await renderRouter(routes, { initialUrl: url });
    expect(screen.getByText(text)).toBeTruthy();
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
