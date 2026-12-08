import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { AuthProvider, PendingAccountMismatchError, useAuth } from '../../src/auth/AuthProvider';
import { ApiError } from '../../src/services/http';
import type { User } from '../../src/types/api';
import { failure, resetSecureStoreMock, secureStoreMock, store } from '../helpers/secureStoreMock';

jest.mock('expo-secure-store', () => require('../helpers/secureStoreMock').secureStoreMock);
jest.mock('expo-crypto', () => ({ randomUUID: () => '3f0c7a52-5c5e-4d3a-9b1e-0a1b2c3d4e5f' }));

const TOKEN_KEY = 'pingit.session_token';
const DEVICE_KEY = 'pingit.device_id';
const DEVICE_ID = '3f0c7a52-5c5e-4d3a-9b1e-0a1b2c3d4e5f';
const TOKEN = 'secret-session-token-AAA';
const NEW_TOKEN = 'secret-session-token-BBB';

const USER: User = {
  id: '6f1c2a10-7b1e-4c3a-9d2e-1a2b3c4d5e6f',
  email: 'a@example.com',
  display_name: 'Alex',
  timezone: 'Europe/London',
  locale: 'en',
  reminder_device_id: null,
};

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

const consoleSpies: jest.SpyInstance[] = [];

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
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    consoleSpies.push(jest.spyOn(console, method));
  }
});

afterEach(() => {
  // Nothing sensitive, and no React warnings, may reach the console.
  for (const spy of consoleSpies) {
    const output = JSON.stringify(spy.mock.calls);
    expect(output).not.toContain(TOKEN);
    expect(output).not.toContain(NEW_TOKEN);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
  consoleSpies.length = 0;
  globalThis.fetch = originalFetch;
  delete process.env.EXPO_PUBLIC_API_BASE_URL;
});

async function mount() {
  const view = await renderHook(() => useAuth(), { wrapper });
  return view;
}

describe('AuthProvider startup restore', () => {
  it('is signed out without a token and makes no request', async () => {
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-out'));
    expect(result.current.user).toBeNull();
    expect(result.current.sessionExpired).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('signs in with the user when /me returns 200 and sends the auth headers', async () => {
    store.set(TOKEN_KEY, TOKEN);
    routes['GET /api/v1/me'] = async () => res({ user: USER });
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    expect(result.current.user).toEqual(USER);
    const init = fetchMock.mock.calls[0][1] as { headers: Record<string, string> };
    expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(init.headers['X-Device-Id']).toBe(DEVICE_ID);
    // The token is never part of the exposed state.
    expect(JSON.stringify({ ...result.current, signIn: 0, signOut: 0, retry: 0, authRequest: 0 })).not.toContain(TOKEN);
  });

  it('treats a malformed /me body as unreachable and keeps the token', async () => {
    store.set(TOKEN_KEY, TOKEN);
    routes['GET /api/v1/me'] = async () => res({ user: { id: 1 } });
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('unreachable'));
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);
  });

  it('clears the token and flags sessionExpired on 401', async () => {
    store.set(TOKEN_KEY, TOKEN);
    routes['GET /api/v1/me'] = async () => res({ error: { code: 'unauthorized' } }, 401);
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-out'));
    expect(result.current.sessionExpired).toBe(true);
    expect(store.has(TOKEN_KEY)).toBe(false);
  });

  it.each([500, 429])('keeps the token and is unreachable on HTTP %i', async (status) => {
    store.set(TOKEN_KEY, TOKEN);
    routes['GET /api/v1/me'] = async () => res({}, status);
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('unreachable'));
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);
    expect(result.current.sessionExpired).toBe(false);
  });

  it('keeps the token on a network error, and retry recovers', async () => {
    store.set(TOKEN_KEY, TOKEN);
    routes['GET /api/v1/me'] = async () => {
      throw new TypeError('Network request failed');
    };
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('unreachable'));
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);
    expect(result.current.user).toBeNull();

    routes['GET /api/v1/me'] = async () => res({ user: USER });
    await act(async () => {
      await result.current.retry();
    });
    expect(result.current.status).toBe('signed-in');
    expect(result.current.user).toEqual(USER);
  });

  it('is signed out, without clearing the token, when SecureStore cannot be read', async () => {
    store.set(TOKEN_KEY, TOKEN);
    failure.read = true;
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-out'));
    expect(result.current.storageReadFailed).toBe(true);
    expect(result.current.sessionExpired).toBe(false);
    expect(secureStoreMock.deleteItemAsync).not.toHaveBeenCalled();
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not update state when unmounted during restore', async () => {
    store.set(TOKEN_KEY, TOKEN);
    const gate = deferred<unknown>();
    routes['GET /api/v1/me'] = () => gate.promise;
    const { result, unmount } = await mount();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(result.current.status).toBe('loading');
    await unmount();
    await act(async () => {
      gate.resolve(res({ user: USER }));
      await Promise.resolve();
    });
    expect(result.current.status).toBe('loading');
    // console.error (act warnings) is asserted empty in afterEach.
  });

  it('a stale restore cannot overwrite a newer signIn', async () => {
    store.set(TOKEN_KEY, TOKEN);
    const gate = deferred<unknown>();
    routes['GET /api/v1/me'] = () => gate.promise;
    const { result } = await mount();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    await act(async () => {
      await result.current.signIn({ token: NEW_TOKEN, user: USER });
    });
    expect(result.current.status).toBe('signed-in');

    // The old restore now fails with 401: it must neither sign out nor clear the new token.
    await act(async () => {
      gate.resolve(res({ error: { code: 'unauthorized' } }, 401));
      await Promise.resolve();
    });
    expect(result.current.status).toBe('signed-in');
    expect(result.current.sessionExpired).toBe(false);
    expect(store.get(TOKEN_KEY)).toBe(NEW_TOKEN);
  });
});

