import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import type { ExamsService } from "@/services/examsService";
import type { StudentsService } from "@/services/studentsService";
import {
  createMockAuthService,
  createMockSession,
} from "@/test/authTestHelpers";

const MOBILE_BANNER_TEXT =
  "Read-only mobile view — switch to a desktop browser to scan sheets, edit keys, or export PDFs.";

function createEmptyServices(): {
  examsService: ExamsService;
  studentsService: StudentsService;
} {
  return {
    examsService: {
      loadDashboard: vi.fn(async () => ({
        ok: true as const,
        data: { exams: [], answerKeys: [], submissions: [] },
      })),
      getExamDetail: vi.fn(),
      createExam: vi.fn(),
      updateExam: vi.fn(),
      upsertAnswerKeys: vi.fn(),
      rescoreSubmissions: vi.fn(),
    },
    studentsService: {
      listStudents: vi.fn(async () => ({ ok: true as const, data: [] })),
      createStudent: vi.fn(),
      applyRosterDiff: vi.fn(),
    },
  };
}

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

  beforeEach(() => {
    window.history.replaceState(null, "", "/exams");
  });

  afterEach(() => {
    window.history.replaceState(null, "", "/");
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

  it("redirects unauthenticated visitors to /login without rendering workspace controls", async () => {
    const harness = createMockAuthService({ initialSession: null });
    const services = createEmptyServices();

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
      />,
    );

    await waitFor(() => {
      expect(window.location.pathname).toBe("/login");
    });

    expect(
      screen.getByRole("heading", { name: /welcome back/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /recent exams/i }),
    ).not.toBeInTheDocument();
  });

  it("renders Tsek Grade heading, ready state, and desktop workspace controls at 768px split-screen when authenticated", async () => {
    stubEnvironment({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
      innerWidth: 768,
      matchingQueries: ["(pointer: fine)", "(any-pointer: fine)"],
    });

    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createEmptyServices();

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
      />,
    );

    expect(
      await screen.findByRole("heading", { name: /tsek grade/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveAttribute("data-ready", "true");
    expect(screen.queryByText(MOBILE_BANNER_TEXT)).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: /\+ new exam/i }).length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByRole("button", { name: /scan \/ upload sheets/i }),
    ).toBeDisabled();
    expect(
      screen.getByRole("heading", { name: /recent exams/i }),
    ).toBeInTheDocument();
  });

  it("locks mobile touch-only devices into read-only mode and hides batch scan / desktop actions when authenticated", async () => {
    stubEnvironment({
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
      innerWidth: 390,
      matchingQueries: ["(pointer: coarse)", "(hover: none)"],
    });

    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createEmptyServices();

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
      />,
    );

    expect(await screen.findByText(MOBILE_BANNER_TEXT)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /\+ new exam/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /scan \/ upload sheets/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /recent exams/i }),
    ).toBeInTheDocument();

    // Shared read-only view switching still works on mobile and updates URL
    fireEvent.click(screen.getByRole("button", { name: /student roster/i }));
    expect(
      screen.getByRole("heading", { name: /student roster/i }),
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe("/students");
  });
});
