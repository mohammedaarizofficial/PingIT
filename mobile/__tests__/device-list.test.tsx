import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { ApiError } from '../src/services/http';
import DevicesScreen from '../src/features/devices/DevicesScreen';
import { listDevices, type Device } from '../src/services/devices';
import { Providers } from './helpers/Providers';

const CURRENT_ID = '11111111-1111-4111-8111-111111111111';
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Re-renders with a new auth state inside act, and lets the screen's effects finish. */
const rerenderWith = (view: { rerender: (el: React.ReactElement) => unknown }) =>
  act(async () => {
    await view.rerender(<DevicesScreen />);
    await tick();
  });
const OTHER_ID = '22222222-2222-4222-8222-222222222222';

jest.mock('../src/services/devices', () => ({
  ...jest.requireActual('../src/services/devices'),
  listDevices: jest.fn(),
}));
jest.mock('../src/auth/deviceId', () => ({ getDeviceId: jest.fn(async () => '11111111-1111-4111-8111-111111111111') }));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), canGoBack: () => false },
  useLocalSearchParams: () => ({}),
}));

// The auth state the screen sees. Each test sets it before rendering.
let mockAuth: Record<string, unknown>;
jest.mock('../src/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));

const listMock = listDevices as jest.Mock;
const authRequest = jest.fn();

const device = (id: string, model: string, extra: Partial<Device> = {}): Device => ({
  id,
  platform: 'ios',
  appVersion: '1.4.2',
  osVersion: '17.5',
  model,
  lastSeenAt: null,
  ...extra,
});

const signedIn = (userId = 'user-a', reminderDeviceId: string | null = null) => ({
  status: 'signed-in',
  user: { id: userId, email: `${userId}@example.com`, display_name: 'Alex', timezone: 'UTC', locale: 'en', reminder_device_id: reminderDeviceId },
  authRequest,
  applyUser: jest.fn(),
  retry: jest.fn(),
  signOut: jest.fn(),
});
const guest = () => ({ status: 'signed-out', user: null, authRequest, applyUser: jest.fn(), retry: jest.fn(), signOut: jest.fn() });

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth = signedIn();
});

// Lets any request that settles after a test finishes settle inside act, not during the next test.
afterEach(async () => {
  await act(async () => {
    await tick();
  });
});

