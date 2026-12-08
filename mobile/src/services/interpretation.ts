import { parseInstant } from '../sync/mapping';

import { ApiError } from './http';
import type { ReminderRequest } from './reminders';

/**
 * Typed-text AI interpretation for signed-in users (backend `ReminderController`-neighbouring
 * `InterpretationController`).
 *
 * Contract (verified against the backend implementation):
 * - POST /api/v1/reminders/interpret  body {text, timezone?}  -> 200 {interpretation}
 * - `interpretation` always has all seven fields: status ("ready" | "needs_clarification"), task (string
 *   | null), trigger_type ("time" | "location" | null), scheduled_at (UTC ISO 8601 | null),
 *   place_categories (string[]), radius_m (integer | null), clarification_question (string | null).
 * - Errors: 401 unauthorized, 422 validation_failed, 429 rate_limited (Retry-After), 503
 *   service_unavailable, all with the shared `{error: {code, message, details}}` envelope.
 *
 * Authentication (bearer token and X-Device-Id) is added by the `request` function the caller passes in.
 * This module never reads or stores either value, and never logs the text sent or the response.
 */

export type InterpretationTriggerType = 'time' | 'location';

export type ReadyInterpretation = {
  status: 'ready';
  task: string;
  triggerType: InterpretationTriggerType | null;
  /** UTC instant with an explicit offset, or null. */
  scheduledAt: string | null;
  placeCategories: string[];
  radiusM: number | null;
};

export type ClarificationInterpretation = {
  status: 'needs_clarification';
  clarificationQuestion: string;
};

export type Interpretation = ReadyInterpretation | ClarificationInterpretation;

export type InterpretFailure =
  | 'offline'
  | 'unauthorized'
  | 'validation'
  | 'rate_limited'
  | 'unavailable'
  | 'invalid_response'
  | 'failed';

export type InterpretResult = { ok: true; value: Interpretation } | { ok: false; failure: InterpretFailure };

const MAX_QUESTION_LENGTH = 500;
const MAX_TASK_LENGTH = 500;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(): InterpretResult {
  return { ok: false, failure: 'invalid_response' };
}

/** Maps a thrown request error to the failure reason shown to the user. */
export function interpretFailureOf(error: unknown): InterpretFailure {
  if (!(error instanceof ApiError)) return 'failed';
  if (error.kind === 'unauthorized') return 'unauthorized';
  if (error.kind === 'network') return 'offline';
  if (error.kind === 'rate_limited') return 'rate_limited';
  if (error.kind === 'http') {
    if (error.status === 422) return 'validation';
    if (error.status === 503) return 'unavailable';
  }
  if (error.kind === 'invalid_response') return 'invalid_response';
  return 'failed';
}

/** Validates the `interpretation` object strictly. Any missing or inconsistent field is `invalid_response`. */
export function parseInterpretation(body: unknown): InterpretResult {
  if (!isRecord(body) || !isRecord(body.interpretation)) return invalid();
  const raw = body.interpretation;

  const status = raw.status;
  const task = raw.task;
  const triggerType = raw.trigger_type;
  const scheduledAt = raw.scheduled_at;
  const placeCategories = raw.place_categories;
  const radiusM = raw.radius_m;
  const question = raw.clarification_question;

  if (status === 'needs_clarification') {
    // A clarification never carries a task, and always carries exactly one question.
    if (typeof question !== 'string' || question.trim() === '' || question.length > MAX_QUESTION_LENGTH) {
      return invalid();
    }
    return { ok: true, value: { status, clarificationQuestion: question } };
  }

  if (status !== 'ready') return invalid();
  if (question !== null) return invalid();
  if (typeof task !== 'string' || task.trim() === '' || task.length > MAX_TASK_LENGTH) return invalid();
  if (triggerType !== 'time' && triggerType !== 'location' && triggerType !== null) return invalid();
  if (scheduledAt !== null && parseInstant(scheduledAt) === null) return invalid();
  if (!Array.isArray(placeCategories) || !placeCategories.every((c) => typeof c === 'string')) return invalid();
  if (radiusM !== null && (typeof radiusM !== 'number' || !Number.isSafeInteger(radiusM) || radiusM < 0)) {
    return invalid();
  }

  return {
    ok: true,
    value: {
      status,
      task,
      triggerType,
      scheduledAt: scheduledAt as string | null,
      placeCategories: [...placeCategories],
      radiusM: radiusM as number | null,
    },
  };
}

/**
 * Sends typed text for interpretation. Only `text` and the optional IANA `timezone` are sent. The
 * request is never retried here: the caller shows the failure and the user decides what to do next.
 */
export async function interpretReminderText(
  request: ReminderRequest,
  { text, timezone }: { text: string; timezone?: string },
): Promise<InterpretResult> {
  const body: { text: string; timezone?: string } = { text };
  if (timezone) body.timezone = timezone;
  try {
    const response = await request<unknown>('/api/v1/reminders/interpret', { method: 'POST', body });
    return parseInterpretation(response);
  } catch (error) {
    return { ok: false, failure: interpretFailureOf(error) };
  }
}

/**
 * The text for a clarification round, in the form the backend prompt reads: the original request, then one
 * `Answer:` line per accepted answer, in order. The backend treats them together as one request
 * (`interpretation/prompt.ex`: "one or more Answer parts").
 */
export function clarificationRequestText(original: string, answers: readonly string[]): string {
  return [`Original: ${original}`, ...answers.map((answer) => `Answer: ${answer}`)].join('\n');
}
