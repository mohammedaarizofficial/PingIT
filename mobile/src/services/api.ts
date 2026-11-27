import type { HealthResponse } from '../types/api';
import { ApiError, request } from './http';

export { ApiError };

/** GET {origin}/api/health */
export async function getHealth(): Promise<HealthResponse> {
  const body = await request<unknown>('/api/health');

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
