import { parseUser } from '../auth/authApi';
import type { User } from '../types/api';
import { ApiError, type RequestOptions } from './http';

/**
 * The authenticated request function from `useAuth().authRequest`. Declared here so this service
 * does not depend on any reminder module. Its shape is the same as the reminder service's.
 */
export type AuthRequest = <T>(path: string, options?: Omit<RequestOptions, 'auth'>) => Promise<T>;

/**
 * Device management (Module 1 slice B, API_SPEC section 3), backend M1-F S7.
 *
 * Contracts used (all require the bearer token and X-Device-Id, which `authRequest` adds):
 * - GET    /api/v1/devices            -> 200 { devices: Device[] }   active devices, newest first
 * - GET    /api/v1/devices/:id        -> 200 { device }
 * - PUT    /api/v1/devices/:id        -> 200 { device }; body { app_version, os_version, model },
 *                                        all three required, any other key refused (422)
 * - DELETE /api/v1/devices/:id        -> 204; soft-revokes the device and its sessions
 * - PUT    /api/v1/me/reminder-device -> 200 { user }; body { device_id } only
 *
 * A foreign, missing, revoked or malformed id returns the same 404 (not_found). The device
 * platform is "ios" or "android". `last_seen_at` may be null.
 */

export type DevicePlatform = 'ios' | 'android';

export type Device = {
  id: string;
  platform: DevicePlatform;
  appVersion: string;
  osVersion: string;
  model: string;
  lastSeenAt: string | null;
};

export type DeviceMetadata = { appVersion: string; osVersion: string; model: string };

const unexpected = () => new ApiError('invalid_response', 'Backend returned an unexpected response.');

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Maps one server device, or null when a required field is missing or malformed. */
export function parseDevice(value: unknown): Device | null {
  if (!isRecord(value)) return null;
  const { id, platform, app_version, os_version, model, last_seen_at } = value;
  if (
    typeof id !== 'string' ||
    (platform !== 'ios' && platform !== 'android') ||
    typeof app_version !== 'string' ||
    typeof os_version !== 'string' ||
    typeof model !== 'string' ||
    !(typeof last_seen_at === 'string' || last_seen_at === null)
  ) {
    return null;
  }
  return { id, platform, appVersion: app_version, osVersion: os_version, model, lastSeenAt: last_seen_at };
}

function readDevice(body: unknown): Device {
  const device = isRecord(body) ? parseDevice(body.device) : null;
  if (!device) throw unexpected();
  return device;
}

/** Active devices of the signed-in account. Malformed entries are skipped, a malformed body is an error. */
export async function listDevices(authRequest: AuthRequest): Promise<Device[]> {
  const body = await authRequest<unknown>('/api/v1/devices');
  const list = isRecord(body) ? body.devices : undefined;
  if (!Array.isArray(list)) throw unexpected();
  return list.map(parseDevice).filter((d): d is Device => d !== null);
}

export async function getDevice(authRequest: AuthRequest, id: string): Promise<Device> {
  return readDevice(await authRequest<unknown>(`/api/v1/devices/${encodeURIComponent(id)}`));
}

/** Full replacement of the three editable fields. Nothing else can be sent. */
export async function updateDeviceMetadata(
  authRequest: AuthRequest,
  id: string,
  metadata: DeviceMetadata,
): Promise<Device> {
  return readDevice(
    await authRequest<unknown>(`/api/v1/devices/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: { app_version: metadata.appVersion, os_version: metadata.osVersion, model: metadata.model },
    }),
  );
}

/** Revokes one device of the account (and its sessions). The server answers 204. */
export async function revokeDevice(authRequest: AuthRequest, id: string): Promise<void> {
  await authRequest<void>(`/api/v1/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** Designates an active device as the reminder device. Returns the updated user. */
export async function designateReminderDevice(authRequest: AuthRequest, deviceId: string): Promise<User> {
  const body = await authRequest<unknown>('/api/v1/me/reminder-device', {
    method: 'PUT',
    body: { device_id: deviceId },
  });
  const user = isRecord(body) ? parseUser(body.user) : null;
  if (!user) throw unexpected();
  return user;
}
