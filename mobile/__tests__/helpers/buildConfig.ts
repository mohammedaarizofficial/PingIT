// Controls the build-time demo switch for one test. demo/config.ts reads the variable and
// `__DEV__` at call time, so a test can simulate a development, preview or release bundle.
type Build = { demoFixtures: boolean; dev: boolean };

const globals = globalThis as { __DEV__?: boolean };

export function setBuild({ demoFixtures, dev }: Build) {
  if (demoFixtures) process.env.EXPO_PUBLIC_DEMO_FIXTURES = 'true';
  else delete process.env.EXPO_PUBLIC_DEMO_FIXTURES;
  globals.__DEV__ = dev;
}

/** Back to the test default: no demo variable, development bundle. */
export function resetBuild() {
  delete process.env.EXPO_PUBLIC_DEMO_FIXTURES;
  globals.__DEV__ = true;
}

/** Development build with the demo variable on: the only configuration where fixtures show. */
export const DEMO_BUILD: Build = { demoFixtures: true, dev: true };
/** Tester, preview or release: release bundle, no demo variable. */
export const RELEASE_BUILD: Build = { demoFixtures: false, dev: false };
