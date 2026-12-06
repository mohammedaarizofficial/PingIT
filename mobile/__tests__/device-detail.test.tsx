import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { ApiError } from '../src/services/http';
import DeviceDetailScreen from '../src/features/devices/DeviceDetailScreen';
import {
  designateReminderDevice,
  getDevice,
  revokeDevice,
  updateDeviceMetadata,
  type Device,
} from '../src/services/devices';
import { Providers } from './helpers/Providers';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Lets the screen finish its state updates inside act, so no update lands after a test ends. */
const settle = () => act(async () => tick());
/** Presses inside act and lets the action's whole promise chain finish within it. */
const press = (element: unknown) =>
  act(async () => {
    fireEvent.press(element as Parameters<typeof fireEvent.press>[0]);
    await tick();
    await tick();
  });

const CURRENT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.4.2' } } }));
jest.mock('../src/services/devices', () => ({
  ...jest.requireActual('../src/services/devices'),
  getDevice: jest.fn(),
  updateDeviceMetadata: jest.fn(),
  revokeDevice: jest.fn(),
  designateReminderDevice: jest.fn(),
}));
jest.mock('../src/auth/deviceId', () => ({ getDeviceId: jest.fn(async () => '11111111-1111-4111-8111-111111111111') }));

const mockPush = jest.fn();
const mockReplace = jest.fn();
let mockParams: { id: string } = { id: OTHER_ID };
jest.mock('expo-router', () => ({
  router: { push: (...a: unknown[]) => mockPush(...a), replace: (...a: unknown[]) => mockReplace(...a), canGoBack: () => false },
  useLocalSearchParams: () => mockParams,
}));

