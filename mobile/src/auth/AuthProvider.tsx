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
import { PendingAccountMismatchError } from './authErrors';
import { getDeviceId } from './deviceId';
import {
  clearLogoutPending,
  clearLogoutPendingUserId,
  clearSessionToken,
  getLogoutPending,
  getLogoutPendingUserId,
  getSessionToken,
  setLogoutPending,
  setLogoutPendingUserId,
  setSessionToken,
} from './tokenStore';

export { PendingAccountMismatchError };

/**
 * - `logout-pending`: the user asked to sign out, but the server has not confirmed it. The previous
 *   account is hidden and its token is kept. Only the pending account can recover (see `signIn`).
 */
export type AuthStatus = 'loading' | 'signed-out' | 'signed-in' | 'unreachable' | 'logout-pending';

type AuthState = {
  status: AuthStatus;
  user: User | null;
  /** True only when the session was ended by a 401. Cleared on the next sign-in. */
  sessionExpired: boolean;
  /** True when SecureStore could not be read at startup (the stored token was not cleared). */
  storageReadFailed: boolean;
  /** True in `logout-pending` once an attempt has failed. False while the first attempt runs. */
  logoutFailed: boolean;
  /**
   * In `logout-pending`: the id of the account whose sign-out is pending, or null when it is unknown.
   * Null means recovery is refused. An identifier only, never proof of authentication.
   */
  pendingUserId: string | null;
};

export type AuthContextValue = AuthState & {
  /**
   * Stores a session from a successful login. Refused for another account while logout is pending.
   * While pending, only the pending account can recover: its `user.id` must match. A mismatch
   * revokes the new token, stores nothing and throws `PendingAccountMismatchError`.
   */
  signIn: (session: { token: string; user: User }) => Promise<void>;
  /**
   * Revokes the session on the server. Local credentials are cleared only after the server returns
   * 204. Any other outcome leaves the app in `logout-pending`. Calling it again while a logout is
   * running joins that logout, so there is never more than one request. Also used as the retry.
   */
  signOut: () => Promise<void>;
  /** Re-runs the startup restore from the `unreachable` state. */
  retry: () => Promise<void>;
  /**
   * Replaces the signed-in user with one the server has just returned (for example after a
   * reminder-device change). Does nothing unless a user is signed in. No request is made.
   */
  applyUser: (user: User) => void;
  /**
   * Authenticated call (Authorization + X-Device-Id). Authenticated calls ONLY: a 401 here
   * ends the session. A 401 from login or register is a credential failure and must go
   * through `request()` directly, never through this function. Fails without a request while
   * logout is pending.
   */
  authRequest: <T>(path: string, options?: Omit<RequestOptions, 'auth'>) => Promise<T>;
};

const SIGNED_OUT: AuthState = {
  status: 'signed-out',
  user: null,
  sessionExpired: false,
  storageReadFailed: false,
  logoutFailed: false,
  pendingUserId: null,
};

