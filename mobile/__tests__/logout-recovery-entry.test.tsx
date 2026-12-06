import { fireEvent, render, screen } from '@testing-library/react-native';

import ProfileScreen from '../src/features/profile/ProfileScreen';
import { Providers } from './helpers/Providers';

const mockPush = jest.fn();
const mockUseAuth = jest.fn();
const mockSignOut = jest.fn();

jest.mock('../src/auth/AuthProvider', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('expo-router', () => ({
  router: { push: (...args: unknown[]) => mockPush(...args), replace: jest.fn() },
  useLocalSearchParams: () => ({}),
}));

const PENDING_ID = '6f1c2a10-7b1e-4c3a-9d2e-1a2b3c4d5e6f';
const RECOVER = 'Sign in to finish signing out';

function pendingWith(pendingUserId: string | null) {
  mockUseAuth.mockReturnValue({
    status: 'logout-pending',
    user: null,
    sessionExpired: false,
    storageReadFailed: false,
    logoutFailed: true,
    pendingUserId,
    retry: jest.fn(),
    signOut: mockSignOut,
    signIn: jest.fn(),
    authRequest: jest.fn(),
  });
}

describe('Profile pending card: recovery action', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSignOut.mockResolvedValue(undefined);
  });

  it('shows the recovery action when the pending identity is known', async () => {
    pendingWith(PENDING_ID);
    await render(<ProfileScreen />, { wrapper: Providers });
    expect(screen.getByRole('button', { name: RECOVER })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('pressing it navigates to the existing /login route and does not sign out', async () => {
    pendingWith(PENDING_ID);
    await render(<ProfileScreen />, { wrapper: Providers });
    await fireEvent.press(screen.getByRole('button', { name: RECOVER }));
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith('/login');
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it('hides the recovery action when the pending identity is unknown (fail closed)', async () => {
    pendingWith(null);
    await render(<ProfileScreen />, { wrapper: Providers });
    expect(screen.queryByRole('button', { name: RECOVER })).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('retry still calls signOut and does not navigate', async () => {
    pendingWith(PENDING_ID);
    await render(<ProfileScreen />, { wrapper: Providers });
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
  });
});
