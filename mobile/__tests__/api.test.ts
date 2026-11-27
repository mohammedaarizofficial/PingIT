import { ApiError, getHealth } from '../src/services/api';

const originalFetch = globalThis.fetch;

function mockFetch(impl: () => Promise<unknown>) {
  const fn = jest.fn(impl);
  globalThis.fetch = fn as unknown as typeof fetch;
  return fn;
}

function jsonResponse(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

describe('getHealth', () => {
  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_BASE_URL = 'http://192.168.1.20:4000/';
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
  });

  it('calls {origin}/api/health and returns the body', async () => {
    const fetchMock = mockFetch(async () => jsonResponse({ status: 'ok', service: 'PingIT' }));
    await expect(getHealth()).resolves.toEqual({ status: 'ok', service: 'PingIT' });
    expect(fetchMock.mock.calls[0]).toBeDefined();
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe('http://192.168.1.20:4000/api/health');
  });

  it('fails with a config error without calling fetch when unconfigured', async () => {
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    const fetchMock = mockFetch(async () => jsonResponse({}));
    await expect(getHealth()).rejects.toMatchObject({ kind: 'config' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps a network failure', async () => {
    mockFetch(async () => {
      throw new TypeError('Network request failed');
    });
    await expect(getHealth()).rejects.toMatchObject({ kind: 'network' });
  });

  it('maps a non-200 response', async () => {
    mockFetch(async () => jsonResponse({}, 503));
    const err = await getHealth().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ kind: 'http' });
    expect((err as Error).message).toContain('503');
  });

  it('maps invalid JSON', async () => {
    mockFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('bad');
      },
    }));
    await expect(getHealth()).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('rejects a body that does not match the contract', async () => {
    mockFetch(async () => jsonResponse({ status: 'degraded', service: 'PingIT' }));
    await expect(getHealth()).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('aborts a request that gets no response', async () => {
    jest.useFakeTimers();
    try {
      globalThis.fetch = jest.fn(
        (_url: unknown, init?: { signal?: AbortSignal }) =>
          new Promise((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      ) as unknown as typeof fetch;
      const result = getHealth().catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(8000);
      await expect(result).resolves.toMatchObject({ kind: 'network' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('times out when the response body never resolves', async () => {
    jest.useFakeTimers();
    try {
      mockFetch(async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }));
      const result = getHealth().catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(8000);
      await expect(result).resolves.toMatchObject({ kind: 'network' });
    } finally {
      jest.useRealTimers();
    }
  });
});
