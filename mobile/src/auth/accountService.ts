import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { ApiError, request } from '../services/http';
import type { User } from '../types/api';
import { parseUser } from './authApi';
import { getDeviceId } from './deviceId';
import { genericDeviceModel } from './deviceInfo';

/**
 * Account service: register and login against the backend (API_SPEC section 2).
 *
 * - Both go through `request()` directly, NOT `authRequest`: a 401 from login is a credential
 *   failure, never a session expiry, and must not touch the stored session.
 * - Login sends the persisted device id (SecureStore, created once). The caller then calls
 *   `useAuth().signIn({ token, user })`, which stores the token. Register stores nothing and
 *   never signs the user in.
 * - Failures become `AccountError` with a safe `reason`. No server text, token or password is
 *   ever kept in the error.
 */
export type AccountErrorReason =
  | 'invalid_credentials'
  | 'validation'
  | 'rate_limited'
  | 'unreachable'
  | 'unknown';

export class AccountError extends Error {
  constructor(
    public readonly reason: AccountErrorReason,
    public readonly retryAfterSeconds?: number,
  ) {
    super(`Account request failed: ${reason}.`);
    this.name = 'AccountError';
  }
}

export type LoginInput = { email: string; password: string };
export type RegisterInput = { displayName: string; email: string; password: string };
/** `expires_at` is returned by the server but the app does not use it. */
export type LoginResult = { token: string; user: User };

function toAccountError(error: unknown): AccountError {
  if (error instanceof AccountError) return error;
  if (error instanceof ApiError) {
    if (error.kind === 'unauthorized') return new AccountError('invalid_credentials');
    if (error.kind === 'rate_limited') return new AccountError('rate_limited', error.retryAfterSeconds);
    if (error.kind === 'network') return new AccountError('unreachable');
    if (error.kind === 'http' && error.status === 422) return new AccountError('validation');
  }
  return new AccountError('unknown');
}

/** The device time zone (IANA name), falling back to UTC. */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

async function deviceInfo() {
  return {
    id: await getDeviceId(),
    platform: Platform.OS,
    app_version: Constants.expoConfig?.version || 'unknown',
    os_version: String(Platform.Version),
    model: genericDeviceModel(),
  };
}

/** POST /api/v1/auth/login -> `{ token, expires_at, user }`. */
export async function login({ email, password }: LoginInput): Promise<LoginResult> {
  try {
    const device = await deviceInfo();
    const body = await request<unknown>('/api/v1/auth/login', {
      method: 'POST',
      body: { email, password, device },
    });
    const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : null;
    const user = record ? parseUser(record.user) : null;
    if (!record || typeof record.token !== 'string' || record.token === '' || !user) {
      throw new ApiError('invalid_response', 'Backend returned an unexpected response.');
    }
    return { token: record.token, user };
  } catch (error) {
    throw toAccountError(error);
  }
}

/** POST /api/v1/auth/register -> 202. Resolves without signing in; no token is stored. */
export async function register({ displayName, email, password }: RegisterInput): Promise<void> {
  try {
    await request<unknown>('/api/v1/auth/register', {
      method: 'POST',
      body: {
        email,
        password,
        display_name: displayName,
        timezone: deviceTimeZone(),
        locale: 'en',
      },
    });
  } catch (error) {
    throw toAccountError(error);
  }
}
