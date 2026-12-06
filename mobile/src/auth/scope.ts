import type { AuthStatus } from './AuthProvider';

/**
 * The local data scope for an auth state, used for reminders and notifications. `guest` for the
 * signed-out list, the user id for a signed-in account, and null while a logout is pending (nothing is
 * shown or scheduled). `undefined` means keep the previous scope, used while the session is loading or
 * unreachable, so a slow network neither hides reminders nor cancels notifications.
 */
export function scopeFor(status: AuthStatus, userId: string | undefined): string | null | undefined {
  if (status === 'signed-in') return userId ?? null;
  if (status === 'signed-out') return 'guest';
  if (status === 'logout-pending') return null;
  return undefined;
}
