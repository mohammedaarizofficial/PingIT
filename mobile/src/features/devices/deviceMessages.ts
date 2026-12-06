import type { TFunction } from 'i18next';

import { ApiError } from '../../services/http';

/**
 * Safe, translated text for a failed device request. Fixed strings only. A 404 is one message
 * whether the device was foreign, missing, revoked or malformed, so nothing reveals ownership.
 * A 401 never reaches here: `authRequest` ends the session, and the screens then show the guest
 * invitation.
 */
export function deviceErrorMessage(t: TFunction, error: unknown): string {
  if (error instanceof ApiError) {
    if (error.kind === 'network') return t('auth.errors.unreachable');
    if (error.kind === 'rate_limited') return t('devices.errors.rateLimited');
    if (error.status === 404) return t('devices.errors.notFound');
    if (error.status === 422) return t('devices.errors.validation');
    if (error.status === 503) return t('devices.errors.unavailable');
  }
  return t('auth.errors.generic');
}
