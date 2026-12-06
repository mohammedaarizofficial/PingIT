import { fireEvent, render, screen } from '@testing-library/react-native';

import LoginScreen from '../src/features/auth/LoginScreen';
import ProfileScreen from '../src/features/profile/ProfileScreen';
import { Providers } from './helpers/Providers';

const mockUseAuth = jest.fn();
const mockReplace = jest.fn();
const mockPush = jest.fn();
const mockLogin = jest.fn();

jest.mock('../src/auth/AuthProvider', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../src/auth/accountService', () => ({ login: (...args: unknown[]) => mockLogin(...args) }));
jest.mock('expo-router', () => ({
  router: { replace: (...args: unknown[]) => mockReplace(...args), push: (...args: unknown[]) => mockPush(...args) },
  useLocalSearchParams: () => ({}),
}));

const signOut = jest.fn();
const signIn = jest.fn();

const USER = {
  id: 'u1',
  email: 'alex@example.com',
  display_name: 'Alex Morgan',
  timezone: 'Europe/London',
  locale: 'en',
  reminder_device_id: null,
};

function pendingAuth() {
  mockUseAuth.mockReturnValue({
    status: 'logout-pending',
    user: null,
    sessionExpired: false,
    storageReadFailed: false,
    logoutFailed: true,
    retry: jest.fn(),
    signOut,
    signIn,
    authRequest: jest.fn(),
  });
}

describe('logout pending: Profile', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('explains that sign-out is not finished and never shows the previous account', async () => {
    pendingAuth();
    await render(<ProfileScreen />, { wrapper: Providers });
    expect(screen.getByText('Sign-out is not finished')).toBeTruthy();
    expect(screen.getByText(/could not confirm sign-out/)).toBeTruthy();
    expect(screen.queryByText(USER.display_name)).toBeNull();
    expect(screen.queryByText(USER.email)).toBeNull();
  });

  it('offers no log-in or create-account action while pending', async () => {
    pendingAuth();
    await render(<ProfileScreen />, { wrapper: Providers });
    expect(screen.queryByRole('button', { name: 'Log in' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull();
  });

  it('retry calls signOut, which is the retried logout', async () => {
    pendingAuth();
    signOut.mockResolvedValue(undefined);
    await render(<ProfileScreen />, { wrapper: Providers });
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});

describe('logout pending: Login', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('replaces the credential form with the pending notice', async () => {
    pendingAuth();
    await render(<LoginScreen />, { wrapper: Providers });
    expect(screen.getByText('Sign-out must be confirmed before another account can sign in.')).toBeTruthy();
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Log in' })).toBeNull();
  });

  it('retry calls signOut and never calls the login endpoint', async () => {
    pendingAuth();
    signOut.mockResolvedValue(undefined);
    await render(<LoginScreen />, { wrapper: Providers });
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(mockLogin).not.toHaveBeenCalled();
    expect(signIn).not.toHaveBeenCalled();
  });
});
