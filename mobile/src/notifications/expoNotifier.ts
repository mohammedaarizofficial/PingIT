import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Linking, Platform } from 'react-native';

import type { Notifier, NotificationContent, NotificationPermission } from './types';

/** expo-notifications implementation of `Notifier`. This is the only file that imports the module. */

const ANDROID_CHANNEL = 'reminders';

function toPermission(status: string): NotificationPermission {
  if (status === 'granted') return 'granted';
  if (status === 'denied') return 'denied';
  return 'undetermined';
}

function toExpoContent(content: NotificationContent): Notifications.NotificationContentInput {
  return { title: content.title, body: content.body, data: content.data, sound: 'default' };
}

export const expoNotifier: Notifier = {
  async getPermission() {
    const { status } = await Notifications.getPermissionsAsync();
    return toPermission(status);
  },
  async requestPermission() {
    const { status } = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowSound: true, allowBadge: false },
    });
    return toPermission(status);
  },
  async schedule(content, fireAt) {
    return Notifications.scheduleNotificationAsync({
      content: toExpoContent(content),
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: fireAt,
        channelId: ANDROID_CHANNEL,
      },
    });
  },
  async present(content) {
    return Notifications.scheduleNotificationAsync({ content: toExpoContent(content), trigger: null });
  },
  async cancel(notificationId) {
    await Notifications.cancelScheduledNotificationAsync(notificationId);
  },
};

/** Foreground presentation and the Android channel. Safe to call more than once. */
export function configureNotificationPlatform(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
  if (Platform.OS === 'android') {
    void Notifications.setNotificationChannelAsync(ANDROID_CHANNEL, {
      name: 'Reminders',
      importance: AndroidImportance.HIGH,
    });
  }
}

export function openNotificationSettings(): Promise<void> {
  return Linking.openSettings();
}

/**
 * Taps on a notification, both while the app is running and after a cold launch from one. The
 * same response can arrive through both paths, so callers de-duplicate by request identifier.
 */
export function subscribeToNotificationResponses(
  onResponse: (response: Notifications.NotificationResponse) => void,
): () => void {
  const subscription = Notifications.addNotificationResponseReceivedListener(onResponse);
  return () => {
    // Cleanup must never throw, even when the platform hands back an unexpected subscription.
    try {
      subscription.remove();
    } catch {
      // Already removed, or not a real subscription.
    }
  };
}

export async function getLastNotificationResponse(): Promise<Notifications.NotificationResponse | null> {
  return Notifications.getLastNotificationResponse();
}
