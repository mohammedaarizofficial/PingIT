import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { AuthProvider } from '../auth/AuthProvider';
import { demoFixturesEnabled } from '../demo/config';
import { DEMO_REMINDERS } from '../demo/reminderFixtures';
import { RecordingProvider } from '../features/record/RecordingProvider';
import { ScopedRemindersProvider } from '../features/reminders/RemindersProvider';
import '../i18n';
// Production geofence task (M15B3). Defined at module scope and NOT gated by the spike flag, so a background
// region event finds it defined even on a headless launch, before any component mounts.
import '../geofence/task';
import { GeofenceSync } from '../geofence/GeofenceSync';
import { NotificationSync } from '../notifications/NotificationSync';
import { ReminderSyncTrigger } from '../sync/ReminderSyncTrigger';
import { colors } from '../theme';

// Feasibility spike (throwaway). Defines the background geofence task at module scope, so a relaunch
// for a geofence event finds it registered. Runs only when EXPO_PUBLIC_GEOFENCE_SPIKE=true at bundle time.
if (process.env.EXPO_PUBLIC_GEOFENCE_SPIKE === 'true') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('../../spikes/geofence/task');
}

// The app launches on the tab group (Home). The (auth) screens stay registered and
// reachable from Profile, but nothing forces sign-in at launch.
export const unstable_settings = { initialRouteName: '(tabs)' };

export default function RootLayout() {
  return (
    <AuthProvider>
      {/* Guest demo data only when this build enables it; otherwise the list is empty. */}
      <ScopedRemindersProvider initialReminders={demoFixturesEnabled() ? DEMO_REMINDERS : []}>
        <RecordingProvider>
        <NotificationSync />
        <GeofenceSync />
        <ReminderSyncTrigger />
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="(auth)" />
          <Stack.Screen name="(account)" />
        </Stack>
      </RecordingProvider>
      </ScopedRemindersProvider>
    </AuthProvider>
  );
}
