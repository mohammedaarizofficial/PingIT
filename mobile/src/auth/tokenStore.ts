import { deleteSecure, readSecure, writeSecure } from './secureStorage';

const TOKEN_KEY = 'pingit.session_token';

/** The session token lives only in SecureStore, under this key, and nothing else does. */
export async function getSessionToken(): Promise<string | null> {
  const value = await readSecure(TOKEN_KEY);
  return value ? value : null;
}

export async function setSessionToken(token: string): Promise<void> {
  if (typeof token !== 'string' || token.trim() === '') {
    throw new Error('A session token must not be empty.');
  }
  await writeSecure(TOKEN_KEY, token);
}

export async function clearSessionToken(): Promise<void> {
  await deleteSecure(TOKEN_KEY);
}

const LOGOUT_PENDING_KEY = 'pingit.logout_pending';

/**
 * Marker, not a secret: a remote logout was requested and has not been confirmed by the server.
 * It lets a restart keep the previous account hidden and keep the token for the retry.
 */
export async function getLogoutPending(): Promise<boolean> {
  return (await readSecure(LOGOUT_PENDING_KEY)) === '1';
}

export async function setLogoutPending(): Promise<void> {
  await writeSecure(LOGOUT_PENDING_KEY, '1');
}

export async function clearLogoutPending(): Promise<void> {
  await deleteSecure(LOGOUT_PENDING_KEY);
}

const LOGOUT_PENDING_USER_KEY = 'pingit.logout_pending_user';
const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The account whose logout is pending. An identifier, never a credential: it is compared with the
 * `user.id` of a recovery login and proves nothing by itself. A value that is not a UUID is
 * treated as missing, so the caller fails closed.
 */
export async function getLogoutPendingUserId(): Promise<string | null> {
  const value = await readSecure(LOGOUT_PENDING_USER_KEY);
  return value && USER_ID.test(value) ? value : null;
}

export async function setLogoutPendingUserId(userId: string): Promise<void> {
  if (!USER_ID.test(userId)) throw new Error('A pending user id must be a UUID.');
  await writeSecure(LOGOUT_PENDING_USER_KEY, userId);
}

export async function clearLogoutPendingUserId(): Promise<void> {
  await deleteSecure(LOGOUT_PENDING_USER_KEY);
}
