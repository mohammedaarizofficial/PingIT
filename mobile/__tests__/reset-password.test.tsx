import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { RecoveryError, resetPassword } from '../src/auth/passwordRecovery';
import ResetPasswordScreen from '../src/features/auth/ResetPasswordScreen';
import { Providers } from './helpers/Providers';

const mockReplace = jest.fn();
jest.mock('../src/auth/passwordRecovery', () => {
  const actual = jest.requireActual('../src/auth/passwordRecovery');
  return { ...actual, resetPassword: jest.fn() };
});
jest.mock('expo-router', () => ({
  router: {
    push: jest.fn(),
    replace: (...args: unknown[]) => mockReplace(...args),
    canGoBack: () => false,
  },
  useLocalSearchParams: () => ({}),
}));

const resetMock = resetPassword as jest.Mock;
const TOKEN = 'token-placeholder-not-real-0000000000000000000';
const PASSWORD = 'correct horse battery';
const INVALID_TOKEN = 'This reset token is invalid, has expired or has already been used. Request a new one.';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const token = () => screen.getByLabelText('Reset token');
const newPassword = () => screen.getByLabelText('New password');
const confirm = () => screen.getByLabelText('Confirm password');
const submit = () => fireEvent.press(screen.getByRole('button', { name: 'Reset password' }));
async function fillAll(t: string, p: string, c: string) {
  await fireEvent.changeText(token(), t);
  await fireEvent.changeText(newPassword(), p);
  await fireEvent.changeText(confirm(), c);
}

