import fs from 'fs';
import path from 'path';

import { demoFixturesEnabled } from '../src/demo/config';
import { DEMO_BUILD, RELEASE_BUILD, setBuild } from './helpers/buildConfig';

const root = path.join(__dirname, '..');

describe('demo fixtures are gated by the build', () => {
  it('are off when no build variable is set', () => {
    setBuild({ demoFixtures: false, dev: true });
    expect(demoFixturesEnabled()).toBe(false);
  });

  it('are on only in a development bundle with the variable set', () => {
    setBuild(DEMO_BUILD);
    expect(demoFixturesEnabled()).toBe(true);
  });

  it('stay off in a release bundle even if the variable leaked into it', () => {
    setBuild({ demoFixtures: true, dev: false });
    expect(demoFixturesEnabled()).toBe(false);
  });

  it('stay off in a tester or release bundle with no variable', () => {
    setBuild(RELEASE_BUILD);
    expect(demoFixturesEnabled()).toBe(false);
  });

  it('a development bundle without the variable is off', () => {
    setBuild({ demoFixtures: false, dev: true });
    expect(demoFixturesEnabled()).toBe(false);
  });
});

describe('build configuration files', () => {
  const eas = JSON.parse(fs.readFileSync(path.join(root, 'eas.json'), 'utf8')) as {
    build: Record<string, { env?: Record<string, string> }>;
  };

  it('enables fixtures only in the development profile', () => {
    expect(eas.build.development.env?.EXPO_PUBLIC_DEMO_FIXTURES).toBe('true');
  });

  it.each(['preview', 'production'])('never enables fixtures in the %s profile', (profile) => {
    const env = eas.build[profile]?.env ?? {};
    expect(env.EXPO_PUBLIC_DEMO_FIXTURES).toBeUndefined();
  });

  it('does not enable the demo variable in the committed env template', () => {
    const template = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
    expect(template).not.toMatch(/^\s*EXPO_PUBLIC_DEMO_FIXTURES=/m);
  });
});
