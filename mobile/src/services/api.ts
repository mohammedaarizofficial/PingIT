import { readApiConfig } from '../config/env';
import type { HealthResponse } from '../types/api';

export class ApiError extends Error {
  constructor(
    public readonly kind: 'config' | 'network' | 'http' | 'invalid_response',
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const REQUEST_TIMEOUT_MS = 8000;

function networkError(): ApiError {
  return new ApiError(
    'network',
    'Could not reach the backend. Check that it is running, that the phone and PC are on the same Wi-Fi, and the configured address.',
  );
}

/** GET {origin}/api/health */
export async function getHealth(): Promise<HealthResponse> {
  const config = readApiConfig();
  if (!config.ok) throw new ApiError('config', config.error);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let body: unknown;
  try {
    let response: Response;
    try {
      response = await fetch(`${config.baseUrl}/api/health`, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
    } catch {
      throw networkError();
    }

    if (!response.ok) {
      throw new ApiError('http', `Backend responded with HTTP ${response.status}.`);
    }

    try {
      // The timeout stays armed while the body is read.
      body = await Promise.race([
        response.json() as Promise<unknown>,
        new Promise<never>((_, reject) => {
          controller.signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
      ]);
    } catch {
      if (controller.signal.aborted) throw networkError();
      throw new ApiError('invalid_response', 'Backend returned invalid JSON.');
    }
  } finally {
    clearTimeout(timer);
  }

  if (
    typeof body !== 'object' ||
    body === null ||
    (body as { status?: unknown }).status !== 'ok' ||
    typeof (body as { service?: unknown }).service !== 'string'
  ) {
    throw new ApiError('invalid_response', 'Backend returned an unexpected response.');
  }
  const { status, service } = body as HealthResponse;
  return { status, service };
}
