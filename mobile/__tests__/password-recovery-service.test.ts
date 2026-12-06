import { RecoveryError, requestPasswordReset, resetPassword } from '../src/auth/passwordRecovery';

const originalFetch = globalThis.fetch;
const TOKEN = 'abc-DEF_123-token-value-not-real-000000000000'; // placeholder, not a real token

type Init = RequestInit & { headers: Record<string, string> };
let fetchMock: jest.Mock;

function respond(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  fetchMock = jest.fn(async (_url: string, _init: Init) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    json: async () => body,
  }));
  globalThis.fetch = fetchMock as unknown as typeof fetch;
}
const sent = () => {
  const [url, init] = fetchMock.mock.calls[0] as [string, Init];
  return { url, init, body: JSON.parse(String(init.body)) };
};

async function failure(promise: Promise<unknown>): Promise<RecoveryError> {
  try {
    await promise;
  } catch (e) {
    return e as RecoveryError;
  }
  throw new Error('expected a RecoveryError');
}

describe('password recovery service', () => {
  let consoleSpies: jest.SpyInstance[];
  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_BASE_URL = 'http://192.168.1.20:4000';
    consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => jest.spyOn(console, m));
  });
  afterEach(() => {
    for (const spy of consoleSpies) {
      expect(spy).not.toHaveBeenCalled(); // nothing is logged, least of all a token or password
      spy.mockRestore();
    }
    globalThis.fetch = originalFetch;
  });

  describe('requestPasswordReset (POST /api/v1/auth/password/forgot)', () => {
    it('sends { email } to the forgot endpoint and resolves on 202', async () => {
      respond(202, { status: 'accepted' });
      await expect(requestPasswordReset('a@example.com')).resolves.toBeUndefined();
      const { url, init, body } = sent();
      expect(url).toBe('http://192.168.1.20:4000/api/v1/auth/password/forgot');
      expect(init.method).toBe('POST');
      expect(body).toEqual({ email: 'a@example.com' });
    });

    it('sends no authentication headers', async () => {
      respond(202, { status: 'accepted' });
      await requestPasswordReset('a@example.com');
      const { init } = sent();
      expect(init.headers.Authorization).toBeUndefined();
      expect(init.headers['X-Device-Id']).toBeUndefined();
    });

    it('maps 429 to rate_limited with the Retry-After seconds', async () => {
      respond(429, { error: { code: 'rate_limited' } }, { 'retry-after': '42' });
      const e = await failure(requestPasswordReset('a@example.com'));
      expect(e.reason).toBe('rate_limited');
      expect(e.retryAfterSeconds).toBe(42);
    });

    it('maps a 429 without Retry-After to rate_limited without a time', async () => {
      respond(429, { error: { code: 'rate_limited' } });
      const e = await failure(requestPasswordReset('a@example.com'));
      expect(e.reason).toBe('rate_limited');
      expect(e.retryAfterSeconds).toBeUndefined();
    });

    it('maps 503 to unavailable, with no detail', async () => {
      respond(503, { error: { code: 'service_unavailable', details: { email: ['x'] } } });
      expect((await failure(requestPasswordReset('a@example.com'))).reason).toBe('unavailable');
    });

    it('maps a network failure to unreachable', async () => {
      globalThis.fetch = jest.fn(async () => {
        throw new TypeError('offline');
      }) as unknown as typeof fetch;
      expect((await failure(requestPasswordReset('a@example.com'))).reason).toBe('unreachable');
    });

    it('maps a 422 to validation (field messages are never read)', async () => {
      respond(422, { error: { code: 'validation_failed', details: { email: ['is invalid'] } } });
      expect((await failure(requestPasswordReset('bad'))).reason).toBe('validation');
    });

    it('never exposes the server message or the email in the error', async () => {
      respond(422, { error: { code: 'validation_failed', message: 'secret server text', details: { email: ['is invalid'] } } });
      const e = await failure(requestPasswordReset('private@example.com'));
      expect(e.message).not.toContain('secret server text');
      expect(e.message).not.toContain('private@example.com');
    });
  });

  describe('resetPassword (POST /api/v1/auth/password/reset)', () => {
    it('sends { token, password } and resolves on 204', async () => {
      respond(204);
      await expect(resetPassword(TOKEN, 'a new long password')).resolves.toBeUndefined();
      const { url, init, body } = sent();
      expect(url).toBe('http://192.168.1.20:4000/api/v1/auth/password/reset');
      expect(init.method).toBe('POST');
      expect(body).toEqual({ token: TOKEN, password: 'a new long password' });
    });

    it('sends no authentication headers', async () => {
      respond(204);
      await resetPassword(TOKEN, 'a new long password');
      const { init } = sent();
      expect(init.headers.Authorization).toBeUndefined();
      expect(init.headers['X-Device-Id']).toBeUndefined();
    });

    it('maps a 422 under details.token to invalid_token', async () => {
      respond(422, { error: { code: 'validation_failed', details: { token: ['is invalid or has expired'] } } });
      expect((await failure(resetPassword(TOKEN, 'a new long password'))).reason).toBe('invalid_token');
    });

    it('maps a 422 under details.password to invalid_password', async () => {
      respond(422, { error: { code: 'validation_failed', details: { password: ['should be at least 12 character(s)'] } } });
      expect((await failure(resetPassword(TOKEN, 'short'))).reason).toBe('invalid_password');
    });

    it('maps 429 to rate_limited with Retry-After', async () => {
      respond(429, { error: { code: 'rate_limited' } }, { 'retry-after': '900' });
      const e = await failure(resetPassword(TOKEN, 'a new long password'));
      expect(e.reason).toBe('rate_limited');
      expect(e.retryAfterSeconds).toBe(900);
    });

    it('maps a network failure to unreachable', async () => {
      globalThis.fetch = jest.fn(async () => {
        throw new TypeError('offline');
      }) as unknown as typeof fetch;
      expect((await failure(resetPassword(TOKEN, 'a new long password'))).reason).toBe('unreachable');
    });

    it('never puts the token or the password in the error', async () => {
      respond(422, { error: { code: 'validation_failed', details: { token: ['is invalid or has expired'] } } });
      const e = await failure(resetPassword(TOKEN, 'a new long password'));
      expect(e.message).not.toContain(TOKEN);
      expect(e.message).not.toContain('a new long password');
    });

    it('maps an unexpected status to unknown', async () => {
      respond(500, { error: { code: 'internal_error' } });
      expect((await failure(resetPassword(TOKEN, 'a new long password'))).reason).toBe('unknown');
    });
  });
});
