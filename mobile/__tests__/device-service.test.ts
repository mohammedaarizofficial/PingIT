import {
  designateReminderDevice,
  getDevice,
  listDevices,
  parseDevice,
  revokeDevice,
  updateDeviceMetadata,
} from '../src/services/devices';
import { ApiError, request, type RequestOptions } from '../src/services/http';
import { currentDeviceMetadata } from '../src/auth/deviceInfo';
import { Platform } from 'react-native';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.4.2' } } }));

const DEVICE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const RAW = {
  id: DEVICE_ID,
  platform: 'ios',
  app_version: '1.4.2',
  os_version: '17.5',
  model: 'iOS device',
  last_seen_at: '2026-12-05T10:00:00.000000Z',
};
const USER = {
  id: 'u1',
  email: 'a@example.com',
  display_name: 'Alex',
  timezone: 'Europe/London',
  locale: 'en',
  reminder_device_id: DEVICE_ID,
};

/** An authRequest that records every call, so tests can check path, method and body. */
function recorder(response: unknown) {
  const calls: Array<{ path: string; options?: RequestOptions }> = [];
  const authRequest = jest.fn(async (path: string, options?: RequestOptions) => {
    calls.push({ path, options });
    if (response instanceof Error) throw response;
    return response;
  });
  return { authRequest: authRequest as never, calls };
}

describe('device service contracts', () => {
  it('lists active devices with GET /api/v1/devices and maps them', async () => {
    const { authRequest, calls } = recorder({ devices: [RAW] });
    const devices = await listDevices(authRequest);
    expect(calls).toEqual([{ path: '/api/v1/devices', options: undefined }]);
    expect(devices).toEqual([
      { id: DEVICE_ID, platform: 'ios', appVersion: '1.4.2', osVersion: '17.5', model: 'iOS device', lastSeenAt: '2026-12-05T10:00:00.000000Z' },
    ]);
  });

  it('gets one device with GET /api/v1/devices/:id', async () => {
    const { authRequest, calls } = recorder({ device: RAW });
    const device = await getDevice(authRequest, DEVICE_ID);
    expect(calls[0].path).toBe(`/api/v1/devices/${DEVICE_ID}`);
    expect(calls[0].options).toBeUndefined();
    expect(device.id).toBe(DEVICE_ID);
  });

  it('updates metadata with PUT and exactly the three editable fields', async () => {
    const { authRequest, calls } = recorder({ device: RAW });
    await updateDeviceMetadata(authRequest, DEVICE_ID, { appVersion: '1.4.2', osVersion: '17.5', model: 'iOS device' });
    expect(calls[0].path).toBe(`/api/v1/devices/${DEVICE_ID}`);
    expect(calls[0].options).toEqual({
      method: 'PUT',
      body: { app_version: '1.4.2', os_version: '17.5', model: 'iOS device' },
    });
  });

  it('revokes one device with DELETE and no body', async () => {
    const { authRequest, calls } = recorder(undefined);
    await revokeDevice(authRequest, OTHER_ID);
    expect(calls).toEqual([{ path: `/api/v1/devices/${OTHER_ID}`, options: { method: 'DELETE' } }]);
  });

  it('designates the reminder device with PUT /api/v1/me/reminder-device and only device_id', async () => {
    const { authRequest, calls } = recorder({ user: USER });
    const user = await designateReminderDevice(authRequest, DEVICE_ID);
    expect(calls).toEqual([
      { path: '/api/v1/me/reminder-device', options: { method: 'PUT', body: { device_id: DEVICE_ID } } },
    ]);
    expect(user.reminder_device_id).toBe(DEVICE_ID);
  });

  it('a malformed device body is an error, not an empty list', async () => {
    const { authRequest } = recorder({ devices: 'nope' });
    await expect(listDevices(authRequest)).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('skips malformed device entries but keeps the valid ones', async () => {
    const { authRequest } = recorder({ devices: [RAW, { id: 'x' }, { ...RAW, platform: 'web' }] });
    const devices = await listDevices(authRequest);
    expect(devices.map((d) => d.id)).toEqual([DEVICE_ID]);
  });

  it('accepts only the ios and android platforms and a nullable last_seen_at', () => {
    expect(parseDevice({ ...RAW, platform: 'android' })?.platform).toBe('android');
    expect(parseDevice({ ...RAW, platform: 'windows' })).toBeNull();
    expect(parseDevice({ ...RAW, last_seen_at: null })?.lastSeenAt).toBeNull();
    expect(parseDevice({ ...RAW, last_seen_at: 12 })).toBeNull();
  });

  it('passes a 404 through unchanged, so the screen can show one safe message', async () => {
    const { authRequest } = recorder(new ApiError('http', 'Backend responded with HTTP 404.', { status: 404 }));
    await expect(getDevice(authRequest, OTHER_ID)).rejects.toMatchObject({ status: 404 });
  });

  it('passes a 401 through, so the existing session-expiry path handles it', async () => {
    const { authRequest } = recorder(new ApiError('unauthorized', 'Backend responded with HTTP 401.', { status: 401 }));
    await expect(revokeDevice(authRequest, OTHER_ID)).rejects.toMatchObject({ kind: 'unauthorized' });
  });
});

describe('device requests carry the authentication headers', () => {
  const originalFetch = globalThis.fetch;
  let fetchMock: jest.Mock;
  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_BASE_URL = 'http://192.168.1.20:4000';
    fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ devices: [] }),
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('sends Authorization and X-Device-Id through the shared request core', async () => {
    const authRequest = (path: string, options?: Omit<RequestOptions, 'auth'>) =>
      request(path, { ...options, auth: { token: 'session-token', deviceId: 'this-device' } });
    await listDevices(authRequest as never);
    const [, init] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string> }];
    expect(init.headers.Authorization).toBe('Bearer session-token');
    expect(init.headers['X-Device-Id']).toBe('this-device');
  });
});

describe('currentDeviceMetadata', () => {
  it('uses the app version from Expo and a generic model, never a personal device name', () => {
    const spy = jest.spyOn(Platform, 'Version', 'get').mockReturnValue('17.5' as never);
    const metadata = currentDeviceMetadata();
    spy.mockRestore();
    expect(metadata).not.toBeNull();
    expect(metadata?.appVersion).toBe('1.4.2');
    expect(metadata?.model).toMatch(/device$/);
    expect(metadata?.model).not.toMatch(/'s |iPhone of|John|Alex/);
    expect(metadata?.osVersion).toBe('17.5');
  });

  it('returns null rather than inventing a value when the OS version is unavailable', () => {
    const spy = jest.spyOn(Platform, 'Version', 'get').mockReturnValue(undefined as never);
    expect(currentDeviceMetadata()).toBeNull();
    spy.mockRestore();
  });
});
