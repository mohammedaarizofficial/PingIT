import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { RecoveryError, requestPasswordReset } from '../src/auth/passwordRecovery';
import ForgotPasswordScreen from '../src/features/auth/ForgotPasswordScreen';
import { Providers } from './helpers/Providers';

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('../src/auth/passwordRecovery', () => {
  const actual = jest.requireActual('../src/auth/passwordRecovery');
  return { ...actual, requestPasswordReset: jest.fn() };
});
jest.mock('expo-router', () => ({
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    replace: (...args: unknown[]) => mockReplace(...args),
    canGoBack: () => false,
  },
  useLocalSearchParams: () => ({}),
}));

const requestMock = requestPasswordReset as jest.Mock;
const SUCCESS = 'If an account exists for this email address, reset instructions have been sent. Check your inbox.';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const email = () => screen.getByLabelText('Email');
const send = () => fireEvent.press(screen.getByRole('button', { name: 'Send instructions' }));

describe('ForgotPasswordScreen', () => {
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    errorSpy = jest.spyOn(console, 'error');
  });
  afterEach(() => {
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('renders the title, the explanation, the email field, submit and back-to-login', async () => {
    await render(<ForgotPasswordScreen />, { wrapper: Providers });
    expect(screen.getByRole('header', { name: 'Forgot your password?' })).toBeTruthy();
    expect(screen.getByText(/Enter the email address for your account/)).toBeTruthy();
    expect(email().props.keyboardType).toBe('email-address');
    expect(screen.getByRole('button', { name: 'Send instructions' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to log in' })).toBeTruthy();
  });

  it('does not request anything when the screen opens', async () => {
    await render(<ForgotPasswordScreen />, { wrapper: Providers });
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('rejects a missing and a malformed email without calling the service', async () => {
    await render(<ForgotPasswordScreen />, { wrapper: Providers });
    await send();
    expect(screen.getByText('Enter your email.')).toBeTruthy();
    await fireEvent.changeText(email(), 'not-an-email');
    await send();
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('sends the trimmed email to the forgot-password endpoint', async () => {
    requestMock.mockResolvedValue(undefined);
    await render(<ForgotPasswordScreen />, { wrapper: Providers });
    await fireEvent.changeText(email(), '  alex@example.com ');
    await send();
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledWith('alex@example.com');
  });

  it('prevents duplicate submissions while a request is in flight', async () => {
    const gate = deferred<void>();
    requestMock.mockReturnValue(gate.promise);
    await render(<ForgotPasswordScreen />, { wrapper: Providers });
    await fireEvent.changeText(email(), 'alex@example.com');
    const first = send(); // stays pending until the gate opens
    await waitFor(() => expect(requestMock).toHaveBeenCalledTimes(1));
    // Repeats while pending return at once (synchronous guard), so awaiting them is safe.
    await send();
    await send();
    expect(requestMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      gate.resolve();
      await first;
    });
    expect(await screen.findByTestId('forgot-success')).toBeTruthy();
  });

  it('shows the same neutral success copy for any email, and reveals nothing about accounts', async () => {
    requestMock.mockResolvedValue(undefined);
    await render(<ForgotPasswordScreen />, { wrapper: Providers });
    await fireEvent.changeText(email(), 'known@example.com');
    await send();
    expect(await screen.findByText(SUCCESS)).toBeTruthy();
    const first = screen.getByTestId('forgot-success').props.children;
    expect(first).toBe(SUCCESS);
    expect(first).not.toMatch(/not (found|registered)|no account|unknown|already registered/i);
  });

  it('shows the identical success copy when the server answers the same way for an unknown email', async () => {
    requestMock.mockResolvedValue(undefined);
    await render(<ForgotPasswordScreen />, { wrapper: Providers });
    await fireEvent.changeText(email(), 'nobody@example.com');
    await send();
    expect(await screen.findByText(SUCCESS)).toBeTruthy();
  });

  it('offers the reset screen after success, and does not navigate by itself', async () => {
    requestMock.mockResolvedValue(undefined);
    await render(<ForgotPasswordScreen />, { wrapper: Providers });
    await fireEvent.changeText(email(), 'alex@example.com');
    await send();
    expect(mockPush).not.toHaveBeenCalled();
    await fireEvent.press(await screen.findByRole('button', { name: 'I have a reset token' }));
    expect(mockPush).toHaveBeenLastCalledWith('/reset-password');
  });

  it('handles 429 with the Retry-After seconds', async () => {
    requestMock.mockRejectedValue(new RecoveryError('rate_limited', 30));
    await render(<ForgotPasswordScreen />, { wrapper: Providers });
    await fireEvent.changeText(email(), 'alex@example.com');
    await send();
    expect(await screen.findByText('Too many requests. Try again in 30 seconds.')).toBeTruthy();
    expect(screen.queryByTestId('forgot-success')).toBeNull();
  });

  it('handles 429 without a time', async () => {
    requestMock.mockRejectedValue(new RecoveryError('rate_limited'));
    await render(<ForgotPasswordScreen />, { wrapper: Providers });
    await fireEvent.changeText(email(), 'alex@example.com');
    await send();
    expect(await screen.findByText('Too many requests. Try again later.')).toBeTruthy();
  });

  it('handles a network failure', async () => {
    requestMock.mockRejectedValue(new RecoveryError('unreachable'));
    await render(<ForgotPasswordScreen />, { wrapper: Providers });
    await fireEvent.changeText(email(), 'alex@example.com');
    await send();
    expect(await screen.findByText('Could not reach the server. Check your connection and try again.')).toBeTruthy();
  });

  it('handles a 503 safely, without any detail', async () => {
    requestMock.mockRejectedValue(new RecoveryError('unavailable'));
    await render(<ForgotPasswordScreen />, { wrapper: Providers });
    await fireEvent.changeText(email(), 'alex@example.com');
    await send();
    expect(await screen.findByText('Password reset is unavailable right now. Try again later.')).toBeTruthy();
    expect(screen.queryByTestId('forgot-success')).toBeNull();
  });

  it('keeps the back-to-login link working', async () => {
    await render(<ForgotPasswordScreen />, { wrapper: Providers });
    await fireEvent.press(screen.getByRole('link', { name: 'Back to log in' }));
    expect(mockReplace).toHaveBeenLastCalledWith('/login');
  });
});
