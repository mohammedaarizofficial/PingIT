import { ApiError, request, type RequestAuth } from '../services/http';
import type { User } from '../types/api';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseUser(value: unknown): User | null {
  if (!isRecord(value)) return null;
  const { id, email, display_name, timezone, locale, reminder_device_id } = value;
  if (
    typeof id !== 'string' ||
    typeof email !== 'string' ||
    typeof display_name !== 'string' ||
    typeof timezone !== 'string' ||
    typeof locale !== 'string' ||
    !(typeof reminder_device_id === 'string' || reminder_device_id === null)
  ) {
    return null;
  }
  return { id, email, display_name, timezone, locale, reminder_device_id };
}

/** GET /api/v1/me -> `{ user }` (API_SPEC section 3). */
export async function fetchCurrentUser(auth: RequestAuth): Promise<User> {
  const body = await request<unknown>('/api/v1/me', { auth });
  const user = isRecord(body) ? parseUser(body.user) : null;
  if (!user) throw new ApiError('invalid_response', 'Backend returned an unexpected response.');
  return user;
}

/** DELETE /api/v1/auth/session: revokes the caller's current token (204). */
export async function revokeCurrentSession(auth: RequestAuth): Promise<void> {
  await request<void>('/api/v1/auth/session', { method: 'DELETE', auth });
}
