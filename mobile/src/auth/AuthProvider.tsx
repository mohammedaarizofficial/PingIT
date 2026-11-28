import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { ApiError, request, type RequestOptions } from '../services/http';
import type { User } from '../types/api';
import { fetchCurrentUser, revokeCurrentSession } from './authApi';
import { getDeviceId } from './deviceId';
import { clearSessionToken, getSessionToken, setSessionToken } from './tokenStore';

export type AuthStatus = 'loading' | 'signed-out' | 'signed-in' | 'unreachable';

type AuthState = {
  status: AuthStatus;
  user: User | null;
  /** True only when the session was ended by a 401. Cleared on the next sign-in. */
  sessionExpired: boolean;
  /** True when SecureStore could not be read at startup (the stored token was not cleared). */
  storageReadFailed: boolean;
};

export type AuthContextValue = AuthState & {
  /** Called by the login flow after a successful login. Does not call any endpoint. */
  signIn: (session: { token: string; user: User }) => Promise<void>;
  /** Revokes the session on the server (best effort), then always clears local credentials. */
  signOut: () => Promise<void>;
  /** Re-runs the startup restore from the `unreachable` state. */
  retry: () => Promise<void>;
  /**
   * Authenticated call (Authorization + X-Device-Id). Authenticated calls ONLY: a 401 here
   * ends the session. A 401 from login or register is a credential failure and must go
   * through `request()` directly, never through this function.
   */
  authRequest: <T>(path: string, options?: Omit<RequestOptions, 'auth'>) => Promise<T>;
};

const SIGNED_OUT: AuthState = {
  status: 'signed-out',
  user: null,
  sessionExpired: false,
  storageReadFailed: false,
};

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Owns the authentication state. The token is read from SecureStore when needed and is
 * never kept in React state. Nothing in this file logs.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ ...SIGNED_OUT, status: 'loading' });
  const mounted = useRef(true);
  // Bumped by every transition; an async step whose generation is stale must not write.
  const generation = useRef(0);
  const statusRef = useRef<AuthStatus>('loading');
  const expiring = useRef<Promise<void> | null>(null);

  const commit = useCallback((gen: number, next: AuthState) => {
    if (!mounted.current || gen !== generation.current) return false;
    statusRef.current = next.status;
    setState(next);
    return true;
  }, []);

  const restore = useCallback(async () => {
    const gen = ++generation.current;
    let token: string | null;
    let deviceId = '';
    try {
      token = await getSessionToken();
      if (token) deviceId = await getDeviceId();
    } catch {
      // Unreadable storage: signed out, but never clear what could not be read.
      commit(gen, { ...SIGNED_OUT, storageReadFailed: true });
      return;
    }
    if (!token) {
      commit(gen, SIGNED_OUT);
      return;
    }
    try {
      const user = await fetchCurrentUser({ token, deviceId });
      commit(gen, { ...SIGNED_OUT, status: 'signed-in', user });
    } catch (e) {
      if (gen !== generation.current) return;
      if (e instanceof ApiError && e.kind === 'unauthorized') {
        try {
          await clearSessionToken();
        } catch {
          // Still signed out; the next startup will see the 401 again.
        }
        commit(gen, { ...SIGNED_OUT, sessionExpired: true });
      } else {
        // Network, timeout, 5xx, 429, invalid response: keep the token.
        commit(gen, { ...SIGNED_OUT, status: 'unreachable' });
      }
    }
  }, [commit]);

  useEffect(() => {
    mounted.current = true;
    void restore();
    return () => {
      mounted.current = false;
    };
  }, [restore]);

  const retry = useCallback(async () => {
    if (statusRef.current !== 'unreachable') return;
    if (mounted.current) {
      statusRef.current = 'loading';
      setState((s) => ({ ...s, status: 'loading' }));
    }
    await restore();
  }, [restore]);

  const signIn = useCallback(
    async ({ token, user }: { token: string; user: User }) => {
      const gen = ++generation.current; // invalidates any restore still in flight
      try {
        await setSessionToken(token);
      } catch (e) {
        if (statusRef.current === 'loading') commit(gen, SIGNED_OUT);
        throw e;
      }
      commit(gen, { ...SIGNED_OUT, status: 'signed-in', user });
    },
    [commit],
  );

  const signOut = useCallback(async () => {
    const gen = ++generation.current;
    try {
      const token = await getSessionToken();
      if (token) {
        await revokeCurrentSession({ token, deviceId: await getDeviceId() });
      }
    } catch {
      // The server call failed or storage could not be read: local sign-out still happens.
    }
    if (gen === generation.current) {
      try {
        await clearSessionToken();
      } catch {
        // Nothing more can be done; the state below still signs the user out.
      }
    }
    commit(gen, SIGNED_OUT);
  }, [commit]);

  /** Mid-session 401. Idempotent: concurrent 401s share one transition. */
  const expireSession = useCallback(
    (usedToken: string): Promise<void> => {
      if (expiring.current) return expiring.current;
      if (statusRef.current === 'signed-out') return Promise.resolve();
      const run = (async () => {
        try {
          let current: string | null = null;
          try {
            current = await getSessionToken();
          } catch {
            return;
          }
          // Already cleared, or replaced by a newer sign-in: this 401 is stale.
          if (current !== usedToken) return;
          const gen = ++generation.current;
          try {
            await clearSessionToken();
          } catch {
            // Still signed out below.
          }
          commit(gen, { ...SIGNED_OUT, sessionExpired: true });
        } finally {
          expiring.current = null;
        }
      })();
      expiring.current = run;
      return run;
    },
    [commit],
  );

  const authRequest = useCallback(
    async <T,>(path: string, options: Omit<RequestOptions, 'auth'> = {}): Promise<T> => {
      const token = await getSessionToken();
      if (!token) throw new ApiError('unauthorized', 'Not signed in.');
      const deviceId = await getDeviceId();
      try {
        return await request<T>(path, { ...options, auth: { token, deviceId } });
      } catch (e) {
        if (e instanceof ApiError && e.kind === 'unauthorized') await expireSession(token);
        throw e;
      }
    },
    [expireSession],
  );

  const value = useMemo<AuthContextValue>(
    () => ({ ...state, signIn, signOut, retry, authRequest }),
    [state, signIn, signOut, retry, authRequest],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider.');
  return context;
}
