import type { WriteFailure } from '../../services/reminders';

/**
 * The message key shown for a failed account write. Each message is generic: it never carries a status
 * code, a response body or any other server internals. Codes without their own wording use the general
 * "could not be saved" message.
 */
type MessageKey = `reminders.writeError.${
  | 'due_time_required'
  | 'invalid_date'
  | 'conflict'
  | 'offline'
  | 'unauthorized'
  | 'unavailable'
  | 'validation'
  | 'not_found'
  | 'not_reversible'
  | 'not_synced'
  | 'unsupported_trigger'
  | 'failed'}`;

const KEYS: Record<WriteFailure, MessageKey> = {
  due_time_required: 'reminders.writeError.due_time_required',
  invalid_date: 'reminders.writeError.invalid_date',
  invalid_timezone: 'reminders.writeError.failed',
  conflict: 'reminders.writeError.conflict',
  offline: 'reminders.writeError.offline',
  unauthorized: 'reminders.writeError.unauthorized',
  unavailable: 'reminders.writeError.unavailable',
  validation: 'reminders.writeError.validation',
  not_found: 'reminders.writeError.not_found',
  not_reversible: 'reminders.writeError.not_reversible',
  not_synced: 'reminders.writeError.not_synced',
  unsupported_trigger: 'reminders.writeError.unsupported_trigger',
  invalid_response: 'reminders.writeError.failed',
  failed: 'reminders.writeError.failed',
};

export function writeFailureMessageKey(failure: WriteFailure): MessageKey {
  return KEYS[failure];
}
