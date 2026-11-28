import { ApiError, request } from '../src/services/http';

const originalFetch = globalThis.fetch;
const TOKEN = 'secret-token-value-123';
const DEVICE = '3f0c7a52-5c5e-4d3a-9b1e-0a1b2c3d4e5f';

function respond(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  globalThis.fetch = jest.fn(async () => ({
    ok: false,
    status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    json: async () => body,
  })) as unknown as typeof fetch;
}

describe('request core status mapping', () => {
  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_BASE_URL = 'http://192.168.1.20:4000';
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
  });

  it('maps 401 to unauthorized with status and code', async () => {
    respond(401, { error: { code: 'unauthorized', message: 'server text' } });
    const err = await request('/api/v1/me', { auth: { token: TOKEN, deviceId: DEVICE } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ kind: 'unauthorized', status: 401, code: 'unauthorized' });
    expect((err as Error).message).not.toContain('server text');
  });

  it('maps 429 with an integer Retry-After', async () => {
    respond(429, { error: { code: 'rate_limited' } }, { 'retry-after': '30' });
    await expect(request('/api/v1/x')).rejects.toMatchObject({
      kind: 'rate_limited',
      status: 429,
      retryAfterSeconds: 30,
    });
  });

  it.each([[undefined], ['soon'], ['-5'], ['1.5'], ['Wed, 21 Oct 2026 07:28:00 GMT']])(
    'leaves retryAfterSeconds undefined for %j',
    async (value) => {
      respond(429, {}, value === undefined ? {} : { 'retry-after': value });
      const err = (await request('/api/v1/x').catch((e: unknown) => e)) as ApiError;
      expect(err).toMatchObject({ kind: 'rate_limited', status: 429 });
      expect(err.retryAfterSeconds).toBeUndefined();
    },
  );

  it('keeps 422 as http and other statuses as http', async () => {
    respond(422, { error: { code: 'validation_failed', details: { email: ['bad'] } } });
    await expect(request('/api/v1/x')).rejects.toMatchObject({ kind: 'http', status: 422, details: { email: ['bad'] } });
    respond(503);
    await expect(request('/api/v1/x')).rejects.toMatchObject({ kind: 'http', status: 503 });
  });

  it.each([401, 429, 422, 500])('never exposes the token or device id for HTTP %i', async (status) => {
    respond(status, { error: { code: 'x', message: `${TOKEN} ${DEVICE}` } }, { 'retry-after': '5' });
    const err = (await request('/api/v1/x', { auth: { token: TOKEN, deviceId: DEVICE } }).catch(
      (e: unknown) => e,
    )) as ApiError;
    for (const text of [err.message, JSON.stringify(err), String(err.stack ?? '')]) {
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain(DEVICE);
    }
  });
});
