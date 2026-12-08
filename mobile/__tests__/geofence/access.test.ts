import { readLocationAccess, requestLocationAccess } from '../../src/geofence/access';
import { locationCalls, locationState, resetLocationMock } from '../helpers/locationMock';

jest.mock('expo-location', () => require('../helpers/locationMock').locationMock);

describe('location access', () => {
  beforeEach(() => {
    resetLocationMock();
  });

  it('reads status without prompting', async () => {
    locationState.foreground = { status: 'undetermined', canAskAgain: true };
    locationState.background = { status: 'undetermined', canAskAgain: true };
    await expect(readLocationAccess()).resolves.toEqual({ foreground: 'undetermined', background: 'undetermined', canAskAgain: true });
    expect(locationCalls.requestedForeground).toBe(0);
    expect(locationCalls.requestedBackground).toBe(0);
  });

  it('asks for background ("Always") only after foreground is granted', async () => {
    locationState.foreground = { status: 'undetermined', canAskAgain: true };
    locationState.background = { status: 'undetermined', canAskAgain: true };
    // Foreground will be granted by the request: the mock returns the current state, so set it to granted first.
    const access = await (async () => {
      locationState.foreground = { status: 'granted', canAskAgain: true };
      return requestLocationAccess();
    })();
    expect(locationCalls.requestedForeground).toBe(1);
    expect(locationCalls.requestedBackground).toBe(1);
    expect(access.foreground).toBe('granted');
  });

  it('does not ask for background when foreground is denied', async () => {
    locationState.foreground = { status: 'denied', canAskAgain: false };
    locationState.background = { status: 'undetermined', canAskAgain: true };
    const access = await requestLocationAccess();
    expect(locationCalls.requestedForeground).toBe(1);
    expect(locationCalls.requestedBackground).toBe(0);
    expect(access).toMatchObject({ foreground: 'denied', canAskAgain: false });
  });
});
