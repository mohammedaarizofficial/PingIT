import { StyleSheet } from 'react-native';
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react-native';

import { DEMO_REMINDERS } from '../src/demo/reminderFixtures';
import HomeScreen from '../src/features/home/HomeScreen';
import { useReminders } from '../src/features/reminders/RemindersProvider';
import { colors } from '../src/theme';
import { filterReminders } from '../src/utils/reminderSearch';
import { Providers } from './helpers/Providers';

const search = () => screen.getByLabelText('Search reminders');
const cards = () => screen.queryAllByRole('checkbox').map((el) => el.props.accessibilityLabel);
const card = (title: string) => screen.getByRole('checkbox', { name: title });
const action = (title: string, actionName: 'complete' | 'delete') =>
  fireEvent(card(title), 'accessibilityAction', { nativeEvent: { actionName } });

describe('Home search', () => {
  it('shows a search field with an icon and placeholder, above the list', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    expect(search().props.placeholder).toBe('Search reminders');
    expect(screen.getByTestId('icon-search', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
    expect(cards()).toHaveLength(6);
  });

  it('has no border on the search field (surface fill and clear button only)', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    await fireEvent.changeText(search(), 'milk');
    const row = StyleSheet.flatten(search().parent!.props.style);
    expect(row.borderWidth).toBeUndefined();
    expect(row.borderColor).toBeUndefined();
    expect(row.backgroundColor).toBe(colors.surface);
    const input = StyleSheet.flatten(search().props.style);
    expect(input.borderWidth).toBeUndefined();
    expect(input.borderColor).toBeUndefined();
    const clear = StyleSheet.flatten(screen.getByRole('button', { name: 'Clear search' }).props.style);
    expect(clear.borderWidth).toBeUndefined();
    expect(clear).toMatchObject({ width: 44, height: 44 });
  });

  it('matches the title, case-insensitively', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    await fireEvent.changeText(search(), 'CAR');
    expect(cards()).toEqual(['Get the car serviced']);
  });

  it('matches the description', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    await fireEvent.changeText(search(), 'milk');
    expect(cards()).toEqual(['Pick up groceries']);
  });

  it('matches title and description only, not the category, and trims the query', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    await fireEvent.changeText(search(), '  plans  ');
    expect(cards()).toEqual(['Call Amaan']);
    await fireEvent.changeText(search(), 'shopping'); // a category, not in any title or description
    expect(cards()).toEqual([]);
    await fireEvent.changeText(search(), 'work');
    expect(cards()).toEqual([]);
  });

  it('keeps the date grouping for the filtered results', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    await fireEvent.changeText(search(), 'the');
    expect(cards()).toEqual(['Water the plants', 'Submit project report', 'Get the car serviced', 'Buy a birthday gift']);
    const headers = screen.getAllByRole('header').map((el) => el.props.children as string);
    expect(headers).toHaveLength(4);
    expect(headers[0]).toMatch(/^Today · Saturday.*28/);
    expect(headers[1]).toMatch(/^Tomorrow · Sunday.*29/);
    expect(headers[2]).toMatch(/^Monday.*30/);
    expect(headers[3]).toMatch(/^Thursday.*3/);
  });

  it('clears with the close icon', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    await fireEvent.changeText(search(), 'milk');
    expect(cards()).toHaveLength(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Clear search' }));
    expect(search().props.value).toBe('');
    expect(cards()).toHaveLength(6);
  });

  it('shows an empty state echoing the query, and its Clear search button resets the list', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    await fireEvent.changeText(search(), '  zzz ');
    expect(screen.getByText('No matching reminders')).toBeTruthy();
    expect(screen.getByText('Nothing matches "zzz".')).toBeTruthy();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    // The field stays mounted, so the keyboard stays open.
    expect(search().props.value).toBe('  zzz ');
    expect(screen.getAllByRole('button', { name: 'Clear search' })).toHaveLength(2); // icon and button
    await fireEvent.press(within(screen.getByTestId('search-empty')).getByRole('button', { name: 'Clear search' }));
    expect(cards()).toHaveLength(6);
    expect(screen.queryByText('No matching reminders')).toBeNull();
  });
});

describe('filterReminders', () => {
  it('returns the input for a blank query and filters by text otherwise', () => {
    expect(filterReminders(DEMO_REMINDERS, '   ')).toBe(DEMO_REMINDERS);
    expect(filterReminders(DEMO_REMINDERS, 'amaan').map((r) => r.id)).toEqual(['demo-4']);
  });
});