describe('AuthProvider actions', () => {
  it('signIn stores the token, signs in and clears sessionExpired', async () => {
    store.set(TOKEN_KEY, TOKEN);
    routes['GET /api/v1/me'] = async () => res({}, 401);
    const { result } = await mount();
    await waitFor(() => expect(result.current.sessionExpired).toBe(true));

    await act(async () => {
      await result.current.signIn({ token: NEW_TOKEN, user: USER });
    });
    expect(store.get(TOKEN_KEY)).toBe(NEW_TOKEN);
    expect(secureStoreMock.setItemAsync).toHaveBeenCalledWith(TOKEN_KEY, NEW_TOKEN, {
      keychainAccessible: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
    });
    expect(result.current.status).toBe('signed-in');
    expect(result.current.user).toEqual(USER);
    expect(result.current.sessionExpired).toBe(false);
  });

  it('signOut revokes on the server, clears the token and keeps the device id', async () => {
    store.set(TOKEN_KEY, TOKEN);
    store.set(DEVICE_KEY, DEVICE_ID);
    routes['GET /api/v1/me'] = async () => res({ user: USER });
    routes['DELETE /api/v1/auth/session'] = async () => res(undefined, 204);
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-in'));

    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.status).toBe('signed-out');
    expect(result.current.user).toBeNull();
    expect(store.has(TOKEN_KEY)).toBe(false);
    expect(store.has('pingit.logout_pending')).toBe(false);
    expect(store.get(DEVICE_KEY)).toBe(DEVICE_ID);
    const del = fetchMock.mock.calls.find(([, init]) => (init as RequestInit).method === 'DELETE');
    expect((del?.[1] as { headers: Record<string, string> }).headers.Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it('signOut keeps the token and enters logout-pending when the DELETE fails', async () => {
    store.set(TOKEN_KEY, TOKEN);
    routes['GET /api/v1/me'] = async () => res({ user: USER });
    routes['DELETE /api/v1/auth/session'] = async () => {
      throw new TypeError('offline');
    };
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.status).toBe('logout-pending');
    expect(result.current.logoutFailed).toBe(true);
    expect(result.current.user).toBeNull();
    expect(result.current.sessionExpired).toBe(false);
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);
  });

  it('signOut keeps the token and enters logout-pending when the server answers 500', async () => {
    store.set(TOKEN_KEY, TOKEN);
    routes['GET /api/v1/me'] = async () => res({ user: USER });
    routes['DELETE /api/v1/auth/session'] = async () => res({}, 500);
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    await act(async () => {
      await result.current.signOut();
    });
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);
    expect(result.current.status).toBe('logout-pending');
  });

  it('a mid-session 401 signs out and flags sessionExpired', async () => {
    store.set(TOKEN_KEY, TOKEN);
    routes['GET /api/v1/me'] = async () => res({ user: USER });
    routes['GET /api/v1/things'] = async () => res({ error: { code: 'unauthorized' } }, 401);
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-in'));

    let error: unknown;
    await act(async () => {
      error = await result.current.authRequest('/api/v1/things').catch((e: unknown) => e);
    });
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: 'unauthorized', status: 401 });
    expect(result.current.status).toBe('signed-out');
    expect(result.current.sessionExpired).toBe(true);
    expect(store.has(TOKEN_KEY)).toBe(false);
  });

  it('two concurrent 401s produce one transition and one clear', async () => {
    store.set(TOKEN_KEY, TOKEN);
    routes['GET /api/v1/me'] = async () => res({ user: USER });
    routes['GET /api/v1/a'] = async () => res({}, 401);
    routes['GET /api/v1/b'] = async () => res({}, 401);
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-in'));

    const statuses: string[] = [];
    secureStoreMock.deleteItemAsync.mockClear();
    await act(async () => {
      const results = await Promise.all([
        result.current.authRequest('/api/v1/a').catch((e: unknown) => e),
        result.current.authRequest('/api/v1/b').catch((e: unknown) => e),
      ]);
      statuses.push(...results.map((r) => (r as ApiError).kind));
    });
    expect(statuses).toEqual(['unauthorized', 'unauthorized']);
    expect(result.current.status).toBe('signed-out');
    expect(secureStoreMock.deleteItemAsync).toHaveBeenCalledTimes(1);

    // A further 401 while already signed out is a no-op (authRequest fails fast, no clear).
    await act(async () => {
      await result.current.authRequest('/api/v1/a').catch(() => undefined);
    });
    expect(secureStoreMock.deleteItemAsync).toHaveBeenCalledTimes(1);
  });

  it('a stale 401 after a newer sign-in does not sign the new session out', async () => {
    store.set(TOKEN_KEY, TOKEN);
    routes['GET /api/v1/me'] = async () => res({ user: USER });
    const gate = deferred<unknown>();
    routes['GET /api/v1/slow'] = () => gate.promise;
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-in'));

    let pending!: Promise<unknown>;
    await act(async () => {
      pending = result.current.authRequest('/api/v1/slow').catch((e: unknown) => e);
      await Promise.resolve();
    });
    await waitFor(() => expect(routes['GET /api/v1/slow']).toBeDefined());
    await act(async () => {
      await result.current.signIn({ token: NEW_TOKEN, user: USER });
    });
    await act(async () => {
      gate.resolve(res({}, 401));
      await pending;
    });
    expect(result.current.status).toBe('signed-in');
    expect(store.get(TOKEN_KEY)).toBe(NEW_TOKEN);
  });

  it('authRequest without a token fails with unauthorized and does not call the network', async () => {
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-out'));
    await expect(result.current.authRequest('/api/v1/x')).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('useAuth outside the provider throws', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(renderHook(() => useAuth())).rejects.toThrow('useAuth must be used inside AuthProvider.');
    } finally {
      spy.mockRestore();
    }
  });
});

