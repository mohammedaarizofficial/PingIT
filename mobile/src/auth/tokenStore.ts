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