describe('Home swipe actions (through accessibility actions)', () => {
  it('exposes both actions on pending cards and only delete on completed cards', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    for (const el of screen.getAllByRole('checkbox')) {
      const completed = el.props.accessibilityLabel === 'Water the plants';
      expect(el.props.accessibilityActions).toEqual(
        completed
          ? [{ name: 'delete', label: 'Delete reminder' }]
          : [
              { name: 'complete', label: 'Mark as completed' },
              { name: 'delete', label: 'Delete reminder' },
            ],
      );
    }
  });

  it('on a completed card the delete action still opens the modal and complete does nothing', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    await action('Water the plants', 'complete');
    expect(screen.queryByText('Delete reminder')).toBeNull();
    expect(screen.getAllByText('Completed')).toHaveLength(1);
    await action('Water the plants', 'delete');
    expect(screen.getByText("Are you sure you want to delete 'Water the plants'?")).toBeTruthy();
  });

  it('centres the title, and puts Cancel and Delete side by side with equal width', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    await action('Call Amaan', 'delete');
    const title = screen.getByText('Delete reminder');
    expect(StyleSheet.flatten(title.props.style)).toMatchObject({ textAlign: 'center' });
    expect(StyleSheet.flatten(screen.getByTestId('delete-title-wrap').props.style)).toMatchObject({
      alignItems: 'center',
      alignSelf: 'stretch',
    });
    const row = screen.getByTestId('delete-actions');
    expect(StyleSheet.flatten(row.props.style)).toMatchObject({ flexDirection: 'row' });
    const cancel = within(row).getByRole('button', { name: 'Cancel' });
    const confirm = within(row).getByRole('button', { name: 'Delete' });
    expect(cancel.parent!.parent).toBe(confirm.parent!.parent); // both buttons share the row
    expect(StyleSheet.flatten(cancel.parent!.props.style)).toMatchObject({ flex: 1 });
    expect(StyleSheet.flatten(confirm.parent!.props.style)).toMatchObject({ flex: 1 });
    expect(StyleSheet.flatten(cancel.props.style).minHeight).toBeGreaterThanOrEqual(44);
    expect(StyleSheet.flatten(confirm.props.style).minHeight).toBeGreaterThanOrEqual(44);
    // Cancel first, then Delete.
    const labels = within(row)
      .getAllByRole('button')
      .map((el) => el.props.accessibilityLabel);
    expect(labels).toEqual(['Cancel', 'Delete']);
  });

  it('keeps Cancel and Delete wired to their handlers in the row layout', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    await action('Call Amaan', 'delete');
    await fireEvent.press(within(screen.getByTestId('delete-actions')).getByRole('button', { name: 'Cancel' }));
    expect(cards()).toHaveLength(6);
    await action('Call Amaan', 'delete');
    await fireEvent.press(within(screen.getByTestId('delete-actions')).getByRole('button', { name: 'Delete' }));
    expect(cards()).toHaveLength(5);
  });

  it('the delete dialog and its backdrop are fully opaque', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    await action('Call Amaan', 'delete');
    const dialog = StyleSheet.flatten(screen.getByTestId('delete-dialog').props.style);
    const backdrop = StyleSheet.flatten(screen.getByTestId('delete-backdrop').props.style);
    expect(dialog.backgroundColor).toBe(colors.surface);
    expect(backdrop.backgroundColor).toBe(colors.background);
    expect(dialog.opacity ?? 1).toBe(1);
    expect(backdrop.opacity ?? 1).toBe(1);
    expect(colors.surface).toMatch(/^#[0-9A-F]{6}$/); // no alpha channel
    expect(colors.background).toMatch(/^#[0-9A-F]{6}$/);
  });

  it('"Mark as completed" completes the reminder, and doing it again changes nothing', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    expect(card('Call Amaan').props.accessibilityState.checked).toBe(false);
    await action('Call Amaan', 'complete');
    expect(card('Call Amaan').props.accessibilityState.checked).toBe(true);
    expect(screen.getAllByText('Completed')).toHaveLength(2);
    await action('Call Amaan', 'complete');
    expect(card('Call Amaan').props.accessibilityState.checked).toBe(true);
    expect(screen.getAllByText('Completed')).toHaveLength(2);
    expect(screen.getByText('Call Amaan')).toHaveStyle({ textDecorationLine: 'line-through' });
  });

  it('the provider keeps the same state reference when completing a completed reminder', async () => {
    const { result } = await renderHook(() => useReminders(), { wrapper: Providers });
    const initial = result.current.reminders;
    await act(async () => result.current.completeReminder('demo-6')); // already completed
    expect(result.current.reminders).toBe(initial);
    await act(async () => result.current.completeReminder('demo-1'));
    expect(result.current.reminders).not.toBe(initial);
    const after = result.current.reminders;
    await act(async () => result.current.completeReminder('demo-1'));
    expect(result.current.reminders).toBe(after);
  });

  it('"Delete reminder" opens the modal for that reminder and does not delete it', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    expect(screen.queryByText('Delete reminder')).toBeNull();
    await action('Call Amaan', 'delete');
    expect(screen.getByText('Delete reminder')).toBeTruthy();
    expect(screen.getByText("Are you sure you want to delete 'Call Amaan'?")).toBeTruthy();
    expect(cards()).toHaveLength(6);
  });

  it('Cancel closes the modal and keeps the reminder', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    await action('Call Amaan', 'delete');
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Delete reminder')).toBeNull();
    expect(cards()).toHaveLength(6);
    expect(screen.getByText('Call Amaan')).toBeTruthy();
  });

  it('Delete removes only that reminder, even with several shown', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    await action('Buy a birthday gift', 'delete');
    expect(screen.getByText("Are you sure you want to delete 'Buy a birthday gift'?")).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.queryByText('Delete reminder')).toBeNull();
    expect(cards()).toEqual([
      'Water the plants',
      'Pick up groceries',
      'Submit project report',
      'Get the car serviced',
      'Call Amaan',
    ]);
  });

  it('works on the filtered list, and deleting the last match shows the empty state', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    await fireEvent.changeText(search(), 'amaan');
    await action('Call Amaan', 'delete');
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByText('No matching reminders')).toBeTruthy();
    await fireEvent.changeText(search(), '');
    expect(cards()).toHaveLength(5);
  });
});
