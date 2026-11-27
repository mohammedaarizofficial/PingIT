import { Redirect } from 'expo-router';
import type { ComponentType } from 'react';

// Module 0 diagnostic. Development builds only. The feature module is required inside
// the __DEV__ branch so release bundles do not reference it.
export default function DevHealthRoute() {
  if (!__DEV__) return <Redirect href="/" />;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const HealthScreen = require('../../features/dev-health/HealthScreen').default as ComponentType;
  return <HealthScreen />;
}
