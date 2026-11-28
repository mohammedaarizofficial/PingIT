import { fetchCurrentUser, revokeCurrentSession } from '../../src/auth/authApi';

const originalFetch = globalThis.fetch;
const auth = { token: 'tok', deviceId: '3f0c7a52-5c5e-4d3a-9b1e-0a1b2c3d4e5f' };
const USER = {
  id: 'u1',
  email: 'a@example.com',
  display_name: 'Alex',
  timezone: 'Europe/London',
  locale: 'en',
  reminder_device_id: null,
};

function mockFetch(status: number, body: unknown) {
  const fn = jest.fn(async () => ({ ok: status < 300, status, headers: { get: () => null }, json: async () => body }));
  globalThis.fetch = fn as unknown as typeof fetch;
  return fn;
}

describe('authApi', () => {
  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_BASE_URL = 'http://192.168.1.20:4000';
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
  });

  it('GETs /api/v1/me and returns the user', async () => {
    const fn = mockFetch(200, { user: USER });
    await expect(fetchCurrentUser(auth)).resolves.toEqual(USER);
    const [url, init] = fn.mock.calls[0] as unknown as [string, { method: string }];
    expect(url).toBe('http://192.168.1.20:4000/api/v1/me');
    expect(init.method).toBe('GET');
  });

  it.each([
    [{}],
    [{ user: null }],
    [{ user: { ...USER, id: 5 } }],
    [{ user: { ...USER, reminder_device_id: undefined } }],
    [[USER]],
  ])('rejects a malformed body %j', async (body) => {
    mockFetch(200, body);
    await expect(fetchCurrentUser(auth)).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('DELETEs /api/v1/auth/session', async () => {
    const fn = mockFetch(204, undefined);
    await expect(revokeCurrentSession(auth)).resolves.toBeUndefined();
    const [url, init] = fn.mock.calls[0] as unknown as [string, { method: string }];
    expect(url).toBe('http://192.168.1.20:4000/api/v1/auth/session');
    expect(init.method).toBe('DELETE');
  });
});
