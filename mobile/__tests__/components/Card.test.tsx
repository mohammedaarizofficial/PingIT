import { render, screen } from '@testing-library/react-native';

import { Card, Text } from '../../src/components/ui';

describe('Card', () => {
  it('renders its children', async () => {
    await render(
      <Card>
        <Text>Inside the card</Text>
      </Card>,
    );
    expect(screen.getByText('Inside the card')).toBeTruthy();
  });
});
