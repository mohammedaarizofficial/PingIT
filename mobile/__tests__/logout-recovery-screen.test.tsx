import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { PendingAccountMismatchError } from '../src/auth/authErrors';
import LoginScreen from '../src/features/auth/LoginScreen';
import { Providers } from './helpers/Providers';

const mockUseAuth = jest.fn();
const mockLogin = jest.fn();
const mockReplace = jest.fn();

jest.mock('../src/auth/AuthProvider', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../src/auth/accountService', () => ({ login: (...args: unknown[]) => mockLogin(...args) }));
jest.mock('expo-router', () => ({
  router: { replace: (...args: unknown[]) => mockReplace(...args), push: jest.fn() },
  useLocalSearchParams: () => ({}),
}));

const PENDING_ID = '6f1c2a10-7b1e-4c3a-9d2e-1a2b3c4d5e6f';
const signIn = jest.fn();
const signOut = jest.fn();

function pendingAuth(pendingUserId: string | null) {
  mockUseAuth.mockReturnValue({
    status: 'logout-pending',
    user: null,
    sessionExpired: false,
    storageReadFailed: false,
    logoutFailed: true,
    pendingUserId,
    signIn,
    signOut,
  });
}

async function fill(label: string, value: string) {
  await fireEvent.changeText(screen.getByLabelText(label), value);
}

describe('LoginScreen recovery (pending account known)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    signOut.mockResolvedValue(undefined);
  });

  it('shows the recovery notice, the credential form and a retry action, and no registration link', async () => {
    pendingAuth(PENDING_ID);
    await render(<LoginScreen />, { wrapper: Providers });
    expect(screen.getByText('Sign-out is not finished')).toBeTruthy();
    expect(screen.getByText(/Sign in again with the same account/)).toBeTruthy();
    expect(screen.getByLabelText('Email')).toBeTruthy();
    expect(screen.getByLabelText('Password')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByText('Need an account? Create one')).toBeNull();
  });

  it('a successful same-account login is handed to signIn with the returned session', async () => {
    pendingAuth(PENDING_ID);
    const session = { token: 'new-token', user: { id: PENDING_ID, email: 'alex@example.com' } };
    mockLogin.mockResolvedValue(session);
    signIn.mockResolvedValue(undefined);
    await render(<LoginScreen />, { wrapper: Providers });
    await fill('Email', 'alex@example.com');
    await fill('Password', 'correct horse battery');
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() => expect(signIn).toHaveBeenCalledWith(session));
    expect(mockReplace).toHaveBeenCalledWith('/profile');
  });

  it('a mismatched account shows the fixed mismatch message and does not navigate', async () => {
    pendingAuth(PENDING_ID);
    mockLogin.mockResolvedValue({ token: 'other-token', user: { id: 'other' } });
    signIn.mockRejectedValue(new PendingAccountMismatchError());
    await render(<LoginScreen />, { wrapper: Providers });
    await fill('Email', 'other@example.com');
    await fill('Password', 'correct horse battery');
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
    expect(
      await screen.findByText(
        'That account is not the one whose sign-out is pending. Sign in with the same account, or try sign-out again.',
      ),
    ).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('retry calls signOut and does not sign in', async () => {
    pendingAuth(PENDING_ID);
    await render(<LoginScreen />, { wrapper: Providers });
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signIn).not.toHaveBeenCalled();
  });
});

describe('LoginScreen with no known pending identity', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows no credential form and sends no login request', async () => {
    pendingAuth(null);
    await render(<LoginScreen />, { wrapper: Providers });
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(mockLogin).not.toHaveBeenCalled();
  });
});