let mockAuth: Record<string, unknown>;
jest.mock('../src/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));

const getMock = getDevice as jest.Mock;
const updateMock = updateDeviceMetadata as jest.Mock;
const revokeMock = revokeDevice as jest.Mock;
const designateMock = designateReminderDevice as jest.Mock;
const authRequest = jest.fn();
const applyUser = jest.fn();
const signOut = jest.fn(async () => {});

const device = (id: string, extra: Partial<Device> = {}): Device => ({
  id,
  platform: 'ios',
  appVersion: '1.3.0',
  osVersion: '17.4',
  model: 'iOS device',
  lastSeenAt: '2026-12-05T10:00:00.000000Z',
  ...extra,
});

const signedIn = (reminderDeviceId: string | null) => ({
  status: 'signed-in',
  user: { id: 'user-a', email: 'a@example.com', display_name: 'Alex', timezone: 'UTC', locale: 'en', reminder_device_id: reminderDeviceId },
  authRequest,
  applyUser,
  signOut,
  retry: jest.fn(),
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { id: OTHER_ID };
  mockAuth = signedIn(null);
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue('17.5' as never);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('DeviceDetailScreen: the current device', () => {
  beforeEach(() => {
    mockParams = { id: CURRENT_ID };
    getMock.mockResolvedValue(device(CURRENT_ID));
  });

  it('shows no remove action for the current device, so it cannot be revoked by accident', async () => {
    await render(<DeviceDetailScreen />, { wrapper: Providers });
    expect(await screen.findByTestId('device-details')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove device' })).toBeNull();
    expect(screen.getByRole('button', { name: "Update this device's details" })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Log out of this device' })).toBeTruthy();
  });

  it('refreshes its own metadata with exactly the three editable fields', async () => {
    updateMock.mockResolvedValue(device(CURRENT_ID, { appVersion: '1.4.2', osVersion: '17.5' }));
    await render(<DeviceDetailScreen />, { wrapper: Providers });
    await screen.findByTestId('device-details');
    await press(screen.getByRole('button', { name: "Update this device's details" }));
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    await settle();
    expect(updateMock).toHaveBeenCalledWith(authRequest, CURRENT_ID, {
      appVersion: '1.4.2',
      osVersion: '17.5',
      model: 'iOS device',
    });
    expect(await screen.findByText('This device\'s details are up to date.')).toBeTruthy();
  });

  it('logging out of this device signs out and returns to Profile', async () => {
    await render(<DeviceDetailScreen />, { wrapper: Providers });
    await screen.findByTestId('device-details');
    await press(screen.getByRole('button', { name: 'Log out of this device' }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    await settle();
    expect(mockReplace).toHaveBeenLastCalledWith('/profile');
    expect(revokeMock).not.toHaveBeenCalled();
  });

  it('can be designated as the reminder device', async () => {
    designateMock.mockResolvedValue({ ...signedIn(null).user, reminder_device_id: CURRENT_ID });
    await render(<DeviceDetailScreen />, { wrapper: Providers });
    await screen.findByTestId('device-details');
    await press(screen.getByRole('button', { name: 'Use as reminder device' }));
    await waitFor(() => expect(applyUser).toHaveBeenCalledTimes(1));
    await settle();
    expect(designateMock).toHaveBeenCalledWith(authRequest, CURRENT_ID);
    expect(await screen.findByText('This device is now the reminder device.')).toBeTruthy();
  });
});

describe('DeviceDetailScreen: another device', () => {
  beforeEach(() => {
    getMock.mockResolvedValue(device(OTHER_ID));
  });

  it('offers removal and reminder designation, and no metadata update', async () => {
    await render(<DeviceDetailScreen />, { wrapper: Providers });
    await screen.findByTestId('device-details');
    expect(screen.getByRole('button', { name: 'Remove device' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Use as reminder device' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: "Update this device's details" })).toBeNull();
  });

  it('removal needs confirmation: cancel keeps the device and sends nothing', async () => {
    await render(<DeviceDetailScreen />, { wrapper: Providers });
    await screen.findByTestId('device-details');
    await press(screen.getByRole('button', { name: 'Remove device' }));
    expect(await screen.findByTestId('confirm-dialog')).toBeTruthy();
    expect(screen.getByText('The device will be signed out and its session will stop working. It can sign in again later.')).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).toBeNull());
    await settle();
    expect(revokeMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('device-details')).toBeTruthy();
  });

  it('confirmed removal revokes the device and returns to the list', async () => {
    revokeMock.mockResolvedValue(undefined);
    await render(<DeviceDetailScreen />, { wrapper: Providers });
    await screen.findByTestId('device-details');
    await press(screen.getByRole('button', { name: 'Remove device' }));
    await press(await screen.findByRole('button', { name: 'Yes, remove device' }));
    await waitFor(() => expect(revokeMock).toHaveBeenCalledWith(authRequest, OTHER_ID));
    await settle();
    await waitFor(() => expect(mockReplace).toHaveBeenLastCalledWith('/devices'));
    await settle();
  });

  it('removing the reminder device clears the designation locally, to match the server', async () => {
    mockAuth = signedIn(OTHER_ID);
    revokeMock.mockResolvedValue(undefined);
    await render(<DeviceDetailScreen />, { wrapper: Providers });
    await screen.findByTestId('device-details');
    await press(screen.getByRole('button', { name: 'Remove device' }));
    await press(await screen.findByRole('button', { name: 'Yes, remove device' }));
    await waitFor(() => expect(applyUser).toHaveBeenCalledWith(expect.objectContaining({ reminder_device_id: null })));
    await settle();
  });

  it('a 404 on removal shows the safe not-found state, without saying who owned the device', async () => {
    revokeMock.mockRejectedValue(new ApiError('http', 'Backend responded with HTTP 404.', { status: 404 }));
    await render(<DeviceDetailScreen />, { wrapper: Providers });
    await screen.findByTestId('device-details');
    await press(screen.getByRole('button', { name: 'Remove device' }));
    await press(await screen.findByRole('button', { name: 'Yes, remove device' }));
    expect(await screen.findByTestId('device-not-found')).toBeTruthy();
    expect(screen.getByText('This device is no longer available. Refresh the list.')).toBeTruthy();
    expect(screen.queryByText(/foreign|another account|belongs|owned|revoked/i)).toBeNull();
  });

  it('a 404 on load shows the same not-found state', async () => {
    getMock.mockRejectedValue(new ApiError('http', 'Backend responded with HTTP 404.', { status: 404 }));
    await render(<DeviceDetailScreen />, { wrapper: Providers });
    expect(await screen.findByTestId('device-not-found')).toBeTruthy();
    expect(screen.queryByTestId('device-details')).toBeNull();
  });

  it('a failed removal keeps the device and shows a safe message', async () => {
    revokeMock.mockRejectedValue(new ApiError('network', 'x'));
    await render(<DeviceDetailScreen />, { wrapper: Providers });
    await screen.findByTestId('device-details');
    await press(screen.getByRole('button', { name: 'Remove device' }));
    await press(await screen.findByRole('button', { name: 'Yes, remove device' }));
    expect(await screen.findByText('Could not reach the server. Check your connection and try again.')).toBeTruthy();
    expect(screen.getByTestId('device-details')).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('designation makes this device the reminder device, from the server answer', async () => {
    designateMock.mockResolvedValue({ ...signedIn(null).user, reminder_device_id: OTHER_ID });
    await render(<DeviceDetailScreen />, { wrapper: Providers });
    await screen.findByTestId('device-details');
    await press(screen.getByRole('button', { name: 'Use as reminder device' }));
    await waitFor(() => expect(applyUser).toHaveBeenCalledWith(expect.objectContaining({ reminder_device_id: OTHER_ID })));
    await settle();
    expect(designateMock).toHaveBeenCalledWith(authRequest, OTHER_ID);
  });

  it('a device that is already the reminder device shows it, with no designation request', async () => {
    mockAuth = signedIn(OTHER_ID);
    await render(<DeviceDetailScreen />, { wrapper: Providers });
    await screen.findByTestId('device-details');
    expect(screen.getByTestId('reminder-state').props.children).toBe('This is the reminder device.');
    expect(screen.queryByRole('button', { name: 'Use as reminder device' })).toBeNull();
    expect(designateMock).not.toHaveBeenCalled();
  });

  it('a 404 on designation shows the not-found state and changes no designation', async () => {
    designateMock.mockRejectedValue(new ApiError('http', 'Backend responded with HTTP 404.', { status: 404 }));
    await render(<DeviceDetailScreen />, { wrapper: Providers });
    await screen.findByTestId('device-details');
    await press(screen.getByRole('button', { name: 'Use as reminder device' }));
    expect(await screen.findByTestId('device-not-found')).toBeTruthy();
    expect(applyUser).not.toHaveBeenCalled(); // the previous designation is untouched on the client
  });

  it('prevents duplicate designation requests while one is in flight', async () => {
    const gate = deferred<unknown>();
    designateMock.mockReturnValue(gate.promise);
    await render(<DeviceDetailScreen />, { wrapper: Providers });
    await screen.findByTestId('device-details');
    await press(screen.getByRole('button', { name: 'Use as reminder device' }));
    await waitFor(() => expect(designateMock).toHaveBeenCalledTimes(1));
    await settle();
    await press(screen.getByRole('button', { name: 'Use as reminder device' }));
    await press(screen.getByRole('button', { name: 'Use as reminder device' }));
    expect(designateMock).toHaveBeenCalledTimes(1);
    gate.resolve({ ...signedIn(null).user, reminder_device_id: OTHER_ID });
    await waitFor(() => expect(applyUser).toHaveBeenCalledTimes(1));
    await settle();
  });
});

describe('DeviceDetailScreen: guests', () => {
  it('a guest sees the sign-in invitation and makes no device request', async () => {
    mockAuth = { status: 'signed-out', user: null, authRequest, applyUser, signOut, retry: jest.fn() };
    await render(<DeviceDetailScreen />, { wrapper: Providers });
    expect(screen.getByTestId('devices-guest')).toBeTruthy();
    expect(getMock).not.toHaveBeenCalled();
    expect(authRequest).not.toHaveBeenCalled();
  });
});
