import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { AuthProvider, PendingAccountMismatchError, useAuth } from '../../src/auth/AuthProvider';
import type { User } from '../../src/types/api';
import { failure, resetSecureStoreMock, secureStoreMock, store } from '../helpers/secureStoreMock';

jest.mock('expo-secure-store', () => require('../helpers/secureStoreMock').secureStoreMock);
jest.mock('expo-crypto', () => ({ randomUUID: () => '3f0c7a52-5c5e-4d3a-9b1e-0a1b2c3d4e5f' }));

const TOKEN_KEY = 'pingit.session_token';
const DEVICE_KEY = 'pingit.device_id';
const PENDING_KEY = 'pingit.logout_pending';
const PENDING_USER_KEY = 'pingit.logout_pending_user';
const DEVICE_ID = '3f0c7a52-5c5e-4d3a-9b1e-0a1b2c3d4e5f';
const TOKEN = 'secret-session-token-AAA';
const NEW_TOKEN = 'secret-session-token-BBB';

const USER: User = {
  id: '6f1c2a10-7b1e-4c3a-9d2e-1a2b3c4d5e6f',
  email: 'alex@example.com',
  display_name: 'Alex',
  timezone: 'Europe/London',
  locale: 'en',
  reminder_device_id: null,
};
const OTHER: User = { ...USER, id: '0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d', email: 'other@example.com' };

type Handler = (init: RequestInit & { headers: Record<string, string> }) => Promise<unknown>;
const originalFetch = globalThis.fetch;
let routes: Record<string, Handler>;
let fetchMock: jest.Mock;

