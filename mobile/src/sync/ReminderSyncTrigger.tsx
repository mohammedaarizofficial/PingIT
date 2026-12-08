import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { useAuth } from '../auth/AuthProvider';
import { useReminders } from '../features/reminders/RemindersProvider';
import { getDatabase } from '../storage/database';

import { pullReminders } from './reminderSync';

/**
 * Pulls the signed-in account's reminders from the backend at the points where they are needed: once
 * the account is signed in and stable, and when the app returns to the foreground. It renders nothing.
 * Mount it once, under the auth and reminder providers.
 *
 * It never pulls for the guest scope, never during a pending logout, and never for an account other than
 * the one currently signed in. Overlapping runs for one account are prevented by `pullReminders`.
 * After each committed page the reminder provider is reloaded, so the list shows the stored rows.
 */
export function ReminderSyncTrigger() {
  const { status, user, authRequest } = useAuth();
  const { reload } = useReminders();

  // The latest signed-in account, read by a running pull. A pull for an account that is no longer
  // active stops before it writes anything.
  const stateRef = useRef({ status, userId: user?.id ?? null, timeZone: user?.timezone ?? null });
  useEffect(() => {
    stateRef.current = { status, userId: user?.id ?? null, timeZone: user?.timezone ?? null };
  }, [status, user?.id, user?.timezone]);

  const pull = (scope: string) => {
    void pullReminders(scope, {
      open: getDatabase,
      fetchPage: (path) => authRequest<unknown>(path),
      accountTimeZone: () => (stateRef.current.userId === scope ? stateRef.current.timeZone : null),
      isActive: () => stateRef.current.status === 'signed-in' && stateRef.current.userId === scope,
      onApplied: reload,
    }).catch(() => undefined);
  };
  // Effects call the latest `pull` through this ref, so they re-run only when the account changes. The
  // ref is written in an effect, never during render.
  const pullRef = useRef(pull);
  useEffect(() => {
    pullRef.current = pull;
  });

  const userId = user?.id ?? null;
  useEffect(() => {
    if (status === 'signed-in' && userId !== null) pullRef.current(userId);
  }, [status, userId]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      const current = stateRef.current;
      if (current.status === 'signed-in' && current.userId !== null) pullRef.current(current.userId);
    });
    return () => subscription.remove();
  }, []);

  return null;
}
