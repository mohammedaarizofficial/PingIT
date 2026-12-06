import type { TFunction } from 'i18next';

import { AccountError } from '../../auth/accountService';

/** Safe, translated text for a failed register or login. Never contains server text or credentials. */
export function accountErrorMessage(t: TFunction, error: unknown): string {
  if (!(error instanceof AccountError)) return t('auth.errors.generic');
  switch (error.reason) {
    case 'invalid_credentials':
      return t('auth.errors.invalidCredentials');
    case 'validation':
      return t('auth.errors.validation');
    case 'rate_limited':
      return error.retryAfterSeconds !== undefined
        ? t('auth.errors.rateLimited', { seconds: error.retryAfterSeconds })
        : t('auth.errors.rateLimitedNoTime');
    case 'unreachable':
      return t('auth.errors.unreachable');
    default:
      return t('auth.errors.generic');
  }
}
