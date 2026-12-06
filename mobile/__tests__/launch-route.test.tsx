import { renderRouter, screen } from 'expo-router/testing-library';

import { DEMO_REMINDERS } from '../src/demo/reminderFixtures';
import { DEMO_BUILD, RELEASE_BUILD, setBuild } from './helpers/buildConfig';

// Renders the real app directory (root layout, real AuthProvider and reminder store) at launch.
// A fresh install has no session, so the app must open as a guest and make no network request.
describe('app launch (guest-first)', () => {
  let fetchSpy: jest.SpyInstance;
  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.reject(new Error('no network')));
  });
  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('a fresh launch opens Home in guest mode, not on the login screen, with no request', async () => {
    setBuild(RELEASE_BUILD);
    await renderRouter('./src/app', { initialUrl: '/' });
    expect(await screen.findByTestId('guest-card')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Email')).toBeNull(); // no login form
    expect(screen.getAllByText('Home').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Record')).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a release guest sees the guest empty state and never the demo reminders', async () => {
    setBuild(RELEASE_BUILD);
    await renderRouter('./src/app', { initialUrl: '/' });
    expect(await screen.findByText('No guest reminders')).toBeOnTheScreen();
    expect(screen.queryByText(DEMO_REMINDERS[0].title)).toBeNull();
    expect(screen.queryByTestId('demo-notice')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a development guest sees the demo reminders, labelled as demo data', async () => {
    setBuild(DEMO_BUILD);
    await renderRouter('./src/app', { initialUrl: '/' });
    expect(await screen.findByText(DEMO_REMINDERS[0].title)).toBeOnTheScreen();
    expect(screen.getByTestId('demo-notice')).toBeOnTheScreen();
    expect(screen.getAllByTestId('demo-badge').length).toBeGreaterThan(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
