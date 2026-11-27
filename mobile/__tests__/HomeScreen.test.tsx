import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import HomeScreen from '../src/features/dev-health/HealthScreen';
import { ApiError, getHealth } from '../src/services/api';

jest.mock('../src/services/api', () => {
  const actual = jest.requireActual('../src/services/api');
  return { ...actual, getHealth: jest.fn() };
});

const getHealthMock = getHealth as jest.MockedFunction<typeof getHealth>;
const BUTTON = 'Test backend connection';

describe('HomeScreen', () => {
  beforeEach(() => getHealthMock.mockReset());

  it('renders the title and the button', async () => {
    await render(<HomeScreen />);
    expect(screen.getByText('PingIT')).toBeTruthy();
    expect(screen.getByRole('button', { name: BUTTON })).toBeTruthy();
  });

  it('shows a loading indicator and disables the button while the request runs', async () => {
    let resolve!: (v: { status: 'ok'; service: string }) => void;
    getHealthMock.mockReturnValue(new Promise((r) => (resolve = r)));
    await render(<HomeScreen />);

    // Not awaited: the handler stays pending until the mocked request resolves.
    void fireEvent.press(screen.getByRole('button', { name: BUTTON }));

    expect(await screen.findByTestId('loading-indicator')).toBeTruthy();
    expect(screen.getByRole('button', { name: BUTTON }).props.accessibilityState.disabled).toBe(true);

    void fireEvent.press(screen.getByRole('button', { name: BUTTON }));
    expect(getHealthMock).toHaveBeenCalledTimes(1);

    resolve({ status: 'ok', service: 'PingIT' });
    await waitFor(() => expect(screen.queryByTestId('loading-indicator')).toBeNull());
  });

  it('shows the success state with the service name', async () => {
    getHealthMock.mockResolvedValue({ status: 'ok', service: 'PingIT' });
    await render(<HomeScreen />);
    await fireEvent.press(screen.getByRole('button', { name: BUTTON }));
    expect(await screen.findByText('Backend connected')).toBeTruthy();
    expect(screen.getAllByText('PingIT')).toHaveLength(2);
  });

  it('shows the error message on failure', async () => {
    getHealthMock.mockRejectedValue(new ApiError('network', 'Could not reach the backend.'));
    await render(<HomeScreen />);
    await fireEvent.press(screen.getByRole('button', { name: BUTTON }));
    expect(await screen.findByText('Could not reach the backend.')).toBeTruthy();
    expect(screen.queryByText('Backend connected')).toBeNull();
  });

  it('shows a generic message for unexpected errors', async () => {
    getHealthMock.mockRejectedValue(new Error('boom with internals'));
    await render(<HomeScreen />);
    await fireEvent.press(screen.getByRole('button', { name: BUTTON }));
    expect(await screen.findByText(/Something went wrong/)).toBeTruthy();
    expect(screen.queryByText(/boom/)).toBeNull();
  });
});
