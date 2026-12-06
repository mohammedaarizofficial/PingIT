import { router } from 'expo-router';
import type { NotificationResponse } from 'expo-notifications';
import { useEffect, useRef } from 'react';

import { useAuth } from '../auth/AuthProvider';
import { scopeFor } from '../auth/scope';
import { useReminders } from '../features/reminders/RemindersProvider';
import type { Reminder } from '../types/reminders';
import {
  configureNotificationPlatform,
  getLastNotificationResponse,
  reminderIdFromResponse,
  reconcileNotifications,
  registerNotificationContext,
  subscribeToNotificationResponses,
} from './index';

export { scopeFor };

/**
 * Keeps local notifications in line with the reminder list and the account. It renders nothing.
 * Mount it once, under the auth and reminder providers.
 *
 * - Reconciles only once the reminders for the current scope are loaded (`ready`). A pending logout
 *   (scope null) cancels notifications at once, without waiting.
 * - Reconcile errors are swallowed. Notifications stay as they were and the next change retries.
 * - A tap on a reminder notification opens the Reminders tab with that reminder selected. Duplicate
 *   responses are handled once.
 */
export function NotificationSync() {
  const { reminders, ready } = useReminders();
  const { status, user } = useAuth();
  const scopeRef = useRef<string | null>(null);
  const remindersRef = useRef<readonly Reminder[]>(reminders);

  useEffect(() => {
    // A failing notification module must never take the app down. The reminders still work without it.
    try {
      configureNotificationPlatform();
    } catch {
      // Notifications stay unavailable; scheduling below fails safely too.
    }
    registerNotificationContext(() => ({ reminders: remindersRef.current, scope: scopeRef.current }));
  }, []);

  useEffect(() => {
    remindersRef.current = reminders;
    const next = scopeFor(status, user?.id);
    if (next === undefined) return;
    // Scheduling waits until the reminders have actually been read, so a launch never cancels valid
    // notifications against an empty list. Cancelling for a pending logout does not need to wait.
    if (next !== null && !ready) return;
    scopeRef.current = next;
    reconcileNotifications(reminders, next).catch(() => undefined);
  }, [reminders, ready, status, user?.id]);

  useEffect(() => {
    const handled = new Set<string>();
    const handle = (response: NotificationResponse) => {
      // Malformed or partial responses are ignored. Nothing here may throw into the event listener.
      const request = response?.notification?.request;
      const identifier = request?.identifier;
      if (typeof identifier !== 'string' || handled.has(identifier)) return;
      handled.add(identifier);
      const reminderId = reminderIdFromResponse(request?.content?.data);
      if (reminderId === null) return;
      try {
        // A reminder deleted since the notification fired is simply not selected; the list still opens.
        router.navigate({ pathname: '/reminders', params: { reminderId } });
      } catch {
        // A stale or unroutable tap must never crash the app.
      }
    };
    let unsubscribe: (() => void) | null = null;
    try {
      unsubscribe = subscribeToNotificationResponses(handle);
      getLastNotificationResponse()
        .then((response) => {
          if (response) handle(response);
        })
        .catch(() => undefined);
    } catch {
      // Taps are unavailable if the notification module cannot start. The app keeps working.
    }
    return () => unsubscribe?.();
  }, []);

  return null;
}
