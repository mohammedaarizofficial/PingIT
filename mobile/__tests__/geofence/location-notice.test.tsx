import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { LocationReminderNotice } from '../../src/features/home/LocationReminderNotice';
import { openLocationSettings, readLocationAccess, requestLocationAccess } from '../../src/geofence/access';
import { requestGeofenceCycle } from '../../src/geofence/cycle';

let mockReminders: unknown[] = [];
let mockCoverageRow: string | null = null;

jest.mock('../../src/features/reminders/RemindersProvider', () => ({
  useReminders: () => ({ reminders: mockReminders }),
}));
jest.mock('../../src/storage/database', () => ({
  getDatabase: async () => ({
    getFirstAsync: async () => (mockCoverageRow === null ? null : { value: mockCoverageRow }),
  }),
}));
jest.mock('../../src/geofence/access', () => ({
  readLocationAccess: jest.fn(),
  requestLocationAccess: jest.fn(),
  openLocationSettings: jest.fn(async () => undefined),
}));
jest.mock('../../src/geofence/cycle', () => ({ requestGeofenceCycle: jest.fn() }));

const location = { id: 'r1', triggerType: 'location', status: 'active', completed: false };
const time = { id: 't1', triggerType: 'time', status: 'active', completed: false };
const readAccess = readLocationAccess as jest.Mock;

/** Renders and lets the mount effects (access and coverage reads) settle inside act. */
async function mount() {
  await act(async () => {
    render(<LocationReminderNotice />);
  });
}

describe('LocationReminderNotice', () => {
  beforeEach(() => {
    mockReminders = [];
    mockCoverageRow = null;
    jest.clearAllMocks();
  });

  it('is hidden for a user with only time reminders, and never asks for location', async () => {
    mockReminders = [time];
    readAccess.mockResolvedValue({ foreground: 'undetermined', background: 'undetermined', canAskAgain: true });
    await mount();
    expect(screen.queryByTestId('location-permission-notice')).toBeNull();
    expect(requestLocationAccess).not.toHaveBeenCalled();
  });

  it('explains the need and requests access only on the user tap, then runs a cycle', async () => {
    mockReminders = [location];
    readAccess.mockResolvedValue({ foreground: 'undetermined', background: 'undetermined', canAskAgain: true });
    (requestLocationAccess as jest.Mock).mockResolvedValue({
      foreground: 'granted',
      background: 'granted',
      canAskAgain: true,
    });
    await mount();

    expect(screen.getByText('Location reminders need location access')).toBeTruthy();
    expect(requestLocationAccess).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(screen.getByText('Turn on location'));
    });
    expect(requestLocationAccess).toHaveBeenCalledTimes(1);
    expect(requestGeofenceCycle).toHaveBeenCalledTimes(1);
  });

  it('after a denial that cannot be asked again, offers Settings and does not prompt', async () => {
    mockReminders = [location];
    readAccess.mockResolvedValue({ foreground: 'denied', background: 'denied', canAskAgain: false });
    await mount();

    await act(async () => {
      fireEvent.press(screen.getByText('Open Settings'));
    });
    expect(openLocationSettings).toHaveBeenCalledTimes(1);
    expect(requestLocationAccess).not.toHaveBeenCalled();
  });

  it('with access granted, says so when a location reminder has no nearby place', async () => {
    mockReminders = [location];
    mockCoverageRow = JSON.stringify({ total: 1, uncovered: 1, discovery: 'complete' });
    readAccess.mockResolvedValue({ foreground: 'granted', background: 'granted', canAskAgain: true });
    await mount();

    expect(
      screen.getByText('Some location reminders have no nearby place yet, so they are not being watched.'),
    ).toBeTruthy();
    expect(screen.queryByTestId('location-permission-notice')).toBeNull();
  });
});
