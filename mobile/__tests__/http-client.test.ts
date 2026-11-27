import { ApiError, request } from '../src/services/http';

const originalFetch = globalThis.fetch;
const TOKEN = 'secret-token-value-123';

type Init = RequestInit & { headers: Record<string, string> };

function mockFetch(impl: (url: string, init: Init) => Promise<unknown>) {
  const fn = jest.fn(impl);
  globalThis.fetch = fn as unknown as typeof fetch;
  return fn;
}

function jsonResponse(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function lastCall(fn: jest.Mock) {
  const [url, init] = fn.mock.calls[0] as [string, Init];
  return { url, init };
}

describe('request core', () => {
  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_BASE_URL = 'http://192.168.1.20:4000/';
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
  });

  it('builds the URL from the configured origin and sends default headers', async () => {
    const fetchMock = mockFetch(async () => jsonResponse({ ok: true }));
    await expect(request('/api/health')).resolves.toEqual({ ok: true });
    const { url, init } = lastCall(fetchMock);
    expect(url).toBe('http://192.168.1.20:4000/api/health');
    expect(init.method).toBe('GET');
    expect(init.headers.Accept).toBe('application/json');
    expect(init.headers['Accept-Language']).toBe('en');
    expect(init.headers['Content-Type']).toBeUndefined();
    expect(init.headers.Authorization).toBeUndefined();
    expect(init.headers['X-Device-Id']).toBeUndefined();
    expect(init.body).toBeUndefined();
  });

  it('sends a JSON body with Content-Type only when a body is given', async () => {
    const fetchMock = mockFetch(async () => jsonResponse({}));
    await request('/api/x', { method: 'POST', body: { a: 1 } });
    const { init } = lastCall(fetchMock);
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.body).toBe('{"a":1}');
  });

  it('sets Authorization and X-Device-Id when auth is given', async () => {
    const fetchMock = mockFetch(async () => jsonResponse({}));
    await request('/api/x', { auth: { token: TOKEN, deviceId: 'dev-1' } });
    const { init } = lastCall(fetchMock);
    expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(init.headers['X-Device-Id']).toBe('dev-1');
  });

  it('does not let custom headers override Authorization', async () => {
    const fetchMock = mockFetch(async () => jsonResponse({}));
    await request('/api/x', { headers: { Authorization: 'Bearer evil' }, auth: { token: TOKEN } });
    expect(lastCall(fetchMock).init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it('strips managed headers case-insensitively and sets them last', async () => {
    const fetchMock = mockFetch(async () => jsonResponse({}));
    await request('/api/x', {
      body: { a: 1 },
      headers: {
        authorization: 'Bearer evil',
        'x-device-id': 'evil',
        'accept-language': 'xx',
        'CONTENT-TYPE': 'text/plain',
        'X-Custom': 'kept',
      },
      auth: { token: TOKEN, deviceId: 'dev-1' },
    });
    const { init } = lastCall(fetchMock);
    const names = Object.keys(init.headers).map((k) => k.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    expect(init.headers).toEqual({
      Accept: 'application/json',
      'X-Custom': 'kept',
      'Accept-Language': 'en',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${TOKEN}`,
      'X-Device-Id': 'dev-1',
    });
  });

  it('drops caller-supplied managed headers when no auth is given', async () => {
    const fetchMock = mockFetch(async () => jsonResponse({}));
    await request('/api/x', { headers: { authorization: 'Bearer evil', 'x-device-id': 'evil' } });
    const { init } = lastCall(fetchMock);
    expect(init.headers.authorization).toBeUndefined();
    expect(init.headers['x-device-id']).toBeUndefined();
    expect(init.headers.Authorization).toBeUndefined();
  });

  it('ignores a caller-supplied accept header in any case', async () => {
    const fetchMock = mockFetch(async () => jsonResponse({}));
    await request('/api/x', { headers: { accept: 'text/html', ACCEPT: 'text/xml' } });
    expect(lastCall(fetchMock).init.headers).toEqual({ Accept: 'application/json', 'Accept-Language': 'en' });
  });

  it('fails with a config error without calling fetch when unconfigured', async () => {
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    const fetchMock = mockFetch(async () => jsonResponse({}));
    await expect(request('/api/x')).rejects.toMatchObject({ kind: 'config' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('parses the error envelope into status and code', async () => {
    mockFetch(async () =>
      jsonResponse(
        { error: { code: 'validation_failed', message: 'raw server text', details: { email: ['bad'] } } },
        422,
      ),
    );
    const err = await request('/api/x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ kind: 'http', status: 422, code: 'validation_failed', details: { email: ['bad'] } });
    expect((err as Error).message).toContain('422');
    expect((err as Error).message).not.toContain('raw server text');
  });

  it('keeps only the status when the error body is not an envelope', async () => {
    mockFetch(async () => jsonResponse('plain', 500));
    const err = (await request('/api/x').catch((e: unknown) => e)) as ApiError;
    expect(err).toMatchObject({ kind: 'http', status: 500 });
    expect(err.code).toBeUndefined();
  });

  it('keeps only the status when the error body is not JSON', async () => {
    mockFetch(async () => ({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError('html');
      },
    }));
    await expect(request('/api/x')).rejects.toMatchObject({ kind: 'http', status: 502 });
  });

  it('maps a fetch failure to a network error', async () => {
    mockFetch(async () => {
      throw new TypeError('Network request failed');
    });
    await expect(request('/api/x')).rejects.toMatchObject({ kind: 'network' });
  });

  it('maps invalid JSON to invalid_response', async () => {
    mockFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('bad');
      },
    }));
    await expect(request('/api/x')).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('resolves undefined for 204', async () => {
    mockFetch(async () => ({
      ok: true,
      status: 204,
      json: async () => {
        throw new Error('no body');
      },
    }));
    await expect(request('/api/x', { method: 'DELETE' })).resolves.toBeUndefined();
  });

  it('times out a request that gets no response', async () => {
    jest.useFakeTimers();
    try {
      globalThis.fetch = jest.fn(
        (_url: unknown, init?: { signal?: AbortSignal }) =>
          new Promise((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      ) as unknown as typeof fetch;
      const result = request('/api/x').catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(8000);
      await expect(result).resolves.toMatchObject({ kind: 'network' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('times out when the deadline fires during the body read', async () => {
    jest.useFakeTimers();
    try {
      mockFetch(async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }));
      const result = request('/api/x').catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(7999);
      let settled = false;
      void result.then(() => (settled = true));
      await jest.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      await expect(result).resolves.toMatchObject({ kind: 'network' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('rejects immediately when the signal is already aborted at body read', async () => {
    jest.useFakeTimers();
    try {
      // fetch resolves only after the deadline has already fired.
      globalThis.fetch = jest.fn(
        (_url: unknown, init?: { signal?: AbortSignal }) =>
          new Promise((resolve) => {
            init?.signal?.addEventListener('abort', () =>
              resolve({ ok: true, status: 200, json: () => new Promise(() => {}) }),
            );
          }),
      ) as unknown as typeof fetch;
      const result = request('/api/x').catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(8000);
      await expect(result).resolves.toMatchObject({ kind: 'network' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not read an error body whose content-length exceeds 16 KB', async () => {
    const json = jest.fn(async () => ({ error: { code: 'too_big', details: { a: ['b'] } } }));
    mockFetch(async () => ({
      ok: false,
      status: 400,
      headers: { get: (name: string) => (name === 'content-length' ? String(16 * 1024 + 1) : null) },
      json,
    }));
    const err = (await request('/api/x').catch((e: unknown) => e)) as ApiError;
    expect(err).toMatchObject({ kind: 'http', status: 400 });
    expect(err.code).toBeUndefined();
    expect(err.details).toBeUndefined();
    expect(json).not.toHaveBeenCalled();
  });

  it('reads an error body within the content-length limit', async () => {
    mockFetch(async () => ({
      ok: false,
      status: 400,
      headers: { get: () => String(16 * 1024) },
      json: async () => ({ error: { code: 'ok_size' } }),
    }));
    await expect(request('/api/x')).rejects.toMatchObject({ status: 400, code: 'ok_size' });
  });

  it('narrows details to string arrays and drops everything else', async () => {
    mockFetch(async () =>
      jsonResponse(
        {
          error: {
            code: 'validation_failed',
            details: {
              email: ['taken', 5, { deep: 1 }, 'x'.repeat(201), 'x'.repeat(200)],
              nested: { a: ['b'] },
              text: 'plain',
              numbers: [1, 2],
              empty: [],
              password: ['too short'],
            },
          },
        },
        422,
      ),
    );
    const err = (await request('/api/x').catch((e: unknown) => e)) as ApiError;
    expect(err.details).toEqual({
      email: ['taken', 'x'.repeat(200)],
      password: ['too short'],
    });
  });

  it('keeps at most 20 detail keys and ignores __proto__', async () => {
    const details: Record<string, string[]> = {};
    for (let i = 0; i < 30; i += 1) details[`k${i}`] = ['v'];
    const raw = JSON.stringify({ error: { code: 'c', details } }).replace('{"k0"', '{"__proto__":["p"],"k0"');
    mockFetch(async () => ({ ok: false, status: 422, json: async () => JSON.parse(raw) }));
    const err = (await request('/api/x').catch((e: unknown) => e)) as ApiError;
    expect(Object.keys(err.details ?? {})).toHaveLength(20);
    expect(Object.getPrototypeOf(err.details)).toBe(Object.prototype);
  });

  it('drops details that are not an object', async () => {
    mockFetch(async () => jsonResponse({ error: { code: 'c', details: ['a'] } }, 422));
    const err = (await request('/api/x').catch((e: unknown) => e)) as ApiError;
    expect(err.code).toBe('c');
    expect(err.details).toBeUndefined();
  });

  it('never includes envelope details values in the error message', async () => {
    mockFetch(async () =>
      jsonResponse({ error: { code: 'validation_failed', details: { email: ['user@example.com is taken'] } } }, 422),
    );
    const err = (await request('/api/x').catch((e: unknown) => e)) as ApiError;
    expect(err.details).toEqual({ email: ['user@example.com is taken'] });
    expect(err.message).not.toContain('user@example.com');
    expect(err.message).not.toContain('taken');
  });

  it('never puts the token in an error message', async () => {
    const errors: Error[] = [];
    const attempt = async () =>
      errors.push((await request('/a', { auth: { token: TOKEN } }).catch((e: unknown) => e)) as Error);

    mockFetch(async () => {
      throw new TypeError(`failed with ${TOKEN}`);
    });
    await attempt();
    mockFetch(async () => jsonResponse({ error: { code: 'unauthorized', message: TOKEN } }, 401));
    await attempt();
    mockFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError(TOKEN);
      },
    }));
    await attempt();
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    await attempt();

    expect(errors).toHaveLength(4);
    for (const err of errors) {
      expect(err).toBeInstanceOf(ApiError);
      expect(err.message).not.toContain(TOKEN);
      expect(JSON.stringify(err)).not.toContain(TOKEN);
    }
  });
});
