import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";

const MOBILE_BANNER_TEXT =
  "Read-only mobile view — switch to a desktop browser to scan sheets, edit keys, or export PDFs.";

function stubEnvironment({
  userAgent,
  innerWidth,
  matchingQueries,
}: {
  userAgent: string;
  innerWidth: number;
  matchingQueries: readonly string[];
}) {
  const matched = new Set(matchingQueries);
  Object.defineProperty(navigator, "userAgent", {
    configurable: true,
    value: userAgent,
  });
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: innerWidth,
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      media: query,
      matches: matched.has(query),
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    })),
  });
}

describe("App", () => {
  const originalUserAgent = navigator.userAgent;
  const originalInnerWidth = window.innerWidth;
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: originalUserAgent,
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

  it("renders Tsek Grade heading, ready state, and desktop workspace controls at 768px split-screen", () => {
    stubEnvironment({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
      innerWidth: 768,
      matchingQueries: ["(pointer: fine)", "(any-pointer: fine)"],
    });

    render(<App />);

    expect(
      screen.getByRole("heading", { name: /tsek grade/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveAttribute("data-ready", "true");
    expect(screen.queryByText(MOBILE_BANNER_TEXT)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /\+ new exam/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /upload batch/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /exams overview/i }),
    ).toBeInTheDocument();
  });

  it("locks mobile touch-only devices into read-only mode and hides batch scan / desktop actions", () => {
    stubEnvironment({
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
      innerWidth: 390,
      matchingQueries: ["(pointer: coarse)", "(hover: none)"],
    });

    render(<App />);

    expect(screen.getByText(MOBILE_BANNER_TEXT)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /\+ new exam/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /upload batch/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /export pdf/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /exams overview/i }),
    ).toBeInTheDocument();

    // Shared read-only view switching still works on mobile
    fireEvent.click(screen.getByRole("button", { name: /student roster/i }));
    expect(
      screen.getByRole("heading", { name: /student roster/i }),
    ).toBeInTheDocument();
  });
});
