import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { AuthProvider } from '../auth/AuthProvider';
import { RecordingProvider } from '../features/record/RecordingProvider';
import { RemindersProvider } from '../features/reminders/RemindersProvider';
import '../i18n';
import { colors } from '../theme';

// The app launches on the tab group (Home). The (auth) screens stay registered and
// reachable from Profile, but nothing forces sign-in at launch.
export const unstable_settings = { initialRouteName: '(tabs)' };

export default function RootLayout() {
  return (
    <AuthProvider>
      <RemindersProvider>
        <RecordingProvider>
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="(auth)" />
        </Stack>
      </RecordingProvider>
      </RemindersProvider>
    </AuthProvider>
  );
}
