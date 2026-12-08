import { Linking } from 'react-native';
import * as Location from 'expo-location';

/**
 * Location access for location reminders. Reading status never prompts. Requesting is only called from the user's
 * own action (the "Turn on location" button), so a user who has only time reminders is never asked.
 *
 * Order matters: foreground is requested first, and "Always" (background) only after foreground is granted. iOS
 * shows the background prompt once; after a denial the app sends the user to Settings instead of asking again.
 */

export type AccessLevel = 'granted' | 'denied' | 'undetermined';

export type LocationAccess = {
  foreground: AccessLevel;
  background: AccessLevel;
  /** False after a denial or a restriction: the system will not show the prompt again, so Settings is needed. */
  canAskAgain: boolean;
};

function level(status: Location.PermissionStatus | string): AccessLevel {
  if (status === 'granted') return 'granted';
  if (status === 'denied') return 'denied';
  return 'undetermined';
}

export async function readLocationAccess(): Promise<LocationAccess> {
  const [foreground, background] = await Promise.all([
    Location.getForegroundPermissionsAsync(),
    Location.getBackgroundPermissionsAsync(),
  ]);
  return {
    foreground: level(foreground.status),
    background: level(background.status),
    canAskAgain: foreground.canAskAgain && background.canAskAgain,
  };
}

/** Asks for foreground, then background, each only when the previous step was granted. Never throws. */
export async function requestLocationAccess(): Promise<LocationAccess> {
  try {
    const foreground = await Location.requestForegroundPermissionsAsync();
    if (level(foreground.status) === 'granted') {
      await Location.requestBackgroundPermissionsAsync();
    }
  } catch {
    // A failed prompt leaves the status as it is. The caller reads the result below.
  }
  return readLocationAccess().catch(() => ({ foreground: 'undetermined', background: 'undetermined', canAskAgain: false }));
}

export function openLocationSettings(): Promise<void> {
  return Linking.openSettings();
}
