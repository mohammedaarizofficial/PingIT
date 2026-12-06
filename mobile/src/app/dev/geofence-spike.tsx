import { Redirect } from 'expo-router';
import type { ComponentType } from 'react';

// Feasibility spike (throwaway). Enabled ONLY when EXPO_PUBLIC_GEOFENCE_SPIKE=true is set at bundle
// time. Without the flag the route redirects home and the spike module is never used.
export default function GeofenceSpikeRoute() {
  if (process.env.EXPO_PUBLIC_GEOFENCE_SPIKE !== 'true') return <Redirect href="/" />;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const SpikeScreen = require('../../../spikes/geofence/SpikeScreen').default as ComponentType;
  return <SpikeScreen />;
}