function res(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function wrapper({ children }: { children: ReactNode }) {
  return <AuthProvider>{children}</AuthProvider>;
}

beforeEach(() => {
  resetSecureStoreMock();
  process.env.EXPO_PUBLIC_API_BASE_URL = 'http://192.168.1.20:4000';
  routes = {};
  fetchMock = jest.fn(async (url: string, init: RequestInit & { headers: Record<string, string> }) => {
    const key = `${init.method} ${new URL(url).pathname}`;
    const handler = routes[key];
    if (!handler) throw new Error(`unexpected request ${key}`);
    return handler(init);
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.EXPO_PUBLIC_API_BASE_URL;
});

async function mount() {
  return renderHook(() => useAuth(), { wrapper });
}

function deleteCalls() {
  return fetchMock.mock.calls.filter(([, init]) => (init as RequestInit).method === 'DELETE');
}

function deleteTokens(): string[] {
  return deleteCalls().map(([, init]) => (init as { headers: Record<string, string> }).headers.Authorization);
}

/** Signed in as USER with TOKEN, then a sign-out that the server has not confirmed (401). */
async function pendingAsUser(deleteResponse: Handler = async () => res({}, 401)) {
  store.set(TOKEN_KEY, TOKEN);
  store.set(DEVICE_KEY, DEVICE_ID);
  routes['GET /api/v1/me'] = async () => res({ user: USER });
  routes['DELETE /api/v1/auth/session'] = deleteResponse;
  const view = await mount();
  await waitFor(() => expect(view.result.current.status).toBe('signed-in'));
  await act(async () => {
    await view.result.current.signOut();
  });
  expect(view.result.current.status).toBe('logout-pending');
  return view;
}

describe('pending identity persistence', () => {
  it('persists the marker and the pending user id before the logout request is sent', async () => {
    store.set(TOKEN_KEY, TOKEN);
    store.set(DEVICE_KEY, DEVICE_ID);
    routes['GET /api/v1/me'] = async () => res({ user: USER });
    let markerAtRequest: string | undefined;
    let identityAtRequest: string | undefined;
    routes['DELETE /api/v1/auth/session'] = async () => {
      markerAtRequest = store.get(PENDING_KEY);
      identityAtRequest = store.get(PENDING_USER_KEY);
      return res(undefined, 204);
    };
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    await act(async () => {
      await result.current.signOut();
    });
    expect(markerAtRequest).toBe('1');
    expect(identityAtRequest).toBe(USER.id);
  });

  it('a restart while pending restores the pending user id without calling /me', async () => {
    store.set(TOKEN_KEY, TOKEN);
    store.set(DEVICE_KEY, DEVICE_ID);
    store.set(PENDING_KEY, '1');
    store.set(PENDING_USER_KEY, USER.id);
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('logout-pending'));
    expect(result.current.pendingUserId).toBe(USER.id);
    expect(result.current.user).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('an invalid stored identity fails closed: pending, with no pending user id', async () => {
    store.set(TOKEN_KEY, TOKEN);
    store.set(PENDING_KEY, '1');
    store.set(PENDING_USER_KEY, 'not-a-uuid');
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('logout-pending'));
    expect(result.current.pendingUserId).toBeNull();
  });

  it('an unreadable stored identity fails closed: pending, with no pending user id', async () => {
    store.set(TOKEN_KEY, TOKEN);
    store.set(PENDING_KEY, '1');
    const original = secureStoreMock.getItemAsync.getMockImplementation();
    secureStoreMock.getItemAsync.mockImplementation(async (key: string, options?: unknown) => {
      if (key === PENDING_USER_KEY) throw new Error('native read failure');
      return original ? original(key, options) : null;
    });
    try {
      const { result } = await mount();
      await waitFor(() => expect(result.current.status).toBe('logout-pending'));
      expect(result.current.pendingUserId).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      if (original) secureStoreMock.getItemAsync.mockImplementation(original);
    }
  });

  it('a failed marker write sends no logout request, and the previous account stays hidden', async () => {
    store.set(TOKEN_KEY, TOKEN);
    store.set(DEVICE_KEY, DEVICE_ID);
    routes['GET /api/v1/me'] = async () => res({ user: USER });
    routes['DELETE /api/v1/auth/session'] = async () => res(undefined, 204);
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-in'));

    failure.write = true;
    try {
      await act(async () => {
        await result.current.signOut();
      });
    } finally {
      failure.write = false;
    }
    expect(result.current.status).toBe('logout-pending');
    expect(result.current.user).toBeNull();
    expect(deleteCalls()).toHaveLength(0);
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);

    // The retry persists the marker and sends the logout.
    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.status).toBe('signed-out');
    expect(store.has(TOKEN_KEY)).toBe(false);
    expect(store.has(PENDING_USER_KEY)).toBe(false);
  });
});

describe('same-account recovery', () => {
  it('the pending account signs in again: the token is replaced and the pending data is cleared', async () => {
    const { result } = await pendingAsUser();
    await act(async () => {
      await result.current.signIn({ token: NEW_TOKEN, user: USER });
    });
    expect(result.current.status).toBe('signed-in');
    expect(result.current.user).toEqual(USER);
    expect(result.current.pendingUserId).toBeNull();
    expect(store.get(TOKEN_KEY)).toBe(NEW_TOKEN);
    expect(store.has(PENDING_KEY)).toBe(false);
    expect(store.has(PENDING_USER_KEY)).toBe(false);
  });

  it('recovery keeps the stable device id', async () => {
    const { result } = await pendingAsUser();
    await act(async () => {
      await result.current.signIn({ token: NEW_TOKEN, user: USER });
    });
    expect(store.get(DEVICE_KEY)).toBe(DEVICE_ID);
  });

  it('a different account is never accepted: its token is revoked, nothing is stored, and the pending state is kept', async () => {
    const { result } = await pendingAsUser();
    routes['DELETE /api/v1/auth/session'] = async () => res(undefined, 204);
    await expect(result.current.signIn({ token: NEW_TOKEN, user: OTHER })).rejects.toBeInstanceOf(
      PendingAccountMismatchError,
    );
    expect(deleteTokens()).toContain(`Bearer ${NEW_TOKEN}`);
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);
    expect(store.get(PENDING_USER_KEY)).toBe(USER.id);
    expect(result.current.status).toBe('logout-pending');
    expect(result.current.user).toBeNull();
  });

  it('when the mismatch cleanup fails, the pending state is still preserved and the token is not stored', async () => {
    const { result } = await pendingAsUser();
    routes['DELETE /api/v1/auth/session'] = async () => {
      throw new TypeError('offline');
    };
    await expect(result.current.signIn({ token: NEW_TOKEN, user: OTHER })).rejects.toBeInstanceOf(
      PendingAccountMismatchError,
    );
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);
    expect(store.get(PENDING_KEY)).toBe('1');
    expect(result.current.status).toBe('logout-pending');
  });

  it('with no known pending identity, even a matching-looking login is refused and revoked', async () => {
    store.set(TOKEN_KEY, TOKEN);
    store.set(PENDING_KEY, '1'); // marker only: no identity
    routes['DELETE /api/v1/auth/session'] = async () => res(undefined, 204);
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('logout-pending'));
    await expect(result.current.signIn({ token: NEW_TOKEN, user: USER })).rejects.toBeInstanceOf(
      PendingAccountMismatchError,
    );
    expect(deleteTokens()).toEqual([`Bearer ${NEW_TOKEN}`]);
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);
    expect(result.current.status).toBe('logout-pending');
  });

  it('a failed token write during recovery keeps the pending state and throws', async () => {
    const { result } = await pendingAsUser();
    failure.write = true;
    try {
      await expect(result.current.signIn({ token: NEW_TOKEN, user: USER })).rejects.toThrow();
    } finally {
      failure.write = false;
    }
    expect(result.current.status).toBe('logout-pending');
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);
    expect(store.get(PENDING_KEY)).toBe('1');
  });

  it('after a retry gets 401, the app stays pending and allows only the pending account to recover', async () => {
    const { result } = await pendingAsUser(async () => res({}, 401));
    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.status).toBe('logout-pending');
    const before = fetchMock.mock.calls.length;
    await expect(result.current.authRequest('/api/v1/reminders')).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(fetchMock.mock.calls.length).toBe(before);
    await expect(result.current.signIn({ token: NEW_TOKEN, user: OTHER })).rejects.toBeInstanceOf(
      PendingAccountMismatchError,
    );
    await act(async () => {
      await result.current.signIn({ token: NEW_TOKEN, user: USER });
    });
    expect(result.current.status).toBe('signed-in');
  });
});

