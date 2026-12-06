import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import RecordScreen from '../../src/features/record/RecordScreen';
import RemindersScreen from '../../src/features/reminders/RemindersScreen';
import { useReminders } from '../../src/features/reminders/RemindersProvider';
import { defaultDueParts } from '../../src/features/reminders/dueTime';
import { colors } from '../../src/theme';
import type { Reminder } from '../../src/types/reminders';
import { Providers } from '../helpers/Providers';

const mockParams = { reminderId: undefined as string | undefined };
jest.mock('expo-router', () => ({
  router: { navigate: jest.fn(), push: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));

// Lets a test read the reminder list that the screens have written.
function Data() {
  const { reminders } = useReminders();
  return <Text testID="data">{JSON.stringify(reminders)}</Text>;
}

function saved(): Reminder[] {
  return JSON.parse(screen.getByTestId('data').props.children as string) as Reminder[];
}

function typeAndPreview(text: string) {
  return fireEvent.changeText(screen.getByLabelText('Or type a reminder'), text);
}

describe('Record: due date and time', () => {
  it('defaults to tomorrow at 09:00 and saves that time', async () => {
    await render(
      <Providers initialReminders={[]}>
        <RecordScreen />
        <Data />
      </Providers>,
    );
    await typeAndPreview('Call the dentist');
    await fireEvent.press(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByLabelText('Date (YYYY-MM-DD)').props.value).toBe(defaultDueParts(new Date()).date);
    expect(screen.getByLabelText('Time (HH:mm)').props.value).toBe('09:00');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(saved()).toEqual([expect.objectContaining({ title: 'Call the dentist', dueAt: `${defaultDueParts(new Date()).date}T09:00` })]);
  });

  it('saves no time when both fields are cleared', async () => {
    await render(
      <Providers initialReminders={[]}>
        <RecordScreen />
        <Data />
      </Providers>,
    );
    await typeAndPreview('Bin day');
    await fireEvent.press(screen.getByRole('button', { name: 'Preview' }));
    await fireEvent.changeText(screen.getByLabelText('Date (YYYY-MM-DD)'), '');
    await fireEvent.changeText(screen.getByLabelText('Time (HH:mm)'), '');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(saved()).toEqual([expect.objectContaining({ title: 'Bin day', dueAt: null })]);
  });

  it.each([
    ['2026-02-31', '09:00', 'Enter a real date as YYYY-MM-DD and a time as HH:mm.'],
    ['2000-01-01', '09:00', 'Choose a time in the future.'],
    ['2999-01-01', '', 'Enter both a date and a time, or leave both empty.'],
  ])('rejects %s %s and saves nothing', async (date, time, message) => {
    await render(
      <Providers initialReminders={[]}>
        <RecordScreen />
        <Data />
      </Providers>,
    );
    await typeAndPreview('Invalid time');
    await fireEvent.press(screen.getByRole('button', { name: 'Preview' }));
    await fireEvent.changeText(screen.getByLabelText('Date (YYYY-MM-DD)'), date);
    await fireEvent.changeText(screen.getByLabelText('Time (HH:mm)'), time);
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText(message)).toBeTruthy();
    expect(saved()).toEqual([]);
  });
});

describe('Reminders list', () => {
  const seeded: Reminder[] = [
    { id: 'r1', title: 'Pick up parcel', description: '', dueAt: '2999-06-01T10:00', completed: false, source: 'user' },
    { id: 'r2', title: 'Water plants', description: '', dueAt: null, completed: true, source: 'user' },
  ];

  it('shows active and completed reminders with their due time', async () => {
    mockParams.reminderId = undefined;
    await render(
      <Providers initialReminders={seeded}>
        <RemindersScreen />
      </Providers>,
    );
    expect(screen.getByText('Active')).toBeTruthy();
    expect(screen.getByText('Completed')).toBeTruthy();
    expect(screen.getByText('Pick up parcel')).toBeTruthy();
    expect(screen.getByText('No time set')).toBeTruthy();
  });

  it('highlights the reminder opened from a notification', async () => {
    mockParams.reminderId = 'r1';
    await render(
      <Providers initialReminders={seeded}>
        <RemindersScreen />
      </Providers>,
    );
    // The selected style is nested inside the row's style array, so compare the serialised style.
    const styleOf = (id: string) => JSON.stringify(screen.getByTestId(`reminder-row-${id}`).props.style);
    expect(styleOf('r1')).toContain(colors.accent);
    expect(styleOf('r2')).not.toContain(colors.accent);
  });

  it('a notification for a reminder that no longer exists selects nothing and does not crash', async () => {
    mockParams.reminderId = 'deleted-id';
    await render(
      <Providers initialReminders={seeded}>
        <RemindersScreen />
      </Providers>,
    );
    expect(screen.getByText('Pick up parcel')).toBeTruthy();
    expect(screen.queryByTestId('reminder-row-deleted-id')).toBeNull();
  });

  it('completing a reminder moves it to the completed section', async () => {
    mockParams.reminderId = undefined;
    await render(
      <Providers initialReminders={seeded}>
        <RemindersScreen />
      </Providers>,
    );
    await fireEvent.press(screen.getAllByRole('button', { name: 'Complete' })[0]);
    expect(screen.getAllByRole('button', { name: 'Mark active' })).toHaveLength(2);
  });

  it('changing the time validates the value and updates the reminder', async () => {
    mockParams.reminderId = undefined;
    await render(
      <Providers initialReminders={seeded}>
        <RemindersScreen />
      </Providers>,
    );
    await fireEvent.press(screen.getAllByRole('button', { name: 'Change time' })[0]);
    await fireEvent.changeText(screen.getByLabelText('Time (HH:mm)'), '25:00');
    await fireEvent.press(screen.getByRole('button', { name: 'Save time' }));
    expect(screen.getByText('Enter a real date as YYYY-MM-DD and a time as HH:mm.')).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText('Time (HH:mm)'), '08:15');
    await fireEvent.press(screen.getByRole('button', { name: 'Save time' }));
    expect(screen.getByText(/08:15/)).toBeTruthy();
    expect(screen.queryByText(/10:00/)).toBeNull();
  });
});
