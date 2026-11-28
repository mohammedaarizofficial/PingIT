import { readApiConfig } from '../../config/env';
import i18n from '../../i18n';
import { ApiError } from './errors';

export const REQUEST_TIMEOUT_MS = 8000;

export type RequestAuth = { token: string; deviceId?: string };

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Serialised as JSON. Adds `Content-Type: application/json`. */
  body?: unknown;
  headers?: Record<string, string>;
  /** Adds `Authorization: Bearer <token>` and `X-Device-Id`. Support only: no token storage here. */
  auth?: RequestAuth;
};

function networkError(): ApiError {
  return new ApiError(
    'network',
    'Could not reach the backend. Check that it is running, that the phone and PC are on the same Wi-Fi, and the configured address.',
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const MAX_ERROR_BODY_BYTES = 16 * 1024;
const MAX_DETAIL_KEYS = 20;
const MAX_DETAIL_STRING_LENGTH = 200;
const MAX_CODE_LENGTH = 100;

/**
 * Keeps only own string keys whose values are arrays of strings (at most 20 keys,
 * each string at most 200 characters; longer strings are dropped). Everything else is
 * discarded. The values may echo user input: never log them, never put them in an error
 * message and never show them to the user. Use them only to map fields to inputs.
 */
function sanitizeDetails(details: unknown): Record<string, string[]> | undefined {
  if (!isPlainObject(details)) return undefined;
  const result: Record<string, string[]> = {};
  let count = 0;
  for (const key of Object.keys(details)) {
    if (count >= MAX_DETAIL_KEYS) break;
    const value = details[key];
    if (!Array.isArray(value)) continue;
    const strings = value.filter(
      (item): item is string => typeof item === 'string' && item.length <= MAX_DETAIL_STRING_LENGTH,
    );
    if (strings.length === 0) continue;
    Object.defineProperty(result, key, { value: strings, enumerable: true, writable: true, configurable: true });
    count += 1;
  }
  return count > 0 ? result : undefined;
}

/** Reads `{ error: { code, message, details } }`; the raw body and `message` are dropped. */
function parseEnvelope(body: unknown): { code?: string; details?: Record<string, string[]> } {
  if (!isPlainObject(body) || !isPlainObject(body.error)) return {};
  const { code, details } = body.error;
  return {
    code: typeof code === 'string' && code.length <= MAX_CODE_LENGTH ? code : undefined,
    details: sanitizeDetails(details),
  };
}

/**
 * Shared request core. `path` is appended to the configured origin
 * (for example `/api/health`). Resolves with the parsed JSON body
 * (`undefined` for 204). Never logs requests, responses, headers or bodies.
 */
export async function request<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  const config = readApiConfig();
  if (!config.ok) throw new ApiError('config', config.error);

  const { method = 'GET', body, headers: extraHeaders, auth } = options;

  // Header names are case-insensitive. Keys are tracked in lower case so a caller
  // cannot smuggle a second copy of a managed header past the ones set below.
  const managed = new Set(['accept', 'authorization', 'x-device-id', 'accept-language', 'content-type']);
  const merged = new Map<string, [name: string, value: string]>();
  merged.set('accept', ['Accept', 'application/json']);
  for (const [name, value] of Object.entries(extraHeaders ?? {})) {
    const key = name.toLowerCase();
    if (!managed.has(key)) merged.set(key, [name, value]);
  }
  // Active UI language, so the server can localise messages where supported.
  const language = i18n.resolvedLanguage ?? i18n.language;
  if (language) merged.set('accept-language', ['Accept-Language', language]);
  if (body !== undefined) merged.set('content-type', ['Content-Type', 'application/json']);
  if (auth) {
    merged.set('authorization', ['Authorization', `Bearer ${auth.token}`]);
    if (auth.deviceId) merged.set('x-device-id', ['X-Device-Id', auth.deviceId]);
  }
  const headers: Record<string, string> = Object.fromEntries(merged.values());

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  // The timeout stays armed while the body is read.
  const readJson = (response: Response): Promise<unknown> =>
    Promise.race([
      response.json() as Promise<unknown>,
      new Promise<never>((_, reject) => {
        if (controller.signal.aborted) {
          reject(new Error('aborted'));
          return;
        }
        controller.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
    ]);

  try {
    let response: Response;
    try {
      response = await fetch(`${config.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      throw networkError();
    }

    if (!response.ok) {
      let envelope: ReturnType<typeof parseEnvelope> = {};
      try {
        const length = Number(response.headers?.get?.('content-length'));
        if (Number.isFinite(length) && length > MAX_ERROR_BODY_BYTES) {
          throw new Error('error body too large');
        }
        envelope = parseEnvelope(await readJson(response));
      } catch {
        // Non-JSON error body: keep status only.
      }
      const message = `Backend responded with HTTP ${response.status}.`;
      const info = { status: response.status, ...envelope };
      if (response.status === 401) throw new ApiError('unauthorized', message, info);
      if (response.status === 429) {
        const retryAfter = response.headers?.get?.('retry-after')?.trim();
        const retryAfterSeconds = retryAfter && /^\d{1,9}$/.test(retryAfter) ? Number(retryAfter) : undefined;
        throw new ApiError('rate_limited', message, { ...info, retryAfterSeconds });
      }
      throw new ApiError('http', message, info);
    }

    if (response.status === 204) return undefined as T;

    try {
      return (await readJson(response)) as T;
    } catch {
      if (controller.signal.aborted) throw networkError();
      throw new ApiError('invalid_response', 'Backend returned invalid JSON.');
    }
  } finally {
    clearTimeout(timer);
  }
}
