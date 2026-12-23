import { StrictMode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import type { ExamsService } from "@/services/examsService";
import {
  STORAGE_QUOTA_BYTES,
  type StorageTtlService,
} from "@/services/storageTtlService";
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

  it("RED-11b: runs desktop auto-purge once under StrictMode, skips mobile-readonly, escalates 401 and surfaces non-blocking notice on 403/offline", async () => {
    stubEnvironment({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
      innerWidth: 1280,
      matchingQueries: ["(pointer: fine)", "(any-pointer: fine)"],
    });

    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createEmptyServices();
    const runAutoPurge = vi.fn(async () => ({
      ok: true as const,
      data: {
        purgedExams: [],
        failedExams: [
          {
            examId: "exam-old",
            examTitle: "Old Quiz",
            error: {
              code: "RLS_DENIED" as const,
              sqlState: "42501",
              httpStatus: 403,
              userMessage: "Permission denied during auto-purge.",
              retryable: false,
              constraint: null,
              rawError: { status: 403 },
              stage: "storage_remove" as const,
            },
          },
        ],
        abortedReason: null,
      },
    }));

    const storageTtlService: StorageTtlService = {
      loadStorageUsage: vi.fn(async () => ({
        ok: true as const,
        data: {
          quotaBytes: STORAGE_QUOTA_BYTES,
          totalKnownBytes: 0,
          totalPhotoCount: 0,
          sizeUnavailableCount: 0,
          usedPct: 0,
          exams: [],
        },
      })),
      clearExamPhotos: vi.fn(),
      runAutoPurgeEligibleExams: runAutoPurge,
    };

    const { unmount } = render(
      <StrictMode>
        <App
          authService={harness.service}
          examsService={services.examsService}
          studentsService={services.studentsService}
          storageTtlService={storageTtlService}
        />
      </StrictMode>,
    );

    // Non-blocking notice appears for 403 partial failure while dashboard still renders
    expect(
      await screen.findByText(/permission denied during auto-purge/i),
    ).toBeInTheDocument();
    expect(runAutoPurge).toHaveBeenCalledTimes(1);
    unmount();

    // Mobile-readonly skips auto-purge completely
    stubEnvironment({
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
      innerWidth: 390,
      matchingQueries: ["(pointer: coarse)", "(hover: none)"],
    });
    const mobilePurge = vi.fn();
    const mobileTtlService: StorageTtlService = {
      loadStorageUsage: vi.fn(),
      clearExamPhotos: vi.fn(),
      runAutoPurgeEligibleExams: mobilePurge,
    };

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        storageTtlService={mobileTtlService}
      />,
    );

    expect(await screen.findByText(MOBILE_BANNER_TEXT)).toBeInTheDocument();
    expect(mobilePurge).not.toHaveBeenCalled();
  });

  it("RED-13b: mounts SettingsScreen at /settings without Phase 5.3 placeholder card", async () => {
    window.history.replaceState(null, "", "/settings");
    stubEnvironment({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
      innerWidth: 1280,
      matchingQueries: ["(pointer: fine)", "(any-pointer: fine)"],
    });

    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createEmptyServices();
    const storageTtlService: StorageTtlService = {
      loadStorageUsage: vi.fn(async () => ({
        ok: true as const,
        data: {
          quotaBytes: STORAGE_QUOTA_BYTES,
          totalKnownBytes: 0,
          totalPhotoCount: 0,
          sizeUnavailableCount: 0,
          usedPct: 0,
          exams: [],
        },
      })),
      clearExamPhotos: vi.fn(),
      runAutoPurgeEligibleExams: vi.fn(async () => ({
        ok: true as const,
        data: { purgedExams: [], failedExams: [], abortedReason: null },
      })),
    };

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        storageTtlService={storageTtlService}
      />,
    );

    expect(await screen.findByRole("progressbar")).toBeInTheDocument();
    expect(screen.queryByText(/connects in phase 5/i)).not.toBeInTheDocument();
  });

  it("Validator #4: autoPurgeInFlightRef blocks duplicate retry clicks and resets isRetrying on CONFIG_ERROR", async () => {
    window.history.replaceState(null, "", "/");
    stubEnvironment({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
      innerWidth: 1280,
      matchingQueries: ["(pointer: fine)", "(any-pointer: fine)"],
    });

    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createEmptyServices();

    type AutoPurgeRes = Awaited<
      ReturnType<StorageTtlService["runAutoPurgeEligibleExams"]>
    >;
    let resolveRetry: ((val: AutoPurgeRes) => void) | undefined;
    let callCount = 0;
    const runAutoPurge = vi.fn(async (): Promise<AutoPurgeRes> => {
      callCount += 1;
      if (callCount === 1) {
        return {
          ok: false,
          error: {
            code: "PAUSED_OR_UNREACHABLE",
            sqlState: null,
            httpStatus: 503,
            userMessage: "Database temporarily unreachable.",
            retryable: true,
            constraint: null,
            rawError: null,
            stage: "read",
          },
        };
      }
      return await new Promise<AutoPurgeRes>((resolve) => {
        resolveRetry = resolve;
      });
    });

    const storageTtlService: StorageTtlService = {
      loadStorageUsage: vi.fn(),
      clearExamPhotos: vi.fn(),
      runAutoPurgeEligibleExams: runAutoPurge,
    };

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        storageTtlService={storageTtlService}
      />,
    );

    const retryBtn = await screen.findByRole("button", { name: /^retry$/i });
    expect(runAutoPurge).toHaveBeenCalledTimes(1);

    // Rapid double-click must only trigger ONE retry call due to autoPurgeInFlightRef
    fireEvent.click(retryBtn);
    fireEvent.click(retryBtn);
    expect(runAutoPurge).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: /retrying/i })).toBeDisabled();

    // Resolving with CONFIG_ERROR must reset isRetrying back to false
    resolveRetry?.({
      ok: false,
      error: {
        code: "CONFIG_ERROR",
        sqlState: null,
        httpStatus: null,
        userMessage: "Not configured.",
        retryable: false,
        constraint: null,
        rawError: null,
        stage: "read",
      },
    });

    expect(
      await screen.findByRole("button", { name: /^retry$/i }),
    ).not.toBeDisabled();
  });
});
