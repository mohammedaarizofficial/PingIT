import { render, screen } from '@testing-library/react-native';

import { LoadingIndicator } from '../../src/components/ui';
import { colors } from '../../src/theme';

describe('LoadingIndicator', () => {
  it('uses the default testID and the accent colour', async () => {
    await render(<LoadingIndicator />);
    expect(screen.getByTestId('loading-indicator').props.color).toBe(colors.accent);
  });
});
