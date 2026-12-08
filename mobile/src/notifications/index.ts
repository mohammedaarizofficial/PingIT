import i18n from '../i18n';
import { expoNotifier } from './expoNotifier';
import { NotificationScheduler, type GeofenceOutcome, type SchedulerContext } from './scheduler';
import { createSqliteStore } from './store';
import type { NotificationPermission } from './types';

export type { GeofenceOutcome, SchedulerContext } from './scheduler';
export type { NotificationPermission } from './types';
export { configureNotificationPlatform, subscribeToNotificationResponses, getLastNotificationResponse, openNotificationSettings } from './expoNotifier';

/** A geofence notification for the same reminder and place is not repeated within this window. */
export const GEOFENCE_COOLDOWN_MS = 10 * 60 * 1000;

/**
 * The single notification service. The app reaches it through `NotificationSync` (which keeps it
 * in line with the reminder list and the account), and the future geofencing module reaches it
 * through `notifyGeofenceReminderEntered`.
 */
let context: () => SchedulerContext = () => ({ reminders: [], scope: null });

const scheduler = new NotificationScheduler({
  notifier: expoNotifier,
  store: createSqliteStore(),
  context: () => context(),
  now: () => Date.now(),
  cooldownMs: GEOFENCE_COOLDOWN_MS,
  copy: () => ({
    timeBody: i18n.t('notifications.time.body'),
    geofenceBody: i18n.t('notifications.geofence.body'),
  }),
});

/** Registered once by `NotificationSync`. It returns the reminders and scope the service acts on. */
export function registerNotificationContext(source: () => SchedulerContext): void {
  context = source;
}

/** Brings the scheduled notifications in line with the reminders for `scope` (null cancels them all). */
export function reconcileNotifications(
  reminders: SchedulerContext['reminders'],
  scope: string | null,
): Promise<void> {
  return scheduler.reconcile(reminders, scope);
}

export function cancelAllNotifications(): Promise<void> {
  return scheduler.cancelAll();
}

/**
 * Entry point for geofencing. Call it when a monitored place is entered. It needs only the reminder
 * id and an opaque place id. It never receives or stores coordinates, and it never registers regions.
 */
export function notifyGeofenceReminderEntered(
  reminderId: string,
  placeId: string,
  source?: SchedulerContext,
): Promise<GeofenceOutcome> {
  return scheduler.notifyGeofenceReminderEntered(reminderId, placeId, source);
}

/** Routing data of a reminder notification, or null for anything else. */
export function reminderIdFromResponse(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null;
  const record = data as Record<string, unknown>;
  return record.kind === 'reminder' && typeof record.reminderId === 'string' ? record.reminderId : null;
}

/** The current system permission. It never prompts. Use `reconcileNotifications` to request it. */
export function getNotificationPermission(): Promise<NotificationPermission> {
  return expoNotifier.getPermission();
}
