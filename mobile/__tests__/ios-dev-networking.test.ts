import fs from 'fs';
import path from 'path';

import configFn from '../app.config';
import { readApiConfig } from '../src/config/env';

const root = path.join(__dirname, '..');
const eas = JSON.parse(fs.readFileSync(path.join(root, 'eas.json'), 'utf8')) as {
  build: Record<string, { env?: Record<string, string> }>;
};
// RFC 1918 private IPv4 ranges. The test checks the SHAPE of the development origin, not a specific
// machine's address, so a different developer's LAN address never breaks the suite.
const PRIVATE_IPV4 =
  /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})$/;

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

describe('development API URL (EAS profile)', () => {
  const devUrl = eas.build.development.env?.EXPO_PUBLIC_API_BASE_URL ?? '';

  it('the development profile sets a plain-HTTP private-LAN origin on port 4000', () => {
    expect(devUrl).not.toBe('');
    const url = new URL(devUrl);
    expect(url.protocol).toBe('http:');
    expect(url.port).toBe('4000');
    expect(url.pathname).toBe('/');
    expect(url.hostname).toMatch(PRIVATE_IPV4);
  });

  it.each(['preview', 'production'])('does not set a LAN URL in the %s profile', (profile) => {
    expect(eas.build[profile]?.env?.EXPO_PUBLIC_API_BASE_URL).toBeUndefined();
  });

  it('the configured origin is accepted by the app’s own URL validator', () => {
    const result = readApiConfig(devUrl);
    expect(result).toEqual({ ok: true, baseUrl: new URL(devUrl).origin });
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