describe('DevicesScreen', () => {
  it('shows a loading state while the list loads', async () => {
    listMock.mockReturnValueOnce(new Promise(() => {}));
    await render(<DevicesScreen />, { wrapper: Providers });
    expect(screen.getByLabelText('Loading your devices')).toBeTruthy();
  });

  it('lists the active devices, marking the current device and the reminder device', async () => {
    mockAuth = signedIn('user-a', OTHER_ID);
    listMock.mockResolvedValue([device(CURRENT_ID, 'iOS device'), device(OTHER_ID, 'iOS device', { platform: 'android' })]);
    await render(<DevicesScreen />, { wrapper: Providers });
    await waitFor(() => expect(screen.getAllByTestId('device-row')).toHaveLength(2));
    expect(screen.getByTestId('badge-current')).toBeTruthy();
    expect(screen.getByTestId('badge-reminder')).toBeTruthy();
    expect(screen.getByText('Android')).toBeTruthy();
    expect(screen.getByText('iPhone or iPad')).toBeTruthy();
    expect(screen.getAllByText('App version: 1.4.2 · OS version: 17.5')).toHaveLength(2);
  });

  it('marks only the current device as this device, using the persistent device id', async () => {
    listMock.mockResolvedValue([device(OTHER_ID, 'iOS device'), device(CURRENT_ID, 'iOS device')]);
    await render(<DevicesScreen />, { wrapper: Providers });
    await waitFor(() => expect(screen.getAllByTestId('device-row')).toHaveLength(2));
    expect(screen.getAllByTestId('badge-current')).toHaveLength(1);
    expect(screen.queryByTestId('badge-reminder')).toBeNull();
  });

  it('shows the empty state when the account has no active devices', async () => {
    listMock.mockResolvedValue([]);
    await render(<DevicesScreen />, { wrapper: Providers });
    expect(await screen.findByTestId('devices-empty')).toBeTruthy();
    expect(screen.getByText('No devices are signed in to your account.')).toBeTruthy();
  });

  it('shows an error with a retry, and retry loads the list', async () => {
    listMock.mockRejectedValueOnce(new ApiError('http', 'Backend responded with HTTP 500.', { status: 500 }));
    listMock.mockResolvedValueOnce([device(CURRENT_ID, 'iOS device')]);
    await render(<DevicesScreen />, { wrapper: Providers });
    expect(await screen.findByTestId('devices-error')).toBeTruthy();
    expect(screen.getByText('Something went wrong. Please try again.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getAllByTestId('device-row')).toHaveLength(1));
    expect(listMock).toHaveBeenCalledTimes(2);
  });

  it('a network failure shows the unreachable message', async () => {
    listMock.mockRejectedValue(new ApiError('network', 'x'));
    await render(<DevicesScreen />, { wrapper: Providers });
    expect(await screen.findByText('Could not reach the server. Check your connection and try again.')).toBeTruthy();
  });

  it('loads through the authenticated request function, not a direct call', async () => {
    listMock.mockResolvedValue([]);
    await render(<DevicesScreen />, { wrapper: Providers });
    await waitFor(() => expect(listMock).toHaveBeenCalledWith(authRequest));
  });

  describe('guests and account changes', () => {
    it('a guest sees the sign-in invitation and makes no device request', async () => {
      mockAuth = guest();
      await render(<DevicesScreen />, { wrapper: Providers });
      expect(screen.getByTestId('devices-guest')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Log in' })).toBeTruthy();
      expect(listMock).not.toHaveBeenCalled();
      expect(authRequest).not.toHaveBeenCalled();
    });

    it('never shows the previous account devices while a new account loads', async () => {
      listMock.mockResolvedValueOnce([device(OTHER_ID, 'Account A phone')]);
      const view = await render(<DevicesScreen />, { wrapper: Providers });
      await waitFor(() => expect(screen.getByText('Account A phone')).toBeTruthy());

      mockAuth = signedIn('user-b');
      listMock.mockReturnValueOnce(new Promise(() => {}));
      await rerenderWith(view);
      expect(screen.queryByText('Account A phone')).toBeNull();
      expect(screen.getByLabelText('Loading your devices')).toBeTruthy();
    });

    it('after switching to another account, shows only that account devices', async () => {
      listMock.mockResolvedValueOnce([device(OTHER_ID, 'Account A phone')]);
      const view = await render(<DevicesScreen />, { wrapper: Providers });
      await waitFor(() => expect(screen.getByText('Account A phone')).toBeTruthy());

      mockAuth = signedIn('user-b');
      listMock.mockResolvedValueOnce([device(CURRENT_ID, 'Account B tablet')]);
      await rerenderWith(view);
      await waitFor(() => expect(screen.getByText('Account B tablet')).toBeTruthy());
      expect(screen.queryByText('Account A phone')).toBeNull();
    });

    it('logging out removes the device list and shows the guest invitation', async () => {
      listMock.mockResolvedValueOnce([device(OTHER_ID, 'Account A phone')]);
      const view = await render(<DevicesScreen />, { wrapper: Providers });
      await waitFor(() => expect(screen.getByText('Account A phone')).toBeTruthy());

      mockAuth = guest();
      await rerenderWith(view);
      expect(screen.queryByText('Account A phone')).toBeNull();
      expect(screen.getByTestId('devices-guest')).toBeTruthy();
    });

    it('an expired session (401 ended by the auth layer) shows the guest invitation, not stale devices', async () => {
      listMock.mockResolvedValueOnce([device(OTHER_ID, 'Account A phone')]);
      const view = await render(<DevicesScreen />, { wrapper: Providers });
      await waitFor(() => expect(screen.getByText('Account A phone')).toBeTruthy());
      mockAuth = guest();
      await rerenderWith(view);
      expect(screen.getByTestId('devices-guest')).toBeTruthy();
      expect(screen.queryByText('Account A phone')).toBeNull();
    });

    it('a 401 from the list request itself is shown as a safe error, never a device list', async () => {
      listMock.mockRejectedValue(new ApiError('unauthorized', 'Backend responded with HTTP 401.', { status: 401 }));
      await render(<DevicesScreen />, { wrapper: Providers });
      expect(await screen.findByTestId('devices-error')).toBeTruthy();
      expect(screen.queryByTestId('device-row')).toBeNull();
    });
  });
});
