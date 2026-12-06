import { Platform } from 'react-native';

import { AccountError, deviceTimeZone, login, register } from '../../src/auth/accountService';
import { currentDeviceMetadata } from '../../src/auth/deviceInfo';
import { resetSecureStoreMock, store } from '../helpers/secureStoreMock';

jest.mock('expo-secure-store', () => require('../helpers/secureStoreMock').secureStoreMock);
jest.mock('expo-crypto', () => ({ randomUUID: () => '3f0c7a52-5c5e-4d3a-9b1e-0a1b2c3d4e5f' }));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { version: '1.2.3' }, deviceName: 'Test iPhone' },
}));

const originalFetch = globalThis.fetch;
const DEVICE_ID = '3f0c7a52-5c5e-4d3a-9b1e-0a1b2c3d4e5f';
const USER = {
  id: 'u1',
  email: 'a@example.com',
  display_name: 'Alex',
  timezone: 'Europe/London',
  locale: 'en',
  reminder_device_id: null,
};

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

describe('account service', () => {
  beforeEach(() => {
    resetSecureStoreMock();
    process.env.EXPO_PUBLIC_API_BASE_URL = 'http://192.168.1.20:4000';
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
  });

  describe('login', () => {
    it('posts credentials and the device, and returns the token and user', async () => {
      respond(200, { token: 'tok-abc', expires_at: '2027-01-01T00:00:00Z', user: USER });
      const result = await login({ email: 'a@example.com', password: 'secret-password-1' });
      expect(result).toEqual({ token: 'tok-abc', user: USER });
      const { url, init, body } = sent();
      expect(url).toBe('http://192.168.1.20:4000/api/v1/auth/login');
      expect(init.method).toBe('POST');
      expect(body).toEqual({
        email: 'a@example.com',
        password: 'secret-password-1',
        device: {
          id: DEVICE_ID,
          platform: Platform.OS,
          app_version: '1.2.3',
          os_version: String(Platform.Version),
          model: 'iOS device',
        },
      });
      // A login is not an authenticated call: no bearer token and no device header.
      expect(init.headers.Authorization).toBeUndefined();
      expect(init.headers['X-Device-Id']).toBeUndefined();
    });

    it('never sends Constants.deviceName as the model, even when a personal name is set', async () => {
      respond(200, { token: 'tok', expires_at: 'x', user: USER });
      await login({ email: 'a@example.com', password: 'p' });
      const model = sent().body.device.model;
      expect(model).not.toBe('Test iPhone');
      expect(JSON.stringify(sent().body)).not.toContain('Test iPhone');
    });

    it('sends the same model description as the device metadata update', async () => {
      const version = jest.spyOn(Platform, 'Version', 'get').mockReturnValue('17.5' as never);
      respond(200, { token: 'tok', expires_at: 'x', user: USER });
      await login({ email: 'a@example.com', password: 'p' });
      const loginModel = sent().body.device.model;
      const metadata = currentDeviceMetadata();
      version.mockRestore();
      expect(metadata).not.toBeNull();
      expect(loginModel).toBe(metadata?.model);
    });

    it('uses one persisted device id for every login (never a new one per login)', async () => {
      respond(200, { token: 'tok', expires_at: 'x', user: USER });
      await login({ email: 'a@example.com', password: 'p' });
      const first = sent().body.device.id;
      respond(200, { token: 'tok2', expires_at: 'x', user: USER });
      await login({ email: 'a@example.com', password: 'p' });
      expect(sent().body.device.id).toBe(first);
      expect(first).toBe(DEVICE_ID);
    });

    it('does not store the token itself (signIn does) and does not touch an existing session', async () => {
      store.set('pingit.session_token', 'existing');
      respond(200, { token: 'tok', expires_at: 'x', user: USER });
      await login({ email: 'a@example.com', password: 'p' });
      expect(store.get('pingit.session_token')).toBe('existing');
    });

    it('a 401 is invalid credentials and does not clear the stored session', async () => {
      store.set('pingit.session_token', 'existing');
      respond(401, { error: { code: 'unauthorized', message: 'server text' } });
      const err = await login({ email: 'a@example.com', password: 'secret-password-1' }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AccountError);
      expect(err).toMatchObject({ reason: 'invalid_credentials' });
      expect(store.get('pingit.session_token')).toBe('existing');
      expect(String((err as Error).message)).not.toMatch(/server text|secret-password-1/);
    });

    it.each([
      [422, {}, 'validation', undefined],
      [429, { 'retry-after': '42' }, 'rate_limited', 42],
      [429, {}, 'rate_limited', undefined],
      [500, {}, 'unknown', undefined],
    ] as const)('maps HTTP %i to %s', async (status, headers, reason, seconds) => {
      respond(status, { error: { code: 'x' } }, { ...headers });
      const err = (await login({ email: 'a@example.com', password: 'p' }).catch((e: unknown) => e)) as AccountError;
      expect(err.reason).toBe(reason);
      expect(err.retryAfterSeconds).toBe(seconds);
    });

    it('maps a network failure to unreachable', async () => {
      globalThis.fetch = jest.fn(async () => {
        throw new TypeError('Network request failed');
      }) as unknown as typeof fetch;
      await expect(login({ email: 'a@example.com', password: 'p' })).rejects.toMatchObject({ reason: 'unreachable' });
    });

    it.each([{}, { token: '', user: USER }, { token: 'tok' }, { token: 'tok', user: { id: 1 } }])(
      'rejects a malformed 200 body %j as unknown',
      async (body) => {
        respond(200, body);
        await expect(login({ email: 'a@example.com', password: 'p' })).rejects.toMatchObject({ reason: 'unknown' });
      },
    );
  });

  describe('register', () => {
    it('posts the account fields with the device time zone and locale, and resolves on 202', async () => {
      respond(202, { status: 'accepted' });
      await expect(
        register({ displayName: 'Alex', email: 'a@example.com', password: 'secret-password-1' }),
      ).resolves.toBeUndefined();
      const { url, init, body } = sent();
      expect(url).toBe('http://192.168.1.20:4000/api/v1/auth/register');
      expect(init.method).toBe('POST');
      expect(body).toEqual({
        email: 'a@example.com',
        password: 'secret-password-1',
        display_name: 'Alex',
        timezone: deviceTimeZone(),
        locale: 'en',
      });
      expect(init.headers.Authorization).toBeUndefined();
    });

    it('does not sign in or store a token', async () => {
      respond(202, { status: 'accepted', token: 'should-be-ignored' });
      await register({ displayName: 'Alex', email: 'a@example.com', password: 'p' });
      expect(store.has('pingit.session_token')).toBe(false);
    });

    it.each([
      [422, {}, 'validation'],
      [429, { 'retry-after': '10' }, 'rate_limited'],
    ] as const)('maps HTTP %i to %s', async (status, headers, reason) => {
      respond(status, {}, { ...headers });
      await expect(register({ displayName: 'A', email: 'a@b.co', password: 'p' })).rejects.toMatchObject({ reason });
    });

    it('maps a network failure to unreachable', async () => {
      globalThis.fetch = jest.fn(async () => {
        throw new TypeError('offline');
      }) as unknown as typeof fetch;
      await expect(register({ displayName: 'A', email: 'a@b.co', password: 'p' })).rejects.toMatchObject({
        reason: 'unreachable',
      });
    });
  });

  it('deviceTimeZone returns an IANA name or UTC, and falls back to UTC when Intl fails', () => {
    expect(deviceTimeZone().length).toBeGreaterThan(0);
    const spy = jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new Error('no Intl');
    });
    try {
      expect(deviceTimeZone()).toBe('UTC');
    } finally {
      spy.mockRestore();
    }
  });
});
