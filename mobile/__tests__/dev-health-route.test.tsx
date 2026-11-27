import { renderRouter, screen } from 'expo-router/testing-library';

import DevHealthRoute from '../src/app/dev/health';

const mockLoaded = jest.fn();
jest.mock('../src/features/dev-health/HealthScreen', () => {
  mockLoaded();
  const { Text } = jest.requireActual('react-native');
  return { __esModule: true, default: () => <Text>health-screen</Text> };
});

const routes = { index: () => null, 'dev/health': DevHealthRoute };
const globals = globalThis as unknown as { __DEV__: boolean };

describe('dev/health route module loading', () => {
  const previous = globals.__DEV__;
  afterEach(() => {
    globals.__DEV__ = previous;
  });

  it('does not load the feature module in a release build', async () => {
    globals.__DEV__ = false;
    await renderRouter(routes, { initialUrl: '/dev/health' });
    expect(screen).toHavePathname('/');
    expect(mockLoaded).not.toHaveBeenCalled();
  });

  it('loads the feature module in development', async () => {
    globals.__DEV__ = true;
    await renderRouter(routes, { initialUrl: '/dev/health' });
    expect(screen.getByText('health-screen')).toBeTruthy();
    expect(mockLoaded).toHaveBeenCalledTimes(1);
  });
});
