import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { useAuth } from '../auth/AuthProvider';
import { scopeFor } from '../auth/scope';
import { useReminders } from '../features/reminders/RemindersProvider';
import type { ReminderRequest } from '../services/reminders';
import type { Reminder } from '../types/reminders';

import { runGeofenceCycle, setGeofenceCycleTrigger } from './cycle';

/**
 * Keeps the device's monitored location regions in line with the reminders. It renders nothing.
 *
 * It runs one cycle (see `cycle.ts`) on each change: startup once the reminders are loaded, create, edit, complete,
 * delete, snooze, sync and sign-out. It also runs when the app returns to the foreground, which is how an expired
 * snooze is noticed without any reminder change. There is no background polling and no continuous tracking.
 *
 * Errors are swallowed. The next cycle retries.
 */
export function GeofenceSync() {
  const { reminders, ready } = useReminders();
  const { status, user, authRequest } = useAuth();
  const scope = scopeFor(status, user?.id);

  // The latest inputs, so the foreground listener never runs a stale cycle. Updated in an effect, not during render.
  const latest = useRef({ reminders, ready, scope, request: authRequest as ReminderRequest });

  useEffect(() => {
    latest.current = { reminders, ready, scope, request: authRequest as ReminderRequest };
  });

  const cycle = () => {
    const { reminders: list, ready: isReady, scope: current, request } = latest.current;
    // Undefined while the session loads: keep the previous state. Scope-with-reminders waits for the list to load,
    // so a launch never clears regions against an empty list.
    if (current === undefined) return;
    if (current !== null && !isReady) return;
    void runGeofenceCycle({ reminders: list as readonly Reminder[], scope: current, request }).catch(() => undefined);
  };

  useEffect(() => {
    cycle();
  }, [reminders, ready, status, user?.id]);

  useEffect(() => {
    setGeofenceCycleTrigger(cycle);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') cycle();
    });
    return () => {
      subscription.remove();
      setGeofenceCycleTrigger(null);
    };
  }, []);

  return null;
}
