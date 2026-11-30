import { fireEvent, render, screen } from '@testing-library/react-native';
import { renderRouter, screen as routerScreen } from 'expo-router/testing-library';

import HomeScreen from '../src/features/home/HomeScreen';
import { DEMO_REMINDERS } from '../src/demo/reminderFixtures';
import { Providers } from './helpers/Providers';

describe('HomeScreen', () => {
  it('groups reminders by date with localised full-date headers', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    const headers = screen.getAllByRole('header').map((el) => el.props.children as string);
    expect(headers).toHaveLength(5);
    expect(headers[0]).toMatch(/^Today · Saturday.*28/);
    expect(headers[1]).toMatch(/^Tomorrow · Sunday.*29/);
    expect(headers[2]).toMatch(/^Monday.*30/);
    expect(headers[3]).toMatch(/^Tuesday.*1/);
    expect(headers[4]).toMatch(/^Thursday.*3/);
    // Only the exact days are labelled.
    expect(headers.filter((h) => h.startsWith('Today'))).toHaveLength(1);
    expect(headers.filter((h) => h.startsWith('Tomorrow'))).toHaveLength(1);
  });

  it('shows every demo title and description in date and time order', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    const titles = screen.getAllByRole('checkbox').map((el) => el.props.accessibilityLabel);
    expect(titles).toEqual([
      'Water the plants',
      'Pick up groceries',
      'Submit project report',
      'Get the car serviced',
      'Call Amaan',
      'Buy a birthday gift',
    ]);
    for (const r of DEMO_REMINDERS) {
      expect(screen.getByText(r.title)).toBeTruthy();
      expect(screen.getByText(r.description)).toBeTruthy();
    }
  });

  it('shows the date and time on each card', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    expect(screen.getByText(/Nov 29 · 17:30$/)).toBeTruthy();
    expect(screen.getByText(/Nov 29 · 19:00$/)).toBeTruthy();
    expect(screen.getByText(/Nov 30 · 10:00$/)).toBeTruthy();
    expect(screen.getByText(/Dec 1 · 11:00$/)).toBeTruthy();
    expect(screen.getByText(/Dec 3 · 16:00$/)).toBeTruthy();
    expect(screen.getByText(/Nov 28 · 08:00$/)).toBeTruthy();
  });

  it('shows no category on the cards', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    expect(screen.queryByText(/Category/)).toBeNull();
    for (const name of ['Shopping', 'Work', 'Personal']) {
      expect(screen.queryByText(new RegExp(name))).toBeNull();
    }
    expect(screen.queryByTestId('icon-shopping', { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByTestId('icon-work', { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByTestId('icon-personal', { includeHiddenElements: true })).toBeNull();
  });

  it('styles the completed reminder differently from pending ones', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    expect(screen.getAllByText('Completed')).toHaveLength(1);
    expect(screen.getAllByText('Pending')).toHaveLength(5);
    expect(screen.getByText('Water the plants')).toHaveStyle({ textDecorationLine: 'line-through' });
    expect(screen.getByText('Pick up groceries').props.style).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ textDecorationLine: 'line-through' })]),
    );
    expect(screen.getByRole('checkbox', { name: 'Water the plants' }).props.accessibilityState.checked).toBe(true);
  });

  it('toggles completion when a card is pressed', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    const card = () => screen.getByRole('checkbox', { name: 'Call Amaan' });
    expect(card().props.accessibilityState.checked).toBe(false);
    await fireEvent.press(card());
    expect(card().props.accessibilityState.checked).toBe(true);
    expect(screen.getAllByText('Completed')).toHaveLength(2);
    await fireEvent.press(card());
    expect(card().props.accessibilityState.checked).toBe(false);
  });

  it('puts reminders without a date in a final "No date" group', async () => {
    const undated = [
      ...DEMO_REMINDERS,
      { id: 'u1', title: 'Someday', description: 'No time', dueAt: null, completed: false, source: 'user' as const },
    ];
    await render(<HomeScreen />, {
      wrapper: ({ children }) => <Providers initialReminders={undated}>{children}</Providers>,
    });
    const headers = screen.getAllByRole('header').map((el) => el.props.children);
    expect(headers[headers.length - 1]).toBe('No date');
    const titles = screen.getAllByRole('checkbox').map((el) => el.props.accessibilityLabel);
    expect(titles[titles.length - 1]).toBe('Someday');
  });

  it('keeps the dev link in development', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    expect(screen.getByText('Open backend diagnostic')).toBeTruthy();
  });

  it('shows the empty state with an empty store', async () => {
    await render(<HomeScreen />, {
      wrapper: ({ children }) => <Providers initialReminders={[]}>{children}</Providers>,
    });
    expect(screen.getByText('No reminders yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Record a reminder' })).toBeTruthy();
    expect(screen.queryAllByRole('header')).toHaveLength(0);
  });

  it('navigates to /record from the empty-state button', async () => {
    await renderRouter(
      {
        index: () => (
          <Providers initialReminders={[]}>
            <HomeScreen />
          </Providers>
        ),
        record: () => null,
      },
      { initialUrl: '/' },
    );
    await fireEvent.press(routerScreen.getByRole('button', { name: 'Record a reminder' }));
    expect(routerScreen).toHavePathname('/record');
  });
});