function pendingState(pendingUserId: string | null, logoutFailed: boolean): AuthState {
  return { ...SIGNED_OUT, status: 'logout-pending', pendingUserId, logoutFailed };
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Best-effort cleanup. Callers decide whether a failure changes the outcome. */
async function tryStorage(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch {
    // Ignored on purpose: see each caller.
  }
}

/** True when the write succeeded. Used where a failed write must stop the next step. */
async function writeOk(action: () => Promise<void>): Promise<boolean> {
  try {
    await action();
    return true;
  } catch {
    return false;
  }
}

/**
 * Sends a token the app will not keep (a login that is not the pending account). The session is
 * ended on the server. If that fails, the token is still discarded and nothing is stored.
 */
async function revokeUnaccepted(token: string): Promise<void> {
  try {
    await revokeCurrentSession({ token, deviceId: await getDeviceId() });
  } catch {
    // The session may survive. Nothing is stored or logged; see the report for this residual risk.
  }
}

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
  const logoutInFlight = useRef<Promise<void> | null>(null);
  const recoveryInFlight = useRef(false);
  // The signed-in user id, or the pending user id while pending. Used when a logout starts.
  const identityRef = useRef<string | null>(null);
  // Credential writes (sign-in, logout clears) run one at a time, so they cannot interleave.
  const credentialQueue = useRef<Promise<unknown>>(Promise.resolve());

  const serialized = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const run = credentialQueue.current.then(task, task);
    credentialQueue.current = run.catch(() => undefined);
    return run;
  }, []);

  const commit = useCallback((gen: number, next: AuthState) => {
    if (!mounted.current || gen !== generation.current) return false;
    statusRef.current = next.status;
    identityRef.current = next.user?.id ?? next.pendingUserId;
    setState(next);
    return true;
  }, []);

  const restore = useCallback(async () => {
    const gen = ++generation.current;
    let token: string | null;
    try {
      token = await getSessionToken();
    } catch {
      // Unreadable storage: signed out, but never clear what could not be read.
      commit(gen, { ...SIGNED_OUT, storageReadFailed: true });
      return;
    }

    if (!token) {
      // Nothing to release. Leftover pending data cannot mean anything without a token.
      if (await getLogoutPendingSafe()) {
        await tryStorage(clearLogoutPending);
        await tryStorage(clearLogoutPendingUserId);
      }
      commit(gen, SIGNED_OUT);
      return;
    }

    // Fail closed: an unreadable marker counts as pending. A missing or invalid identity keeps
    // recovery refused, while retry still works.
    if (await getLogoutPendingSafe(true)) {
      commit(gen, pendingState(await readPendingUserIdSafe(), true));
      return;
    }

    let deviceId: string;
    try {
      deviceId = await getDeviceId();
    } catch {
      commit(gen, { ...SIGNED_OUT, storageReadFailed: true });
      return;
    }

    try {
      const user = await fetchCurrentUser({ token, deviceId });
      commit(gen, { ...SIGNED_OUT, status: 'signed-in', user });
    } catch (e) {
      if (gen !== generation.current) return;
      if (e instanceof ApiError && e.kind === 'unauthorized') {
        await tryStorage(clearSessionToken);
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

  /** Recovery: the pending account signed in again. Replaces the token and clears the pending data. */
  const recoverPending = useCallback(
    async (token: string, user: User, pendingId: string): Promise<void> => {
      recoveryInFlight.current = true;
      const gen = ++generation.current; // a logout that started earlier is now stale
      try {
        await serialized(async () => {
          try {
            await setSessionToken(token);
          } catch (e) {
            // Nothing was stored. The pending state is kept.
            commit(gen, pendingState(pendingId, true));
            throw e;
          }
          // The token is stored first. A failed clear fails closed on the next start.
          await tryStorage(clearLogoutPending);
          await tryStorage(clearLogoutPendingUserId);
          commit(gen, { ...SIGNED_OUT, status: 'signed-in', user });
        });
      } finally {
        recoveryInFlight.current = false;
      }
    },
    [commit, serialized],
  );

  const signIn = useCallback(
    async ({ token, user }: { token: string; user: User }) => {
      if (statusRef.current === 'logout-pending') {
        const pendingId = identityRef.current;
        // Recovery is for the pending account only. A missing identity fails closed.
        if (pendingId === null || pendingId !== user.id) {
          await revokeUnaccepted(token);
          throw new PendingAccountMismatchError();
        }
        await recoverPending(token, user, pendingId);
        return;
      }
      const gen = ++generation.current; // invalidates any restore still in flight
      try {
        await serialized(() => setSessionToken(token));
      } catch (e) {
        if (statusRef.current === 'loading') commit(gen, SIGNED_OUT);
        throw e;
      }
      commit(gen, { ...SIGNED_OUT, status: 'signed-in', user });
    },
    [commit, recoverPending, serialized],
  );

  /** Clears local credentials after the server has confirmed the logout (204). */
  const finishLogout = useCallback(
    (gen: number): Promise<void> =>
      serialized(async () => {
        // A recovery sign-in that started meanwhile owns the credentials: change nothing.
        if (gen !== generation.current) return;
        await tryStorage(clearSessionToken);
        await tryStorage(clearLogoutPending);
        await tryStorage(clearLogoutPendingUserId);
        commit(gen, SIGNED_OUT);
      }),
    [commit, serialized],
  );

  /**
   * One logout attempt. Order: hide the account, persist the marker, persist the identity, then
   * send the request. Only a 204 clears anything. Every other outcome keeps the token and the
   * pending data, so a retry or a recovery login can still release the device.
   */
  const performLogout = useCallback(async (): Promise<void> => {
    const gen = ++generation.current;
    const userId = identityRef.current;
    commit(gen, pendingState(userId, false));

    // The marker comes first. If it cannot be written, no request is sent.
    if (!(await writeOk(setLogoutPending))) {
      commit(gen, pendingState(userId, true));
      return;
    }
    // The identity comes second. A partial write leaves the marker without an identity, which
    // fails closed (recovery refused, retry allowed).
    let pendingId = userId;
    if (userId !== null && !(await writeOk(() => setLogoutPendingUserId(userId)))) {
      pendingId = null;
      commit(gen, pendingState(null, true));
    }

    let token: string | null;
    let deviceId = '';
    try {
      token = await getSessionToken();
      deviceId = token ? await getDeviceId() : '';
    } catch {
      commit(gen, pendingState(pendingId, true));
      return;
    }

    if (!token) {
      // No session to release on the server.
      await finishLogout(gen);
      return;
    }

    try {
      await revokeCurrentSession({ token, deviceId });
    } catch {
      // Not confirmed: network, timeout, 5xx, 429, or 401. A 401 does not prove the ownership was
      // released, so the token and the pending data are kept.
      commit(gen, pendingState(pendingId, true));
      return;
    }

    await finishLogout(gen);
  }, [commit, finishLogout]);

  const signOut = useCallback((): Promise<void> => {
    // A recovery sign-in owns the transition while it runs.
    if (recoveryInFlight.current) return Promise.resolve();
    if (logoutInFlight.current) return logoutInFlight.current;
    if (statusRef.current === 'signed-out') return Promise.resolve();
    const run = performLogout().finally(() => {
      logoutInFlight.current = null;
    });
    logoutInFlight.current = run;
    return run;
  }, [performLogout]);

  /** Mid-session 401. Idempotent: concurrent 401s share one transition. */
  const expireSession = useCallback(
    (usedToken: string): Promise<void> => {
      if (expiring.current) return expiring.current;
      if (statusRef.current === 'signed-out' || statusRef.current === 'logout-pending') {
        return Promise.resolve();
      }
      const run = (async () => {
        try {
          let current: string | null = null;
          try {
            current = await getSessionToken();
          } catch {
            return;
          }
          // Already cleared, replaced by a newer sign-in, or a logout started: this 401 is stale.
          if (current !== usedToken || statusRef.current === 'logout-pending') return;
          const gen = ++generation.current;
          await tryStorage(clearSessionToken);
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
      if (statusRef.current === 'logout-pending') throw new ApiError('unauthorized', 'Not signed in.');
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

  const applyUser = useCallback((user: User) => {
    setState((current) => (current.status === 'signed-in' ? { ...current, user } : current));
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ ...state, signIn, signOut, retry, applyUser, authRequest }),
    [state, signIn, signOut, retry, applyUser, authRequest],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * Reads the logout marker. With `failClosed`, an unreadable marker counts as set; otherwise it
 * counts as not set (used only where there is no token to protect).
 */
async function getLogoutPendingSafe(failClosed = false): Promise<boolean> {
  try {
    return await getLogoutPending();
  } catch {
    return failClosed;
  }
}

/** The pending account id, or null when it is missing, invalid or unreadable (recovery is refused). */
async function readPendingUserIdSafe(): Promise<string | null> {
  try {
    return await getLogoutPendingUserId();
  } catch {
    return null;
  }
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider.');
  return context;
}
