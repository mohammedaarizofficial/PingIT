/** Platform-neutral notification types. The scheduler depends only on these. */

export type NotificationPermission = 'granted' | 'denied' | 'undetermined';

export type NotificationContent = {
  title: string;
  body: string;
  /** Routing data only. It never holds coordinates or place names. */
  data: { kind: 'reminder'; reminderId: string; source: 'time' | 'geofence' };
};

/** The subset of expo-notifications that the scheduler uses. Tests replace it with a fake. */
export interface Notifier {
  getPermission(): Promise<NotificationPermission>;
  requestPermission(): Promise<NotificationPermission>;
  /** Schedules a one-off notification for `fireAt`. Returns the platform identifier. */
  schedule(content: NotificationContent, fireAt: Date): Promise<string>;
  /** Presents a notification immediately. Returns the platform identifier. */
  present(content: NotificationContent): Promise<string>;
  cancel(notificationId: string): Promise<void>;
}

/** Copy used for notifications. Resolved at call time so the current language is used. */
export type NotificationCopy = { timeBody: string; geofenceBody: string };
