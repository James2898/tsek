export type DeviceMode = "desktop" | "mobile-readonly";

export interface DeviceModeState {
  mode: DeviceMode;
  isMobileDevice: boolean;
  isDesktop: boolean;
}

export interface DeviceEnvironment {
  userAgent?: string;
  userAgentDataMobile?: boolean;
  maxTouchPoints?: number;
  matchMedia?: (query: string) => Pick<MediaQueryList, "matches">;
}

interface NavigatorWithUAData extends Navigator {
  userAgentData?: {
    mobile?: boolean;
  };
}

export const DEVICE_MEDIA_QUERIES = [
  "(pointer: fine)",
  "(any-pointer: fine)",
  "(pointer: coarse)",
  "(hover: none)",
] as const;

const MOBILE_USER_AGENT_PATTERN =
  /iPhone|iPad|iPod|Android.*Mobile|Windows Phone|BlackBerry|BB10|Opera Mini|IEMobile/i;

const DESKTOP_STATE: DeviceModeState = Object.freeze({
  mode: "desktop",
  isMobileDevice: false,
  isDesktop: true,
});

const MOBILE_STATE: DeviceModeState = Object.freeze({
  mode: "mobile-readonly",
  isMobileDevice: true,
  isDesktop: false,
});

function readGlobalMatchMedia():
  | ((query: string) => Pick<MediaQueryList, "matches">)
  | undefined {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return undefined;
  }
  return window.matchMedia.bind(window);
}

function queryMatches(
  matchMediaFn:
    | ((query: string) => Pick<MediaQueryList, "matches">)
    | undefined,
  query: string,
): boolean {
  if (typeof matchMediaFn !== "function") {
    return false;
  }
  try {
    return Boolean(matchMediaFn(query)?.matches);
  } catch {
    return false;
  }
}

export function detectDeviceMode(env?: DeviceEnvironment): DeviceModeState {
  const hasExplicitEnv = env !== undefined;
  const nav =
    typeof navigator !== "undefined"
      ? (navigator as NavigatorWithUAData)
      : undefined;

  const userAgent =
    env?.userAgent !== undefined ? env.userAgent : (nav?.userAgent ?? "");
  const userAgentDataMobile =
    env?.userAgentDataMobile !== undefined
      ? env.userAgentDataMobile
      : nav?.userAgentData?.mobile;
  const maxTouchPoints =
    env?.maxTouchPoints !== undefined
      ? env.maxTouchPoints
      : (nav?.maxTouchPoints ?? 0);
  const matchMediaFn =
    hasExplicitEnv && Object.hasOwn(env, "matchMedia")
      ? env.matchMedia
      : readGlobalMatchMedia();

  const hasFinePointer =
    queryMatches(matchMediaFn, "(pointer: fine)") ||
    queryMatches(matchMediaFn, "(any-pointer: fine)");

  // Fine pointer (mouse/trackpad) preserves desktop access even on narrow split-screen or hybrid devices.
  if (hasFinePointer) {
    return DESKTOP_STATE;
  }

  const isMobileUserAgent =
    userAgentDataMobile === true || MOBILE_USER_AGENT_PATTERN.test(userAgent);
  const isTouchOnlyPointer =
    queryMatches(matchMediaFn, "(pointer: coarse)") &&
    queryMatches(matchMediaFn, "(hover: none)");
  const isTouchOnlyIPadOS =
    /Macintosh/i.test(userAgent) && maxTouchPoints > 1;

  if (isMobileUserAgent || isTouchOnlyPointer || isTouchOnlyIPadOS) {
    return MOBILE_STATE;
  }

  return DESKTOP_STATE;
}

export function isMobileDevice(env?: DeviceEnvironment): boolean {
  return detectDeviceMode(env).isMobileDevice;
}
