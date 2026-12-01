import type { SessionInfo } from './protocol';

export const DEFAULT_DEVPULSE_PORT = 9090;
export const ANDROID_EMULATOR_HOST = '10.0.2.2';
export const DEFAULT_LOCAL_HOST = 'localhost';

export interface ReactNativeEnvironment {
  platformOS: string;
  platformVersion?: string;
  scriptUrl?: string;
  reactNativeVersion?: string;
}

interface ReactNativeModuleShape {
  Platform?: {
    OS?: string;
    Version?: string | number;
    constants?: {
      reactNativeVersion?: {
        major?: number;
        minor?: number;
        patch?: number;
      };
    };
  };
  NativeModules?: {
    SourceCode?: {
      scriptURL?: string;
    };
  };
}

export function extractHostnameFromUrl(rawUrl?: string): string | undefined {
  if (!rawUrl) {
    return undefined;
  }
  const match = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/:?#]+)/.exec(rawUrl);
  const host = match?.[1];
  if (!host || host === 'localhost' || host === '127.0.0.1') {
    return undefined;
  }
  return host;
}

export function resolveDevHost(env: Pick<ReactNativeEnvironment, 'platformOS' | 'scriptUrl'>): string {
  const metroHost = extractHostnameFromUrl(env.scriptUrl);
  if (metroHost) {
    return metroHost;
  }
  if (env.platformOS === 'android') {
    return ANDROID_EMULATOR_HOST;
  }
  return DEFAULT_LOCAL_HOST;
}

function readReactNativeModule(): ReactNativeModuleShape | undefined {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native') as ReactNativeModuleShape;
  } catch {
    return undefined;
  }
}

export function detectReactNativeEnvironment(): ReactNativeEnvironment {
  const rn = readReactNativeModule();
  if (!rn) {
    return { platformOS: 'unknown' };
  }

  const os = rn.Platform?.OS ?? 'unknown';
  const version = rn.Platform?.Version !== undefined ? String(rn.Platform.Version) : undefined;
  const scriptUrl = rn.NativeModules?.SourceCode?.scriptURL;
  const rnVer = rn.Platform?.constants?.reactNativeVersion;
  const reactNativeVersion =
    rnVer && typeof rnVer.major === 'number'
      ? `${rnVer.major}.${rnVer.minor ?? 0}.${rnVer.patch ?? 0}`
      : undefined;

  return {
    platformOS: os,
    platformVersion: version,
    scriptUrl,
    reactNativeVersion,
  };
}

export function createSessionInfo(
  sessionId: string,
  appName: string,
  env: ReactNativeEnvironment,
): SessionInfo {
  return {
    sessionId,
    appName,
    platform: env.platformOS,
    platformVersion: env.platformVersion,
    reactNativeVersion: env.reactNativeVersion,
    connectedAt: Date.now(),
  };
}
