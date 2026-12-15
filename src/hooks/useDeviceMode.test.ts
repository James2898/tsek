import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDeviceMode } from "@/hooks/useDeviceMode";

interface ControlledMediaQuery {
  query: string;
  matches: boolean;
  listeners: Set<() => void>;
  mql: MediaQueryList;
}

function installMatchMediaController(initialMatches: readonly string[]) {
  const activeSet = new Set(initialMatches);
  const registry = new Map<string, ControlledMediaQuery>();

  const matchMediaMock = vi.fn((query: string): MediaQueryList => {
    let entry = registry.get(query);
    if (!entry) {
      const listeners = new Set<() => void>();
      const mql = {
        media: query,
        get matches() {
          return activeSet.has(query);
        },
        onchange: null,
        addEventListener: vi.fn((event: string, cb: EventListenerOrEventListenerObject) => {
          if (event === "change" && typeof cb === "function") {
            listeners.add(cb as () => void);
          }
        }),
        removeEventListener: vi.fn(
          (event: string, cb: EventListenerOrEventListenerObject) => {
            if (event === "change" && typeof cb === "function") {
              listeners.delete(cb as () => void);
            }
          },
        ),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(() => true),
      } as unknown as MediaQueryList;

      entry = {
        query,
        get matches() {
          return activeSet.has(query);
        },
        set matches(val: boolean) {
          if (val) activeSet.add(query);
          else activeSet.delete(query);
        },
        listeners,
        mql,
      };
      registry.set(query, entry);
    }
    return entry.mql;
  });

  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: matchMediaMock,
  });

  return {
    matchMediaMock,
    registry,
    setMatches(nextQueries: readonly string[]) {
      activeSet.clear();
      for (const q of nextQueries) {
        activeSet.add(q);
      }
      for (const entry of registry.values()) {
        for (const cb of entry.listeners) {
          cb();
        }
      }
    },
  };
}

describe("useDeviceMode", () => {
  const originalUserAgent = navigator.userAgent;
  const originalMaxTouchPoints = navigator.maxTouchPoints;
  const originalInnerWidth = window.innerWidth;
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    });
    Object.defineProperty(navigator, "maxTouchPoints", {
      configurable: true,
      value: 0,
    });
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1280,
    });
  });

  afterEach(() => {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: originalUserAgent,
    });
    Object.defineProperty(navigator, "maxTouchPoints", {
      configurable: true,
      value: originalMaxTouchPoints,
    });
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
  });

  it("returns mobile-readonly on touch-only mobile UA", () => {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
    });
    installMatchMediaController(["(pointer: coarse)", "(hover: none)"]);

    const { result } = renderHook(() => useDeviceMode());

    expect(result.current).toEqual({
      mode: "mobile-readonly",
      isMobileDevice: true,
      isDesktop: false,
    });
  });

  it("stays desktop at 768px split-screen and does not demote on viewport resize", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1280,
    });
    installMatchMediaController(["(pointer: fine)", "(any-pointer: fine)"]);

    const { result } = renderHook(() => useDeviceMode());
    expect(result.current.mode).toBe("desktop");

    act(() => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 768,
      });
      window.dispatchEvent(new Event("resize"));
    });
    expect(result.current.mode).toBe("desktop");
    expect(result.current.isMobileDevice).toBe(false);

    act(() => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 640,
      });
      window.dispatchEvent(new Event("resize"));
    });
    expect(result.current.mode).toBe("desktop");

    act(() => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 480,
      });
      window.dispatchEvent(new Event("resize"));
    });
    expect(result.current.mode).toBe("desktop");
    expect(result.current.isDesktop).toBe(true);
  });

  it("stays desktop on touchscreen laptop with fine pointer", () => {
    Object.defineProperty(navigator, "maxTouchPoints", {
      configurable: true,
      value: 10,
    });
    installMatchMediaController(["(pointer: fine)", "(any-pointer: fine)"]);

    const { result } = renderHook(() => useDeviceMode());
    expect(result.current.mode).toBe("desktop");
    expect(result.current.isDesktop).toBe(true);
  });

  it("reacts to matchMedia change events and unsubscribes all listeners on unmount", () => {
    const controller = installMatchMediaController([
      "(pointer: fine)",
      "(any-pointer: fine)",
    ]);

    const { result, unmount } = renderHook(() => useDeviceMode());
    expect(result.current.mode).toBe("desktop");
    expect(controller.registry.size).toBeGreaterThan(0);

    for (const entry of controller.registry.values()) {
      expect(entry.listeners.size).toBe(1);
    }

    act(() => {
      controller.setMatches(["(pointer: coarse)", "(hover: none)"]);
    });
    expect(result.current.mode).toBe("mobile-readonly");
    expect(result.current.isMobileDevice).toBe(true);

    unmount();

    for (const entry of controller.registry.values()) {
      expect(entry.listeners.size).toBe(0);
    }
  });

  it("does not throw when window.matchMedia is undefined", () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: undefined,
    });

    const { result } = renderHook(() => useDeviceMode());
    expect(result.current.mode).toBe("desktop");
    expect(result.current.isMobileDevice).toBe(false);
  });
});
