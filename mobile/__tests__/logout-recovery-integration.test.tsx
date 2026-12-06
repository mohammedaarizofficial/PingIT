import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { AuthProvider } from '../src/auth/AuthProvider';
import LoginScreen from '../src/features/auth/LoginScreen';
import ProfileScreen from '../src/features/profile/ProfileScreen';
import { failure, resetSecureStoreMock, secureStoreMock, store } from './helpers/secureStoreMock';
import { Providers } from './helpers/Providers';

jest.mock('expo-secure-store', () => require('./helpers/secureStoreMock').secureStoreMock);
jest.mock('expo-crypto', () => ({ randomUUID: () => '3f0c7a52-5c5e-4d3a-9b1e-0a1b2c3d4e5f' }));

const mockPush = jest.fn();
const mockReplace = jest.fn();

// Only navigation is mocked. The real AuthProvider, SecureStore mock and screens run.
jest.mock('expo-router', () => ({
  router: { push: (...args: unknown[]) => mockPush(...args), replace: (...args: unknown[]) => mockReplace(...args) },
  useLocalSearchParams: () => ({}),
}));

const TOKEN_KEY = 'pingit.session_token';
const DEVICE_KEY = 'pingit.device_id';
const PENDING_KEY = 'pingit.logout_pending';
const PENDING_USER_KEY = 'pingit.logout_pending_user';
const DEVICE_ID = '3f0c7a52-5c5e-4d3a-9b1e-0a1b2c3d4e5f';
const PENDING_ID = '6f1c2a10-7b1e-4c3a-9d2e-1a2b3c4d5e6f';
const TOKEN = 'secret-session-token-AAA';
const RECOVER = 'Sign in to finish signing out';

const originalFetch = globalThis.fetch;
let fetchMock: jest.Mock;

function Integrated({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <Providers>{children}</Providers>
    </AuthProvider>
  );
}

function seedPending(withIdentity: boolean) {
  store.set(TOKEN_KEY, TOKEN);
  store.set(DEVICE_KEY, DEVICE_ID);
  store.set(PENDING_KEY, '1');
  if (withIdentity) store.set(PENDING_USER_KEY, PENDING_ID);
}

beforeEach(() => {
  resetSecureStoreMock();
  jest.clearAllMocks();
  process.env.EXPO_PUBLIC_API_BASE_URL = 'http://192.168.8.101:4000';
  fetchMock = jest.fn(async () => {
    throw new Error('no network call is expected in these tests');
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.EXPO_PUBLIC_API_BASE_URL;
});

describe('pending logout recovery entry (real AuthProvider)', () => {
  it('the recovery action navigates to /login and keeps the pending identity and marker intact', async () => {
    seedPending(true);
    await render(<ProfileScreen />, { wrapper: Integrated });
    await waitFor(() => expect(screen.getByRole('button', { name: RECOVER })).toBeTruthy());

    await fireEvent.press(screen.getByRole('button', { name: RECOVER }));

    expect(mockPush).toHaveBeenCalledWith('/login');
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);
    expect(store.get(PENDING_KEY)).toBe('1');
    expect(store.get(PENDING_USER_KEY)).toBe(PENDING_ID);
    expect(secureStoreMock.deleteItemAsync).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('the login route shows the same-account recovery form for the persisted pending account', async () => {
    seedPending(true);
    await render(<LoginScreen />, { wrapper: Integrated });
    await waitFor(() => expect(screen.getByText('Sign-out is not finished')).toBeTruthy());
    expect(screen.getByLabelText('Email')).toBeTruthy();
    expect(screen.queryByText('Need an account? Create one')).toBeNull();
    expect(store.get(PENDING_KEY)).toBe('1');
    expect(store.get(PENDING_USER_KEY)).toBe(PENDING_ID);
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('with an unknown pending identity the recovery action is hidden and the login route stays fail-closed', async () => {
    seedPending(false);
    await render(<ProfileScreen />, { wrapper: Integrated });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy());
    expect(screen.queryByRole('button', { name: RECOVER })).toBeNull();

    await render(<LoginScreen />, { wrapper: Integrated });
    await waitFor(() =>
      expect(screen.getByText('Sign-out must be confirmed before another account can sign in.')).toBeTruthy(),
    );
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(store.get(PENDING_KEY)).toBe('1');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a storage read failure keeps the previous account hidden and offers no recovery action', async () => {
    seedPending(true);
    failure.read = true;
    try {
      await render(<ProfileScreen />, { wrapper: Integrated });
      await waitFor(() => expect(screen.getByText("You're using PingIT as a guest")).toBeTruthy());
    } finally {
      failure.read = false;
    }
    expect(screen.queryByRole('button', { name: RECOVER })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
