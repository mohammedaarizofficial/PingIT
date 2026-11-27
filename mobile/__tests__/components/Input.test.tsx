import { fireEvent, render, screen } from '@testing-library/react-native';

import { Input } from '../../src/components/ui';

describe('Input', () => {
  it('is reachable by its label and reports text changes', async () => {
    const onChangeText = jest.fn();
    await render(<Input label="Email" value="" onChangeText={onChangeText} placeholder="you@example.com" />);
    expect(screen.getByText('Email')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Email'), 'a@b.co');
    expect(onChangeText).toHaveBeenCalledWith('a@b.co');
  });

  it('shows the error message', async () => {
    await render(<Input label="Email" value="x" onChangeText={() => {}} error="Enter a valid email." />);
    expect(screen.getByText('Enter a valid email.')).toBeTruthy();
  });

  it('shows no error text by default', async () => {
    await render(<Input label="Email" value="" onChangeText={() => {}} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('passes secureTextEntry through', async () => {
    await render(<Input label="Password" value="" onChangeText={() => {}} secureTextEntry />);
    expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(true);
  });

  it('exposes the disabled state when not editable', async () => {
    await render(<Input label="Email" value="" onChangeText={() => {}} editable={false} />);
    expect(screen.getByLabelText('Email').props.accessibilityState).toEqual({ disabled: true });
  });

  it('is not disabled by default', async () => {
    await render(<Input label="Email" value="" onChangeText={() => {}} />);
    expect(screen.getByLabelText('Email').props.accessibilityState).toEqual({ disabled: false });
  });

  it('announces the error with the field and keeps the alert text', async () => {
    await render(<Input label="Email" value="x" onChangeText={() => {}} error="Enter a valid email." />);
    expect(screen.getByLabelText('Email').props.accessibilityHint).toBe('Enter a valid email.');
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});