describe('retry, recovery and concurrency', () => {
  it('a retry that gets 204 clears the token, the marker and the pending identity', async () => {
    let attempts = 0;
    const { result } = await pendingAsUser(async () => {
      attempts += 1;
      return attempts === 1 ? res({}, 401) : res(undefined, 204);
    });
    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.status).toBe('signed-out');
    expect(store.has(TOKEN_KEY)).toBe(false);
    expect(store.has(PENDING_KEY)).toBe(false);
    expect(store.has(PENDING_USER_KEY)).toBe(false);
  });

  it('a retry whose 204 arrives during a recovery sign-in does not clear the recovered token', async () => {
    const gate = deferred<void>();
    store.set(TOKEN_KEY, TOKEN);
    store.set(DEVICE_KEY, DEVICE_ID);
    routes['GET /api/v1/me'] = async () => res({ user: USER });
    routes['DELETE /api/v1/auth/session'] = async () => {
      await gate.promise;
      return res(undefined, 204);
    };
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-in'));

    let retry!: Promise<void>;
    await act(async () => {
      retry = result.current.signOut(); // the logout request is now waiting on the gate
    });
    expect(result.current.status).toBe('logout-pending');

    await act(async () => {
      await result.current.signIn({ token: NEW_TOKEN, user: USER });
    });
    expect(result.current.status).toBe('signed-in');

    await act(async () => {
      gate.resolve();
      await retry;
    });
    expect(store.get(TOKEN_KEY)).toBe(NEW_TOKEN);
    expect(store.has(PENDING_KEY)).toBe(false);
    expect(result.current.status).toBe('signed-in');
    expect(result.current.user).toEqual(USER);
  });

  it('normal sign-in outside pending state is unchanged and writes no pending data', async () => {
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-out'));
    await act(async () => {
      await result.current.signIn({ token: NEW_TOKEN, user: USER });
    });
    expect(result.current.status).toBe('signed-in');
    expect(store.get(TOKEN_KEY)).toBe(NEW_TOKEN);
    expect(store.has(PENDING_KEY)).toBe(false);
    expect(store.has(PENDING_USER_KEY)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
