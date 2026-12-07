import { fireEvent, render, screen } from '@testing-library/react-native';

import HomeScreen from '../src/features/home/HomeScreen';
import { DEMO_REMINDERS } from '../src/demo/reminderFixtures';
import { DEMO_BUILD, RELEASE_BUILD, setBuild } from './helpers/buildConfig';
import { Providers } from './helpers/Providers';

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  Link: ({ children }: { children: unknown }) => children,
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    replace: (...args: unknown[]) => mockReplace(...args),
    navigate: jest.fn(),
  },
}));

// Each test sets the auth state. `null` means the screen is rendered outside an AuthProvider.
let mockAuth: { status: string } | null = { status: 'signed-out' };
jest.mock('../src/auth/AuthProvider', () => ({
  ...jest.requireActual('../src/auth/AuthProvider'),
  useAuth: () => {
    if (mockAuth === null) throw new Error('useAuth must be used inside AuthProvider.');
    return mockAuth;
  },
}));

beforeEach(() => {
  mockPush.mockClear();
  mockReplace.mockClear();
  mockAuth = { status: 'signed-out' };
});

describe('guest mode on Home', () => {
  it('a release guest sees the guest card and the guest empty state, never demo reminders', async () => {
    setBuild(RELEASE_BUILD);
    await render(<HomeScreen />, { wrapper: (p) => <Providers {...p} initialReminders={[]} /> });
    expect(screen.getByTestId('guest-card')).toBeTruthy();
    expect(screen.getByText('No guest reminders')).toBeTruthy();
    expect(screen.queryByTestId('demo-notice')).toBeNull();
    expect(screen.queryByTestId('demo-badge')).toBeNull();
    expect(screen.queryByText(DEMO_REMINDERS[0].title)).toBeNull();
  });

  it('a development guest sees demo reminders, each labelled as demo data', async () => {
    setBuild(DEMO_BUILD);
    await render(<HomeScreen />, { wrapper: Providers });
    expect(screen.getByTestId('guest-card')).toBeTruthy();
    expect(screen.getByTestId('demo-notice')).toBeTruthy();
    expect(screen.getAllByText('Demo data').length).toBeGreaterThan(0);
    expect(screen.getByText(DEMO_REMINDERS[0].title)).toBeTruthy();
    expect(screen.getAllByTestId('demo-badge').length).toBe(DEMO_REMINDERS.length);
  });

  it('the guest card offers login and registration, and never redirects by itself', async () => {
    setBuild(RELEASE_BUILD);
    await render(<HomeScreen />, { wrapper: (p) => <Providers {...p} initialReminders={[]} /> });
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
    expect(mockPush).toHaveBeenLastCalledWith('/login');
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    expect(mockPush).toHaveBeenLastCalledWith('/register');
  });

  it('a signed-in user sees no guest card, and never sees demo reminders, badges or the demo notice', async () => {
    setBuild(DEMO_BUILD);
    mockAuth = { status: 'signed-in' };
    await render(<HomeScreen />, {
      wrapper: (p) => <Providers {...p} initialReminders={DEMO_REMINDERS} experience="account" />,
    });
    expect(screen.queryByTestId('guest-card')).toBeNull();
    expect(screen.queryByTestId('demo-notice')).toBeNull();
    expect(screen.queryAllByTestId('demo-badge')).toHaveLength(0);
    expect(screen.queryByText(DEMO_REMINDERS[0].title)).toBeNull();
  });

  it('without an auth provider (tests, previews), Home shows no guest card', async () => {
    setBuild(DEMO_BUILD);
    mockAuth = null;
    await render(<HomeScreen />, { wrapper: Providers });
    expect(screen.queryByTestId('guest-card')).toBeNull();
  });
});
