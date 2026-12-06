import Constants from 'expo-constants';
import { Platform } from 'react-native';

import type { DeviceMetadata } from '../services/devices';

/**
 * Metadata this device reports about itself when its details are refreshed.
 *
 * - appVersion: the app version from the Expo config (the same source the login uses).
 * - osVersion: Platform.Version, as a string.
 * - model: a GENERIC description. `Constants.deviceName` can be the user's own device name on iOS
 *   (a personal name), so it is deliberately not used here. Expo's model name is not available
 *   without another package, and none is added for this.
 *
 * Returns null when a value is unavailable, so the app never sends an empty or invented field.
 */
export function currentDeviceMetadata(): DeviceMetadata | null {
  const appVersion = Constants.expoConfig?.version;
  const osVersion = Platform.Version === undefined || Platform.Version === null ? '' : String(Platform.Version);
  if (!appVersion || !osVersion) return null;
  return { appVersion, osVersion, model: genericDeviceModel() };
}

/**
 * The one model description this app reports, at login and in metadata updates. It is generic and
 * never the user's device name. `Constants.deviceName` is not used anywhere for the model.
 */
export function genericDeviceModel(): string {
  return Platform.OS === 'ios' ? 'iOS device' : 'Android device';
}
