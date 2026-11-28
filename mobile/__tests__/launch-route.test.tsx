import { renderRouter, screen } from 'expo-router/testing-library';

import { DEMO_REMINDERS } from '../src/demo/reminderFixtures';

// Renders the real app directory (root layout included) at launch.
describe('app launch', () => {
  it('opens on Home, not on the login screen', async () => {
    await renderRouter('./src/app', { initialUrl: '/' });
    expect(await screen.findByText(DEMO_REMINDERS[0].title)).toBeOnTheScreen();
    expect(screen.queryByText(/log in/i)).toBeNull();
    expect(screen.getAllByText('Home').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Record')).toBeTruthy();
  });
});
