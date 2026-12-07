import fs from 'fs';
import path from 'path';

import configFn from '../app.config';
import { readApiConfig } from '../src/config/env';

const root = path.join(__dirname, '..');
const EAS_TEXT = fs.readFileSync(path.join(root, 'eas.json'), 'utf8');
const eas = JSON.parse(EAS_TEXT) as {
  build: Record<string, { environment?: string; env?: Record<string, string> }>;
};
// A private (RFC 1918) IPv4 address. eas.json must never contain one: a machine's LAN address is not committed.
const PRIVATE_IPV4_ANYWHERE = /\b(10|172\.(1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}\b/;

const staticConfig = {
  name: 'PingIT',
  slug: 'pingit',
  ios: { bundleIdentifier: 'com.aarizzz.pingit', infoPlist: { NSMicrophoneUsageDescription: 'mic' } },
} as never;

const resolve = (profile: string | undefined) => {
  const previous = process.env.EAS_BUILD_PROFILE;
  if (profile === undefined) delete process.env.EAS_BUILD_PROFILE;
  else process.env.EAS_BUILD_PROFILE = profile;
  try {
    return configFn({ config: staticConfig } as never);
  } finally {
    if (previous === undefined) delete process.env.EAS_BUILD_PROFILE;
    else process.env.EAS_BUILD_PROFILE = previous;
  }
};

describe('EAS configuration (eas.json)', () => {
  it('keeps the development, preview and production profiles', () => {
    expect(Object.keys(eas.build).sort()).toEqual(['development', 'preview', 'production']);
  });

  it('the development profile uses the EAS development environment', () => {
    expect(eas.build.development.environment).toBe('development');
  });

  it('the development profile does not commit an API origin; it comes from the EAS environment variable', () => {
    expect(eas.build.development.env?.EXPO_PUBLIC_API_BASE_URL).toBeUndefined();
  });

  it('eas.json contains no network address (no URL and no private IPv4 literal)', () => {
    expect(EAS_TEXT).not.toMatch(/https?:\/\//);
    expect(EAS_TEXT).not.toMatch(PRIVATE_IPV4_ANYWHERE);
  });

  it('keeps the demo flag in the development profile only', () => {
    expect(eas.build.development.env?.EXPO_PUBLIC_DEMO_FIXTURES).toBe('true');
    expect(eas.build.preview.env).toBeUndefined();
    expect(eas.build.production.env).toBeUndefined();
  });

  it.each(['preview', 'production'])('the %s profile sets no API origin and no environment', (profile) => {
    expect(eas.build[profile]?.env?.EXPO_PUBLIC_API_BASE_URL).toBeUndefined();
    expect(eas.build[profile]?.environment).toBeUndefined();
  });
});

describe('local development origin (mobile/.env workflow)', () => {
  it('is documented in .env.example and is not read from eas.json', () => {
    const example = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
    expect(example).toMatch(/^EXPO_PUBLIC_API_BASE_URL=/m);
    expect(EAS_TEXT).not.toContain('EXPO_PUBLIC_API_BASE_URL');
  });

  it('an origin of the documented form is accepted by the app’s URL validator', () => {
    expect(readApiConfig('http://example.test:4000')).toEqual({ ok: true, baseUrl: 'http://example.test:4000' });
  });
});

describe('development-only iOS ATS exception (app.config.ts)', () => {
  it('adds local-networking ATS only for the development profile', () => {
    expect(resolve('development').ios?.infoPlist?.NSAppTransportSecurity).toEqual({ NSAllowsLocalNetworking: true });
  });

  it('adds a non-empty local-network usage description only for the development profile', () => {
    const description = resolve('development').ios?.infoPlist?.NSLocalNetworkUsageDescription;
    expect(typeof description).toBe('string');
    expect((description as string).trim().length).toBeGreaterThan(0);
  });

  it.each(['preview', 'production', undefined])('leaves ATS unset for profile %s', (profile) => {
    expect(resolve(profile).ios?.infoPlist?.NSAppTransportSecurity).toBeUndefined();
  });

  it.each(['preview', 'production', undefined])('adds no local-network description for profile %s', (profile) => {
    expect(resolve(profile).ios?.infoPlist?.NSLocalNetworkUsageDescription).toBeUndefined();
  });

  it('never enables arbitrary HTTP loads in any profile', () => {
    for (const profile of ['development', 'preview', 'production', undefined]) {
      const ats = resolve(profile).ios?.infoPlist?.NSAppTransportSecurity as Record<string, unknown> | undefined;
      expect(ats?.NSAllowsArbitraryLoads).toBeUndefined();
    }
  });

  it('keeps the existing iOS identity and permission strings in every profile', () => {
    for (const profile of ['development', 'preview', 'production', undefined]) {
      const config = resolve(profile);
      expect(config.ios?.bundleIdentifier).toBe('com.aarizzz.pingit');
      expect(config.ios?.infoPlist?.NSMicrophoneUsageDescription).toBe('mic');
    }
  });
});
