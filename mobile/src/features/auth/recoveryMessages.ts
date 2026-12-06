import type { TFunction } from 'i18next';

import { RecoveryError } from '../../auth/passwordRecovery';

/**
 * Safe, translated text for a failed password-recovery request. Fixed strings only: no server
 * text, no field message and no token. Any unexpected error gets the generic message.
 */
export function recoveryErrorMessage(t: TFunction, error: unknown): string {
  if (!(error instanceof RecoveryError)) return t('auth.errors.generic');
  switch (error.reason) {
    case 'rate_limited':
      return error.retryAfterSeconds !== undefined
        ? t('auth.errors.recoveryRateLimited', { seconds: error.retryAfterSeconds })
        : t('auth.errors.recoveryRateLimitedNoTime');
    case 'unreachable':
      return t('auth.errors.unreachable');
    case 'unavailable':
      return t('auth.errors.recoveryUnavailable');
    case 'invalid_token':
      return t('auth.errors.resetInvalidToken');
    case 'invalid_password':
      return t('auth.errors.resetPassword');
    case 'validation':
      return t('auth.errors.validation');
    default:
      return t('auth.errors.generic');
  }
}
