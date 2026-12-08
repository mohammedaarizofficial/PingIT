import type { InterpretFailure } from '../../services/interpretation';

/**
 * The message key shown when AI interpretation fails. Messages are generic: no status code, no
 * response body and no provider detail reaches the user.
 */
export type InterpretMessageKey = `record.ai.error.${
  | 'offline'
  | 'unauthorized'
  | 'validation'
  | 'rateLimited'
  | 'unavailable'
  | 'invalidResponse'
  | 'failed'}`;

const KEYS: Record<InterpretFailure, InterpretMessageKey> = {
  offline: 'record.ai.error.offline',
  unauthorized: 'record.ai.error.unauthorized',
  validation: 'record.ai.error.validation',
  rate_limited: 'record.ai.error.rateLimited',
  unavailable: 'record.ai.error.unavailable',
  invalid_response: 'record.ai.error.invalidResponse',
  failed: 'record.ai.error.failed',
};

export function interpretFailureMessageKey(failure: InterpretFailure): InterpretMessageKey {
  return KEYS[failure];
}
