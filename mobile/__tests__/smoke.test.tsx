import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

// Verifies the Jest + jest-expo + React Native Testing Library environment can render.
describe('test environment', () => {
  it('renders a React Native component with Testing Library', async () => {
    await render(<Text>PingIT smoke test</Text>);
    expect(screen.getByText('PingIT smoke test')).toBeTruthy();
  });
});
