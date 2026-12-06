import { ApiError, request } from '../services/http';

/**
 * Password recovery (Module 1 slice B), API_SPEC section 2 and the backend contract:
 *
 * - POST /api/v1/auth/password/forgot  { email }                 -> 202 { status: "accepted" }
 *   Same response for known and unknown emails. 422 for a malformed email, 429 with Retry-After,
 *   503 when the mail service is not configured or the request cannot be queued.
 * - POST /api/v1/auth/password/reset   { token, password }       -> 204 (no body)
 *   422 under `details.token` for any unusable token (invalid, expired, used or revoked, all the
 *   same message), 422 under `details.password` for a password that fails the policy, 429 with
 *   Retry-After.
 *
 * Both calls are unauthenticated: no bearer token and no X-Device-Id are sent. Failures become a
 * `RecoveryError` with a fixed reason. Server text, field messages and tokens never leave this
 * module, so no screen can show them or log them.
 */

export type RecoveryErrorReason =
  | 'rate_limited'
  | 'unreachable'
  | 'unavailable'
  | 'invalid_token'
  | 'invalid_password'
  | 'validation'
  | 'unknown';

export class RecoveryError extends Error {
  constructor(
    public readonly reason: RecoveryErrorReason,
    public readonly retryAfterSeconds?: number,
  ) {
    super(`Password recovery failed: ${reason}.`);
    this.name = 'RecoveryError';
  }
}

function toRecoveryError(error: unknown): RecoveryError {
  if (error instanceof RecoveryError) return error;
  if (error instanceof ApiError) {
    if (error.kind === 'rate_limited') return new RecoveryError('rate_limited', error.retryAfterSeconds);
    if (error.kind === 'network') return new RecoveryError('unreachable');
    if (error.status === 503) return new RecoveryError('unavailable');
    if (error.kind === 'http' && error.status === 422) {
      // Field keys only. The messages are never read or shown.
      if (error.details?.token) return new RecoveryError('invalid_token');
      if (error.details?.password) return new RecoveryError('invalid_password');
      return new RecoveryError('validation');
    }
  }
  return new RecoveryError('unknown');
}

/**
 * Asks the server to send a reset email. Resolves the same way for known and unknown emails;
 * the caller must show one neutral message for both.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  try {
    await request<unknown>('/api/v1/auth/password/forgot', { method: 'POST', body: { email } });
  } catch (error) {
    throw toRecoveryError(error);
  }
}

/** Sets the new password with the emailed token. Resolves on 204. Revokes every session. */
export async function resetPassword(token: string, password: string): Promise<void> {
  try {
    await request<void>('/api/v1/auth/password/reset', { method: 'POST', body: { token, password } });
  } catch (error) {
    throw toRecoveryError(error);
  }
}
