import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { DEMO_REMINDERS } from '../../src/demo/reminderFixtures';
import { RecordingProvider } from '../../src/features/record/RecordingProvider';
import { RemindersProvider } from '../../src/features/reminders/RemindersProvider';
import type { Reminder } from '../../src/types/reminders';

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

/**
 * Test providers. The demo fixtures are the default list for tests only. The app itself starts with an
 * empty list unless the build enables the demo (see the root layout and demo/config.ts).
 */
export function Providers({
  children,
  initialReminders = DEMO_REMINDERS,
}: {
  children: ReactNode;
  initialReminders?: readonly Reminder[];
}) {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <RemindersProvider initialReminders={initialReminders}>
        <RecordingProvider>{children}</RecordingProvider>
      </RemindersProvider>
    </SafeAreaProvider>
  );
}
