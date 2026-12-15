import { describe, expect, it } from "vitest";
import { detectDeviceMode, isMobileDevice } from "@/lib/deviceMode";

function createMatchMediaStub(matchingQueries: readonly string[]) {
  const matchedSet = new Set(matchingQueries);
  return (query: string): Pick<MediaQueryList, "matches"> => ({
    matches: matchedSet.has(query),
  });
}

describe("detectDeviceMode / isMobileDevice", () => {
  it("returns mobile-readonly for touch-only iPhone user agent without fine pointer", () => {
    const result = detectDeviceMode({
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
      maxTouchPoints: 5,
      matchMedia: createMatchMediaStub(["(pointer: coarse)", "(hover: none)"]),
    });

    expect(result).toEqual({
      mode: "mobile-readonly",
      isMobileDevice: true,
      isDesktop: false,
    });
    expect(
      isMobileDevice({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Mobile/15E148",
        matchMedia: createMatchMediaStub(["(pointer: coarse)", "(hover: none)"]),
      }),
    ).toBe(true);
  });

  it("returns mobile-readonly for Android Mobile UA and userAgentData.mobile without fine pointer", () => {
    const androidResult = detectDeviceMode({
      userAgent:
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
      maxTouchPoints: 5,
      matchMedia: createMatchMediaStub(["(pointer: coarse)", "(hover: none)"]),
    });
    expect(androidResult.mode).toBe("mobile-readonly");
    expect(androidResult.isMobileDevice).toBe(true);

    const uaDataResult = detectDeviceMode({
      userAgent: "Mozilla/5.0 (Linux; Android 14)",
      userAgentDataMobile: true,
      matchMedia: createMatchMediaStub([]),
    });
    expect(uaDataResult.mode).toBe("mobile-readonly");
    expect(uaDataResult.isDesktop).toBe(false);
  });

  it("returns mobile-readonly for touch-only pointer capability even without a mobile UA (e.g. iPadOS)", () => {
    const coarseResult = detectDeviceMode({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
      maxTouchPoints: 5,
      matchMedia: createMatchMediaStub(["(pointer: coarse)", "(hover: none)"]),
    });

    expect(coarseResult).toEqual({
      mode: "mobile-readonly",
      isMobileDevice: true,
      isDesktop: false,
    });
  });

  it("preserves desktop mode for narrow split-screen desktop with fine pointer", () => {
    const result = detectDeviceMode({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      maxTouchPoints: 0,
      matchMedia: createMatchMediaStub(["(pointer: fine)", "(any-pointer: fine)"]),
    });

    expect(result).toEqual({
      mode: "desktop",
      isMobileDevice: false,
      isDesktop: true,
    });
  });

  it("preserves desktop mode for touchscreen desktop/laptop with fine pointer", () => {
    const result = detectDeviceMode({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      maxTouchPoints: 10,
      matchMedia: createMatchMediaStub([
        "(pointer: fine)",
        "(any-pointer: fine)",
        "(pointer: coarse)",
      ]),
    });

    expect(result).toEqual({
      mode: "desktop",
      isMobileDevice: false,
      isDesktop: true,
    });
  });

  it("keeps desktop mode when a mobile UA explicitly reports a fine pointer", () => {
    const result = detectDeviceMode({
      userAgent:
        "Mozilla/5.0 (Linux; Android 14; Pixel Tablet) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36",
      maxTouchPoints: 5,
      matchMedia: createMatchMediaStub(["(any-pointer: fine)"]),
    });

    expect(result.mode).toBe("desktop");
    expect(result.isDesktop).toBe(true);
  });

  it("falls back safely when matchMedia and userAgentData are absent", () => {
    expect(() =>
      detectDeviceMode({
        userAgent: "Mozilla/5.0 (X11; Linux x86_64)",
        userAgentDataMobile: undefined,
        matchMedia: undefined,
      }),
    ).not.toThrow();

    expect(
      detectDeviceMode({
        userAgent: "Mozilla/5.0 (X11; Linux x86_64)",
        matchMedia: undefined,
      }).mode,
    ).toBe("desktop");

    expect(
      detectDeviceMode({
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Mobile",
        matchMedia: undefined,
      }).mode,
    ).toBe("mobile-readonly");
  });
});
