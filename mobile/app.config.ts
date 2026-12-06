import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Dynamic Expo config. It wraps the static `app.json` and changes nothing else.
 *
 * The only addition is an iOS App Transport Security exception for LOCAL networking, and it is
 * applied only to the EAS `development` build profile (EAS sets EAS_BUILD_PROFILE on every build).
 * That lets the development build reach the developer's backend on the local network over plain
 * HTTP. Preview, production and local runs without a profile get the unchanged static config, so
 * ATS stays fully enforced there.
 *
 * `NSAllowsLocalNetworking` does not allow arbitrary internet HTTP. It is the narrow key for
 * local-network hosts. It is not a global `NSAllowsArbitraryLoads`.
 */
export default ({ config }: ConfigContext): Partial<ExpoConfig> => {
  if (process.env.EAS_BUILD_PROFILE !== 'development') return config;

  return {
    ...config,
    ios: {
      ...config.ios,
      infoPlist: {
        ...config.ios?.infoPlist,
        // iOS 14+ asks for this before the app may reach devices on the local network. Without it the
        // connection to the development server fails with no prompt. Development builds only.
        NSLocalNetworkUsageDescription:
          'PingIT development builds connect to your local PingIT development server on this network for testing.',
        NSAppTransportSecurity: {
          NSAllowsLocalNetworking: true,
        },
      },
    },
  };
};
