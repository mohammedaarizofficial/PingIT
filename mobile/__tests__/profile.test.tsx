import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import ProfileScreen from '../src/features/profile/ProfileScreen';
import { Providers } from './helpers/Providers';

const mockUseAuth = jest.fn();
const mockPush = jest.fn();

jest.mock('../src/auth/AuthProvider', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));

const retry = jest.fn();
const signOut = jest.fn();

function auth(overrides: Record<string, unknown>) {
  mockUseAuth.mockReturnValue({
    status: 'signed-out',
    user: null,
    sessionExpired: false,
    storageReadFailed: false,
    retry,
    signOut,
    signIn: jest.fn(),
    authRequest: jest.fn(),
    ...overrides,
  });
}

const USER = {
  id: 'u1',
  email: 'alex@example.com',
  display_name: 'Alex Morgan',
  timezone: 'Europe/London',
  locale: 'en',
  reminder_device_id: null,
};

describe('ProfileScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows a loading indicator while loading', async () => {
    auth({ status: 'loading' });
    await render(<ProfileScreen />, { wrapper: Providers });
    expect(screen.getByTestId('loading-indicator')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows the signed-out landing with Log in and Create account', async () => {
    auth({});
    await render(<ProfileScreen />, { wrapper: Providers });
    expect(screen.getByText("You're using PingIT as a guest")).toBeTruthy();
    expect(
      screen.getByText('You can keep exploring without an account. Log in or create one to keep your own reminders.'),
    ).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
    expect(mockPush).toHaveBeenLastCalledWith('/login');
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    expect(mockPush).toHaveBeenLastCalledWith('/register');
    expect(screen.queryByText('Your session has ended. Sign in again.')).toBeNull();
    expect(screen.queryByText('Your saved session could not be read.')).toBeNull();
  });

  it('shows the session-ended message when the session expired', async () => {
    auth({ sessionExpired: true });
    await render(<ProfileScreen />, { wrapper: Providers });
    expect(screen.getByText('Your session has ended. Sign in again.')).toBeTruthy();
  });

  it('shows a generic message when the stored session could not be read', async () => {
    auth({ storageReadFailed: true });
    await render(<ProfileScreen />, { wrapper: Providers });
    expect(screen.getByText('Your saved session could not be read.')).toBeTruthy();
  });

  it('shows the unreachable state and Retry calls retry()', async () => {
    auth({ status: 'unreachable' });
    await render(<ProfileScreen />, { wrapper: Providers });
    expect(screen.getByText('Server not reachable')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Log in' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('shows the account view and Sign out calls signOut() once', async () => {
    let finish!: () => void;
    signOut.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    auth({ status: 'signed-in', user: USER });
    await render(<ProfileScreen />, { wrapper: Providers });
    expect(screen.getByText('Alex Morgan')).toBeTruthy();
    expect(screen.getByText('alex@example.com')).toBeTruthy();

    void fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    // Double-press guard while the sign-out is pending.
    void fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Sign out' }).props.accessibilityState.disabled).toBe(true);
    finish();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Sign out' }).props.accessibilityState.disabled).toBe(false),
    );
  });
});
