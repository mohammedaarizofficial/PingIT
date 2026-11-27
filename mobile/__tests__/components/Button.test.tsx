import { fireEvent, render, screen } from '@testing-library/react-native';

import { Button } from '../../src/components/ui';

describe('Button', () => {
  it('calls onPress when pressed', async () => {
    const onPress = jest.fn();
    await render(<Button label="Save" onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('does not fire onPress when disabled', async () => {
    const onPress = jest.fn();
    await render(<Button label="Save" onPress={onPress} disabled />);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button.props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('shows the indicator and disables the button while loading', async () => {
    const onPress = jest.fn();
    await render(<Button label="Save" onPress={onPress} loading />);
    expect(screen.getByTestId('loading-indicator')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button.props.accessibilityState).toMatchObject({ disabled: true, busy: true });
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('has no indicator when idle and exposes the button role', async () => {
    await render(<Button label="Save" variant="secondary" />);
    expect(screen.queryByTestId('loading-indicator')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' }).props.accessibilityState.disabled).toBe(false);
  });
});
