import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';

import { StyleSheet } from 'react-native';
import { AccountError, login, register } from '../src/auth/accountService';
import LoginScreen from '../src/features/auth/LoginScreen';
import RegisterScreen from '../src/features/auth/RegisterScreen';
import { Providers } from './helpers/Providers';

const mockSignIn = jest.fn();
const mockReplace = jest.fn();

jest.mock('../src/auth/accountService', () => {
  const actual = jest.requireActual('../src/auth/accountService');
  return { ...actual, login: jest.fn(), register: jest.fn() };
});
jest.mock('../src/auth/AuthProvider', () => ({ useAuth: () => ({ signIn: mockSignIn }) }));
jest.mock('expo-router', () => ({
  router: { replace: (...args: unknown[]) => mockReplace(...args), push: jest.fn() },
  useLocalSearchParams: () => ({}),
}));

const loginMock = login as jest.Mock;
const registerMock = register as jest.Mock;
const PASSWORD = 'correct horse battery';

async function fill(label: string, value: string) {
  await fireEvent.changeText(screen.getByLabelText(label), value);
}

describe('LoginScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the fields with the right input traits', async () => {
    await render(<LoginScreen />, { wrapper: Providers });
    const email = screen.getByLabelText('Email');
    expect(email.props).toMatchObject({
      keyboardType: 'email-address',
      autoCapitalize: 'none',
      autoComplete: 'email',
      textContentType: 'emailAddress',
    });
    const password = screen.getByLabelText('Password');
    expect(password.props).toMatchObject({
      secureTextEntry: true,
      autoComplete: 'password',
      textContentType: 'password',
    });
    expect(screen.getByRole('button', { name: 'Log in' })).toBeTruthy();
    expect(screen.getByText('Need an account? Create one')).toBeTruthy();
  });

  it('shows validation errors for empty fields and does not call the service', async () => {
    await render(<LoginScreen />, { wrapper: Providers });
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
    expect(screen.getByText('Enter your email.')).toBeTruthy();
    expect(screen.getByText('Enter your password.')).toBeTruthy();
    expect(loginMock).not.toHaveBeenCalled();
  });

  it('shows an error for a malformed email', async () => {
    await render(<LoginScreen />, { wrapper: Providers });
    await fill('Email', 'not-an-email');
    await fill('Password', PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(loginMock).not.toHaveBeenCalled();
  });

  it('toggles password visibility with the eye / eye-off icon control', async () => {
    await render(<LoginScreen />, { wrapper: Providers });
    expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(true);
    expect(screen.getByTestId('icon-eye', { includeHiddenElements: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Show password' }));
    expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(false);
    // Changed from the text "Hide": the control is now the eye-off icon (accessibility label unchanged).
    expect(screen.getByTestId('icon-eyeOff', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('icon-eye', { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByText('Hide')).toBeNull();
    expect(screen.queryByText('Show')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Hide password' }));
    expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(true);
  });

  it('shows the unreachable message and clears the password after a failed attempt', async () => {
    loginMock.mockRejectedValue(new AccountError('unreachable'));
    await render(<LoginScreen />, { wrapper: Providers });
    await fill('Email', 'a@b.co');
    await fill('Password', PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Could not reach the server. Check your connection and try again.')).toBeTruthy();
    expect(loginMock).toHaveBeenCalledWith({ email: 'a@b.co', password: PASSWORD });
    expect(screen.getByLabelText('Password').props.value).toBe('');
    expect(mockSignIn).not.toHaveBeenCalled();
    expect(screen.queryByText(PASSWORD)).toBeNull();
  });

  it('shows a generic message for any other error, never its text', async () => {
    loginMock.mockRejectedValue(new Error(`server said ${PASSWORD} is wrong`));
    await render(<LoginScreen />, { wrapper: Providers });
    await fill('Email', 'a@b.co');
    await fill('Password', PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeTruthy();
    expect(screen.queryByText(/server said/)).toBeNull();
    expect(screen.queryByText('Could not reach the server. Check your connection and try again.')).toBeNull();
  });

  it.each([
    ['invalid_credentials', undefined, 'Email or password is incorrect.'],
    ['validation', undefined, 'Check the details and try again.'],
    ['rate_limited', 30, 'Too many attempts. Try again in 30 seconds.'],
    ['rate_limited', undefined, 'Too many attempts. Try again later.'],
    ['unreachable', undefined, 'Could not reach the server. Check your connection and try again.'],
    ['unknown', undefined, 'Something went wrong. Please try again.'],
  ] as const)('maps the %s failure (%s) to a safe message', async (reason, seconds, text) => {
    loginMock.mockRejectedValue(new AccountError(reason, seconds));
    await render(<LoginScreen />, { wrapper: Providers });
    await fill('Email', 'a@b.co');
    await fill('Password', PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(mockSignIn).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Password').props.value).toBe('');
  });

  it('shows the busy state and guards against a double press', async () => {
    let reject!: (e: Error) => void;
    loginMock.mockReturnValue(new Promise((_, r) => (reject = r)));
    await render(<LoginScreen />, { wrapper: Providers });
    await fill('Email', 'a@b.co');
    await fill('Password', PASSWORD);
    void fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() => expect(screen.getByTestId('loading-indicator')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Log in' }).props.accessibilityState).toMatchObject({
      disabled: true,
      busy: true,
    });
    void fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
    expect(loginMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      reject(new AccountError('unreachable'));
    });
    await waitFor(() => expect(screen.queryByTestId('loading-indicator')).toBeNull());
  });

  it('signs in with the session when the service eventually succeeds', async () => {
    const session = { token: 'tok', user: { id: 'u1' } };
    loginMock.mockResolvedValue(session);
    await render(<LoginScreen />, { wrapper: Providers });
    await fill('Email', 'a@b.co');
    await fill('Password', PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() => expect(mockSignIn).toHaveBeenCalledWith(session));
    expect(mockReplace).toHaveBeenCalledWith('/profile');
  });

  it('links to Register', async () => {
    await render(<LoginScreen />, { wrapper: Providers });
    await fireEvent.press(screen.getByText('Need an account? Create one'));
    expect(mockReplace).toHaveBeenCalledWith('/register');
  });
});

describe('RegisterScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  async function fillValid(overrides: Partial<Record<string, string>> = {}) {
    await fill('Display name', overrides.name ?? 'Alex');
    await fill('Email', overrides.email ?? 'a@b.co');
    await fill('Password', overrides.password ?? PASSWORD);
    await fill('Confirm password', overrides.confirm ?? PASSWORD);
  }

  it('shows validation errors for empty fields', async () => {
    await render(<RegisterScreen />, { wrapper: Providers });
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('Enter your name.')).toBeTruthy();
    expect(screen.getByText('Enter your email.')).toBeTruthy();
    expect(screen.getByText('Enter your password.')).toBeTruthy();
    expect(registerMock).not.toHaveBeenCalled();
  });

  it('rejects a short password', async () => {
    await render(<RegisterScreen />, { wrapper: Providers });
    await fillValid({ password: 'short', confirm: 'short' });
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('Use at least 12 characters.')).toBeTruthy();
    expect(registerMock).not.toHaveBeenCalled();
  });

  it('rejects mismatched confirmation and a bad email', async () => {
    await render(<RegisterScreen />, { wrapper: Providers });
    await fillValid({ email: 'nope', confirm: `${PASSWORD}!` });
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('The passwords do not match.')).toBeTruthy();
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(registerMock).not.toHaveBeenCalled();
  });

  it('limits the display name to 100 characters', async () => {
    await render(<RegisterScreen />, { wrapper: Providers });
    expect(screen.getByLabelText('Display name').props.maxLength).toBe(100);
  });

  it('shows the unreachable message, not the success message, and clears passwords', async () => {
    registerMock.mockRejectedValue(new AccountError('unreachable'));
    await render(<RegisterScreen />, { wrapper: Providers });
    await fillValid();
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Could not reach the server. Check your connection and try again.')).toBeTruthy();
    expect(screen.queryByText('If these details are valid, you can now sign in.')).toBeNull();
    expect(registerMock).toHaveBeenCalledWith({ displayName: 'Alex', email: 'a@b.co', password: PASSWORD });
    expect(screen.getByLabelText('Password').props.value).toBe('');
    expect(screen.getByLabelText('Confirm password').props.value).toBe('');
  });

  it('shows a generic message for other errors', async () => {
    registerMock.mockRejectedValue(new Error('boom'));
    await render(<RegisterScreen />, { wrapper: Providers });
    await fillValid();
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeTruthy();
    expect(screen.queryByText('boom')).toBeNull();
  });

  it('shows the neutral success copy only when the service resolves', async () => {
    registerMock.mockResolvedValue(undefined);
    await render(<RegisterScreen />, { wrapper: Providers });
    await fillValid();
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('If these details are valid, you can now sign in.')).toBeTruthy();
  });

  it('guards against a double press while submitting', async () => {
    let resolve!: () => void;
    registerMock.mockReturnValue(new Promise<void>((r) => (resolve = r)));
    await render(<RegisterScreen />, { wrapper: Providers });
    await fillValid();
    void fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(screen.getByTestId('loading-indicator')).toBeTruthy());
    void fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    expect(registerMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolve();
    });
    await waitFor(() => expect(screen.queryByTestId('loading-indicator')).toBeNull());
  });

  it('toggles each password field independently and links back to Login', async () => {
    await render(<RegisterScreen />, { wrapper: Providers });
    const toggles = screen.getAllByRole('button', { name: 'Show password' });
    expect(toggles).toHaveLength(2); // password and confirm password
    await fireEvent.press(toggles[0]);
    expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(false);
    expect(screen.getByLabelText('Confirm password').props.secureTextEntry).toBe(true);
    await fireEvent.press(screen.getByRole('button', { name: 'Show password' })); // the confirm field's
    expect(screen.getByLabelText('Confirm password').props.secureTextEntry).toBe(false);
    expect(screen.getAllByRole('button', { name: 'Hide password' })).toHaveLength(2);
    await fireEvent.press(screen.getByText('Already have an account? Log in'));
    expect(mockReplace).toHaveBeenCalledWith('/login');
  });

  it('puts the eye toggle inside each password input row, within the border', async () => {
    await render(<RegisterScreen />, { wrapper: Providers });
    for (const label of ['Password', 'Confirm password']) {
      const row = screen.getByLabelText(label).parent!;
      expect(row.props.testID).toBe('input-row');
      expect(StyleSheet.flatten(row.props.style)).toMatchObject({ flexDirection: 'row', borderWidth: 1 });
      const toggle = within(row).getByRole('button', { name: 'Show password' });
      expect(StyleSheet.flatten(toggle.props.style)).toMatchObject({ width: 44, height: 44 });
      expect(within(row).getByTestId('icon-eye', { includeHiddenElements: true })).toBeTruthy();
    }
  });

  it('keeps the error text below the field, outside the input row', async () => {
    await render(<RegisterScreen />, { wrapper: Providers });
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    const row = screen.getByLabelText('Password').parent!;
    const error = screen.getByText('Enter your password.');
    expect(within(row).queryByText('Enter your password.')).toBeNull();
    expect(error).toBeTruthy();
  });

  it('puts the eye toggle inside the login password row too', async () => {
    await render(<LoginScreen />, { wrapper: Providers });
    const row = screen.getByLabelText('Password').parent!;
    expect(within(row).getByRole('button', { name: 'Show password' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Show password' })).toHaveLength(1);
  });
});

describe('auth form layout', () => {
  it.each([
    ['Login', LoginScreen, 'Log in'],
    ['Register', RegisterScreen, 'Create account'],
  ])('%s is centred, keyboard-aware, scrollable and has no heading', async (_name, Screen, submit) => {
    await render(<Screen />, { wrapper: Providers });
    expect(screen.getByTestId('auth-kav')).toBeTruthy();
    const scroll = screen.getByTestId('auth-scroll');
    expect(scroll.props.keyboardShouldPersistTaps).toBe('handled');
    const content = StyleSheet.flatten(scroll.props.contentContainerStyle);
    expect(content).toMatchObject({ flexGrow: 1, justifyContent: 'center' });
    expect(content.paddingBottom).toBeGreaterThanOrEqual(34); // the safe-area inset is included
    // The submit button is inside the scroll area, so it can scroll above the keyboard.
    expect(within(scroll).getByRole('button', { name: submit })).toBeTruthy();
    // No large title: no header element at all.
    expect(screen.queryAllByRole('header')).toHaveLength(0);
  });
});