describe('ResetPasswordScreen', () => {
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    errorSpy = jest.spyOn(console, 'error');
  });
  afterEach(() => {
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('renders the title, the token field, both password fields and submit', async () => {
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    expect(screen.getByRole('header', { name: 'Choose a new password' })).toBeTruthy();
    expect(token()).toBeTruthy();
    expect(newPassword().props.secureTextEntry).toBe(true);
    expect(confirm().props.secureTextEntry).toBe(true);
    expect(screen.getByRole('button', { name: 'Reset password' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to log in' })).toBeTruthy();
  });

  it('does not call the service when the screen opens', async () => {
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    expect(resetMock).not.toHaveBeenCalled();
  });

  it('rejects an empty token', async () => {
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    await fillAll('   ', PASSWORD, PASSWORD);
    await submit();
    expect(screen.getByText('Enter the reset token from your email.')).toBeTruthy();
    expect(resetMock).not.toHaveBeenCalled();
  });

  it('rejects an empty password', async () => {
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    await fillAll(TOKEN, '', '');
    await submit();
    expect(screen.getByText('Enter your password.')).toBeTruthy();
    expect(resetMock).not.toHaveBeenCalled();
  });

  it('rejects a password shorter than 12 characters', async () => {
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    await fillAll(TOKEN, 'eleven-char', 'eleven-char');
    await submit();
    expect(screen.getByText('Use at least 12 characters.')).toBeTruthy();
    expect(resetMock).not.toHaveBeenCalled();
  });

  it('rejects a password longer than 1024 UTF-8 bytes', async () => {
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    const long = 'a'.repeat(1025);
    await fillAll(TOKEN, long, long);
    await submit();
    expect(screen.getByText('Password is too long.')).toBeTruthy();
    expect(resetMock).not.toHaveBeenCalled();
  });

  it('counts the 1024-byte limit in bytes, not characters', async () => {
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    const multibyte = '€'.repeat(342); // 342 × 3 bytes = 1026 bytes, but only 342 characters
    await fillAll(TOKEN, multibyte, multibyte);
    await submit();
    expect(screen.getByText('Password is too long.')).toBeTruthy();
  });

  it('rejects a password containing a NUL character, as the server does', async () => {
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    const withNul = `correct horse\u0000battery`;
    await fillAll(TOKEN, withNul, withNul);
    await submit();
    expect(screen.getByText('Password contains a character that is not allowed.')).toBeTruthy();
    expect(resetMock).not.toHaveBeenCalled();
  });

  it('rejects a confirmation that does not match', async () => {
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    await fillAll(TOKEN, PASSWORD, `${PASSWORD}!`);
    await submit();
    expect(screen.getByText('The passwords do not match.')).toBeTruthy();
    expect(resetMock).not.toHaveBeenCalled();
  });

  it('sends the trimmed token and the password exactly as typed', async () => {
    resetMock.mockResolvedValue(undefined);
    const spaced = '  correct horse battery  ';
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    await fillAll(`  ${TOKEN}  `, spaced, spaced);
    await submit();
    expect(resetMock).toHaveBeenCalledTimes(1);
    expect(resetMock).toHaveBeenCalledWith(TOKEN, spaced); // password is not trimmed
  });

  it('prevents duplicate submissions while a request is in flight', async () => {
    const gate = deferred<void>();
    resetMock.mockReturnValue(gate.promise);
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    await fillAll(TOKEN, PASSWORD, PASSWORD);
    const first = submit(); // stays pending until the gate opens
    await waitFor(() => expect(resetMock).toHaveBeenCalledTimes(1));
    await submit();
    await submit();
    expect(resetMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      gate.resolve();
      await first;
    });
  });

  it('shows the loading state while the request runs', async () => {
    const gate = deferred<void>();
    resetMock.mockReturnValue(gate.promise);
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    await fillAll(TOKEN, PASSWORD, PASSWORD);
    const first = submit();
    await waitFor(() => expect(screen.getByTestId('loading-indicator')).toBeTruthy());
    await act(async () => {
      gate.resolve();
      await first;
    });
  });

  it('shows one message for an invalid, expired, or already used token', async () => {
    resetMock.mockRejectedValue(new RecoveryError('invalid_token'));
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    await fillAll(TOKEN, PASSWORD, PASSWORD);
    await submit();
    expect(await screen.findByText(INVALID_TOKEN)).toBeTruthy();
  });

  it('shows the policy message when the server rejects the password', async () => {
    resetMock.mockRejectedValue(new RecoveryError('invalid_password'));
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    await fillAll(TOKEN, PASSWORD, PASSWORD);
    await submit();
    expect(await screen.findByText('Check your new password and try again.')).toBeTruthy();
  });

  it('handles 429 with the Retry-After seconds', async () => {
    resetMock.mockRejectedValue(new RecoveryError('rate_limited', 900));
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    await fillAll(TOKEN, PASSWORD, PASSWORD);
    await submit();
    expect(await screen.findByText('Too many requests. Try again in 900 seconds.')).toBeTruthy();
  });

  it('handles a network failure', async () => {
    resetMock.mockRejectedValue(new RecoveryError('unreachable'));
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    await fillAll(TOKEN, PASSWORD, PASSWORD);
    await submit();
    expect(await screen.findByText('Could not reach the server. Check your connection and try again.')).toBeTruthy();
  });

  it('clears both password fields after a failed attempt, but keeps the token for correction', async () => {
    resetMock.mockRejectedValue(new RecoveryError('invalid_token'));
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    await fillAll(TOKEN, PASSWORD, PASSWORD);
    await submit();
    await screen.findByText(INVALID_TOKEN);
    expect(newPassword().props.value).toBe('');
    expect(confirm().props.value).toBe('');
    expect(token().props.value).toBe(TOKEN);
  });

  it('on success, clears the token and passwords and goes to login with the reset notice, not signed in', async () => {
    resetMock.mockResolvedValue(undefined);
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    await fillAll(TOKEN, PASSWORD, PASSWORD);
    await submit();
    await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1));
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/login', params: { passwordReset: '1' } });
    expect(newPassword().props.value).toBe('');
    expect(confirm().props.value).toBe('');
    expect(token().props.value).toBe('');
  });

  it('keeps the back-to-login link working', async () => {
    await render(<ResetPasswordScreen />, { wrapper: Providers });
    await fireEvent.press(screen.getByRole('link', { name: 'Back to log in' }));
    expect(mockReplace).toHaveBeenLastCalledWith('/login');
  });
});
