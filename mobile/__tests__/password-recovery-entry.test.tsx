import { fireEvent, render, screen } from '@testing-library/react-native';

import { login, register } from '../src/auth/accountService';
import { requestPasswordReset } from '../src/auth/passwordRecovery';
import LoginScreen from '../src/features/auth/LoginScreen';
import RegisterScreen from '../src/features/auth/RegisterScreen';
import { Providers } from './helpers/Providers';

const mockPush = jest.fn();
const mockReplace = jest.fn();
let mockParams: Record<string, string> = {};

jest.mock('../src/auth/accountService', () => {
  const actual = jest.requireActual('../src/auth/accountService');
  return { ...actual, login: jest.fn(), register: jest.fn() };
});
jest.mock('../src/auth/passwordRecovery', () => {
  const actual = jest.requireActual('../src/auth/passwordRecovery');
  return { ...actual, requestPasswordReset: jest.fn(), resetPassword: jest.fn() };
});
jest.mock('../src/auth/AuthProvider', () => ({ useAuth: () => ({ signIn: jest.fn() }) }));
jest.mock('expo-router', () => ({
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    replace: (...args: unknown[]) => mockReplace(...args),
    canGoBack: () => false,
  },
  useLocalSearchParams: () => mockParams,
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
});

describe('login entry points', () => {
  it('shows a Forgot password link and navigates to the forgot-password screen', async () => {
    await render(<LoginScreen />, { wrapper: Providers });
    await fireEvent.press(screen.getByRole('link', { name: 'Forgot password?' }));
    expect(mockPush).toHaveBeenLastCalledWith('/forgot-password');
  });

  it('opening the login screen sends no request and does not start recovery by itself', async () => {
    await render(<LoginScreen />, { wrapper: Providers });
    expect(requestPasswordReset).not.toHaveBeenCalled();
    expect(login).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('shows the one-time reset notice after a successful password change', async () => {
    mockParams = { passwordReset: '1' };
    await render(<LoginScreen />, { wrapper: Providers });
    expect(screen.getByTestId('password-reset-notice')).toBeTruthy();
    expect(screen.getByText('Your password has been changed. Log in with your new password.')).toBeTruthy();
  });

  it('shows no reset notice on a normal visit', async () => {
    await render(<LoginScreen />, { wrapper: Providers });
    expect(screen.queryByTestId('password-reset-notice')).toBeNull();
  });

  it('keeps the existing link to register', async () => {
    await render(<LoginScreen />, { wrapper: Providers });
    expect(screen.getByText('Need an account? Create one')).toBeTruthy();
  });
});

describe('register password policy (shared with reset)', () => {
  it('names a NUL character as not allowed, not as too long', async () => {
    await render(<RegisterScreen />, { wrapper: Providers });
    await fireEvent.changeText(screen.getByLabelText('Display name'), 'Alex');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'alex@example.com');
    const bad = 'correct horse\u0000battery';
    await fireEvent.changeText(screen.getByLabelText('Password'), bad);
    await fireEvent.changeText(screen.getByLabelText('Confirm password'), bad);
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('Password contains a character that is not allowed.')).toBeTruthy();
    expect(screen.queryByText('Password is too long.')).toBeNull();
    expect(register).not.toHaveBeenCalled();
  });
});