const PENDING_KEY = 'pingit.logout_pending';

function deleteCalls() {
  return fetchMock.mock.calls.filter(([, init]) => (init as RequestInit).method === 'DELETE');
}

async function mountSignedIn() {
  store.set(TOKEN_KEY, TOKEN);
  store.set(DEVICE_KEY, DEVICE_ID);
  routes['GET /api/v1/me'] = async () => res({ user: USER });
  const view = await mount();
  await waitFor(() => expect(view.result.current.status).toBe('signed-in'));
  return view;
}

describe('AuthProvider logout', () => {
  it('a confirmed logout (204) clears the token and the marker, and removes the account', async () => {
    routes['DELETE /api/v1/auth/session'] = async () => res(undefined, 204);
    const { result } = await mountSignedIn();
    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.status).toBe('signed-out');
    expect(result.current.user).toBeNull();
    expect(result.current.logoutFailed).toBe(false);
    expect(store.has(TOKEN_KEY)).toBe(false);
    expect(store.has(PENDING_KEY)).toBe(false);
    expect(store.get(DEVICE_KEY)).toBe(DEVICE_ID);
  });

  // An HTTP 401 is included on purpose: a 401 does not prove the ownership was released.
  it.each<[string, Handler]>([
    ['a network error', async () => { throw new TypeError('offline'); }],
    ['an aborted request (the timeout path surfaces as an abort)', async () => {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }],
    ['HTTP 500', async () => res({}, 500)],
    ['HTTP 503', async () => res({}, 503)],
    ['HTTP 401', async () => res({}, 401)],
  ])('%s keeps the token and marker, hides the account, and enters logout-pending', async (_label, handler) => {
    routes['DELETE /api/v1/auth/session'] = handler;
    const { result } = await mountSignedIn();
    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.status).toBe('logout-pending');
    expect(result.current.logoutFailed).toBe(true);
    expect(result.current.user).toBeNull();
    expect(result.current.sessionExpired).toBe(false);
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);
    expect(store.get(PENDING_KEY)).toBe('1');
    expect(store.get(DEVICE_KEY)).toBe(DEVICE_ID);
  });

  it('while pending, account requests are refused without a network call', async () => {
    routes['DELETE /api/v1/auth/session'] = async () => {
      throw new TypeError('offline');
    };
    const { result } = await mountSignedIn();
    await act(async () => {
      await result.current.signOut();
    });
    const before = fetchMock.mock.calls.length;
    await expect(result.current.authRequest('/api/v1/reminders')).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(fetchMock.mock.calls.length).toBe(before);
  });

  it('signIn for a different account is refused while pending, and no other token is stored', async () => {
    routes['DELETE /api/v1/auth/session'] = async () => {
      throw new TypeError('offline');
    };
    const { result } = await mountSignedIn();
    await act(async () => {
      await result.current.signOut();
    });
    const OTHER = { ...USER, id: '0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d', email: 'other@example.com' };
    await expect(result.current.signIn({ token: NEW_TOKEN, user: OTHER })).rejects.toBeInstanceOf(
      PendingAccountMismatchError,
    );
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);
    expect(result.current.status).toBe('logout-pending');
    expect(result.current.user).toBeNull();
  });

  it('retry uses the same token and device id, and clears only after a 204', async () => {
    let attempts = 0;
    routes['DELETE /api/v1/auth/session'] = async () => {
      attempts += 1;
      if (attempts === 1) throw new TypeError('offline');
      return res(undefined, 204);
    };
    const { result } = await mountSignedIn();
    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.status).toBe('logout-pending');

    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.status).toBe('signed-out');
    expect(store.has(TOKEN_KEY)).toBe(false);
    expect(store.has(PENDING_KEY)).toBe(false);

    const calls = deleteCalls();
    expect(calls).toHaveLength(2);
    for (const [, init] of calls) {
      const headers = (init as { headers: Record<string, string> }).headers;
      expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
      expect(headers['X-Device-Id']).toBe(DEVICE_ID);
    }
  });

  it('a second signOut while one is running joins it and sends one request', async () => {
    const gate = deferred<void>();
    routes['DELETE /api/v1/auth/session'] = async () => {
      await gate.promise;
      return res(undefined, 204);
    };
    const { result } = await mountSignedIn();
    await act(async () => {
      const first = result.current.signOut();
      const second = result.current.signOut();
      gate.resolve();
      await Promise.all([first, second]);
    });
    await waitFor(() => expect(result.current.status).toBe('signed-out'));
    expect(deleteCalls()).toHaveLength(1);
  });

  it('a restart while pending hides the account, makes no /me call, and retries the logout', async () => {
    store.set(TOKEN_KEY, TOKEN);
    store.set(DEVICE_KEY, DEVICE_ID);
    store.set(PENDING_KEY, '1');
    routes['DELETE /api/v1/auth/session'] = async () => res(undefined, 204);
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('logout-pending'));
    expect(result.current.user).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.status).toBe('signed-out');
    expect(store.has(TOKEN_KEY)).toBe(false);
    expect(store.has(PENDING_KEY)).toBe(false);
  });

  it('an unreadable marker next to a token fails closed: pending, and no /me call', async () => {
    store.set(TOKEN_KEY, TOKEN);
    const original = secureStoreMock.getItemAsync.getMockImplementation();
    secureStoreMock.getItemAsync.mockImplementation(async (key: string, options?: unknown) => {
      if (key === PENDING_KEY) throw new Error('native read failure');
      return original ? original(key, options) : null;
    });
    try {
      const { result } = await mount();
      await waitFor(() => expect(result.current.status).toBe('logout-pending'));
      expect(fetchMock).not.toHaveBeenCalled();
      expect(store.get(TOKEN_KEY)).toBe(TOKEN);
    } finally {
      if (original) secureStoreMock.getItemAsync.mockImplementation(original);
    }
  });

  it('a stray marker without a token is removed at startup and the app starts signed out', async () => {
    store.set(PENDING_KEY, '1');
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-out'));
    expect(store.has(PENDING_KEY)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('AuthProvider expired-session edge cases', () => {
  it('HTTP 503 on /me is unreachable: the token is kept and the user is not signed out', async () => {
    store.set(TOKEN_KEY, TOKEN);
    routes['GET /api/v1/me'] = async () => res({ error: { code: 'service_unavailable' } }, 503);
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('unreachable'));
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);
    expect(result.current.user).toBeNull();
    expect(result.current.sessionExpired).toBe(false);
    expect(secureStoreMock.deleteItemAsync).not.toHaveBeenCalled();
  });

  it('HTTP 401 on /me clears only the token: the stored device ID is unchanged', async () => {
    store.set(TOKEN_KEY, TOKEN);
    store.set(DEVICE_KEY, DEVICE_ID);
    routes['GET /api/v1/me'] = async () => res({ error: { code: 'unauthorized' } }, 401);
    const { result } = await mount();
    await waitFor(() => expect(result.current.status).toBe('signed-out'));
    expect(result.current.sessionExpired).toBe(true);
    expect(store.has(TOKEN_KEY)).toBe(false);
    expect(store.get(DEVICE_KEY)).toBe(DEVICE_ID);
    // Exactly one delete, and it is the token key.
    expect(secureStoreMock.deleteItemAsync.mock.calls.map((call) => call[0])).toEqual([TOKEN_KEY]);
  });

  it('after an expired session, a relaunch with no token makes no /me call and stays signed out', async () => {
    store.set(TOKEN_KEY, TOKEN);
    store.set(DEVICE_KEY, DEVICE_ID);
    routes['GET /api/v1/me'] = async () => res({ error: { code: 'unauthorized' } }, 401);

    const first = await mount();
    await waitFor(() => expect(first.result.current.status).toBe('signed-out'));
    expect(first.result.current.sessionExpired).toBe(true);
    await first.unmount();

    // Simulated relaunch: same SecureStore contents, fresh provider.
    fetchMock.mockClear();
    const second = await mount();
    await waitFor(() => expect(second.result.current.status).toBe('signed-out'));
    expect(second.result.current.user).toBeNull();
    // The expiry message is in-memory only, so it does not survive a relaunch.
    expect(second.result.current.sessionExpired).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(store.has(TOKEN_KEY)).toBe(false);
    expect(store.get(DEVICE_KEY)).toBe(DEVICE_ID);
  });

  it('a failed token delete after a 401 still ends the session; the token remains and the next launch repeats the 401 and clears it', async () => {
    store.set(TOKEN_KEY, TOKEN);
    routes['GET /api/v1/me'] = async () => res({ error: { code: 'unauthorized' } }, 401);
    failure.delete = true;

    const first = await mount();
    await waitFor(() => expect(first.result.current.status).toBe('signed-out'));
    // The delete was attempted and failed. Its error is swallowed by tryStorage.
    expect(secureStoreMock.deleteItemAsync).toHaveBeenCalledWith(TOKEN_KEY, expect.anything());
    expect(first.result.current.sessionExpired).toBe(true);
    expect(store.get(TOKEN_KEY)).toBe(TOKEN);
    await first.unmount();

    // Next launch with storage working again: the stale token is sent once more, gets 401, and is cleared.
    failure.delete = false;
    fetchMock.mockClear();
    const second = await mount();
    await waitFor(() => expect(second.result.current.status).toBe('signed-out'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second.result.current.sessionExpired).toBe(true);
    expect(store.has(TOKEN_KEY)).toBe(false);
  });
});
