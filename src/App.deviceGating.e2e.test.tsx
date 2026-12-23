import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import { PHASE_HINTS } from "@/domain/examViewHelpers";
import type {
  AnswerChoice,
  AnswerKeyRow,
  ExamRow,
  StudentRow,
  SubmissionRow,
} from "@/services/database.types";
import type { ExamsService } from "@/services/examsService";
import type { ScannerClient } from "@/services/scannerClient";
import {
  STORAGE_QUOTA_BYTES,
  type StorageTtlService,
} from "@/services/storageTtlService";
import type { StudentsService } from "@/services/studentsService";
import type { SubmissionsService } from "@/services/submissionsService";
import {
  createMockAuthService,
  createMockSession,
} from "@/test/authTestHelpers";

const MOBILE_READONLY_NOTICE =
  "Read-only mobile view — switch to a desktop browser to scan sheets, edit keys, or export PDFs.";

const EXAM_ID = "11111111-1111-4111-8111-111111111111";

const SAMPLE_EXAM: ExamRow = {
  id: EXAM_ID,
  title: "Quarterly Math Assessment",
  subject: "Mathematics",
  layout: "zg60",
  item_count: 10,
  photos_cleared_at: null,
  created_at: "2026-12-20T08:00:00Z",
};

const SAMPLE_KEY_A: AnswerKeyRow = {
  id: "key-a",
  exam_id: EXAM_ID,
  set: "A",
  answers: Array.from<AnswerChoice>({ length: 10 }).fill("A"),
  updated_at: "2026-12-20T08:05:00Z",
};

const SAMPLE_STUDENTS: readonly StudentRow[] = [
  {
    id: "stu-1",
    name: "Santos, Alex Rivera",
    section: "Grade 10 - Rizal",
    qr_value: "QR-DEMO-101",
    created_at: "2026-12-19T08:00:00Z",
    updated_at: "2026-12-19T08:00:00Z",
  },
  {
    id: "stu-2",
    name: "Dela Cruz, Maya",
    section: "Grade 10 - Rizal",
    qr_value: "QR-DEMO-102",
    created_at: "2026-12-19T08:01:00Z",
    updated_at: "2026-12-19T08:01:00Z",
  },
];

function buildSampleSubmission(): SubmissionRow {
  const answers = Array.from<string>({ length: 60 }).fill("A");
  answers[1] = ""; // Q2 blank -> flagged
  return {
    id: "sub-1",
    exam_id: EXAM_ID,
    student_id: "stu-1",
    set: "A",
    answers,
    per_bubble_confidence: {},
    score_raw: 9,
    score_pct: 90,
    status: "flagged",
    flags: ["BLANK_ITEM:2"],
    warped_image_path: `${EXAM_ID}/sub-1.jpg`,
    source_filename: "sheet-demo-01.jpg",
    exif_captured_at: "2026-12-20T09:00:00Z",
    created_at: "2026-12-20T09:05:00Z",
    updated_at: "2026-12-20T09:05:00Z",
  };
}

const SAMPLE_SUBMISSION = buildSampleSubmission();

interface DeviceProfile {
  readonly userAgent: string;
  readonly innerWidth: number;
  readonly matchingQueries: readonly string[];
}

const DESKTOP_WIDE_PROFILE: DeviceProfile = {
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
  innerWidth: 1440,
  matchingQueries: ["(pointer: fine)", "(any-pointer: fine)"],
};

const DESKTOP_NARROW_768_PROFILE: DeviceProfile = {
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
  innerWidth: 768,
  matchingQueries: ["(pointer: fine)", "(any-pointer: fine)"],
};

const MOBILE_TOUCH_PROFILE: DeviceProfile = {
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
  innerWidth: 390,
  matchingQueries: ["(pointer: coarse)", "(hover: none)"],
};

function stubDeviceProfile(profile: DeviceProfile) {
  const matched = new Set(profile.matchingQueries);
  Object.defineProperty(navigator, "userAgent", {
    configurable: true,
    value: profile.userAgent,
  });
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: profile.innerWidth,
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

function createFixtureServices(): {
  examsService: ExamsService;
  studentsService: StudentsService;
  submissionsService: SubmissionsService;
  storageTtlService: StorageTtlService;
  scannerClient: ScannerClient;
} {
  const examsService: ExamsService = {
    loadDashboard: vi.fn(async () => ({
      ok: true as const,
      data: {
        exams: [SAMPLE_EXAM],
        answerKeys: [SAMPLE_KEY_A],
        submissions: [
          {
            id: SAMPLE_SUBMISSION.id,
            exam_id: SAMPLE_SUBMISSION.exam_id,
            student_id: SAMPLE_SUBMISSION.student_id,
            set: SAMPLE_SUBMISSION.set,
            score_raw: SAMPLE_SUBMISSION.score_raw,
            score_pct: SAMPLE_SUBMISSION.score_pct,
            status: SAMPLE_SUBMISSION.status,
            flags: SAMPLE_SUBMISSION.flags,
            warped_image_path: SAMPLE_SUBMISSION.warped_image_path,
            source_filename: SAMPLE_SUBMISSION.source_filename,
            exif_captured_at: SAMPLE_SUBMISSION.exif_captured_at,
            created_at: SAMPLE_SUBMISSION.created_at,
            updated_at: SAMPLE_SUBMISSION.updated_at,
          },
        ],
      },
    })),
    getExamDetail: vi.fn(async () => ({
      ok: true as const,
      data: {
        exam: SAMPLE_EXAM,
        answerKeys: [SAMPLE_KEY_A],
        submissions: [SAMPLE_SUBMISSION],
      },
    })),
    createExam: vi.fn(),
    updateExam: vi.fn(),
    upsertAnswerKeys: vi.fn(),
    rescoreSubmissions: vi.fn(),
  };

  const studentsService: StudentsService = {
    listStudents: vi.fn(async () => ({
      ok: true as const,
      data: [...SAMPLE_STUDENTS],
    })),
    createStudent: vi.fn(),
    applyRosterDiff: vi.fn(),
  };

  const submissionsService: SubmissionsService = {
    listExamSubmissionsPaginated: vi.fn(async () => ({
      ok: true as const,
      data: [
        {
          id: SAMPLE_SUBMISSION.id,
          exam_id: SAMPLE_SUBMISSION.exam_id,
          student_id: SAMPLE_SUBMISSION.student_id,
          status: SAMPLE_SUBMISSION.status,
          flags: SAMPLE_SUBMISSION.flags,
          exif_captured_at: SAMPLE_SUBMISSION.exif_captured_at,
          created_at: SAMPLE_SUBMISSION.created_at,
        },
      ],
    })),
    listExamSubmissionsFullPaginated: vi.fn(async () => ({
      ok: true as const,
      data: [SAMPLE_SUBMISSION],
    })),
    listFlaggedSubmissionsPaginated: vi.fn(async () => ({
      ok: true as const,
      data: [
        {
          id: SAMPLE_SUBMISSION.id,
          exam_id: SAMPLE_SUBMISSION.exam_id,
          student_id: SAMPLE_SUBMISSION.student_id,
          set: SAMPLE_SUBMISSION.set,
          score_raw: SAMPLE_SUBMISSION.score_raw,
          score_pct: SAMPLE_SUBMISSION.score_pct,
          status: SAMPLE_SUBMISSION.status,
          flags: SAMPLE_SUBMISSION.flags,
          warped_image_path: SAMPLE_SUBMISSION.warped_image_path,
          source_filename: SAMPLE_SUBMISSION.source_filename,
          exif_captured_at: SAMPLE_SUBMISSION.exif_captured_at,
          created_at: SAMPLE_SUBMISSION.created_at,
          updated_at: SAMPLE_SUBMISSION.updated_at,
        },
      ],
    })),
    listStudentsPaginated: vi.fn(async () => ({
      ok: true as const,
      data: [...SAMPLE_STUDENTS],
    })),
    createWarpedSheetSignedUrl: vi.fn(async () => ({
      ok: true as const,
      data: {
        signedUrl: "https://example.invalid/signed/sub-1.jpg",
        expiresAtMs: Date.now() + 3_600_000,
      },
    })),
    persistScannedSheet: vi.fn(),
    applyDuplicateFlags: vi.fn(),
    updateSubmissionReview: vi.fn(),
    removeWarpedSheets: vi.fn(),
    deleteSubmissionAndWarpedSheet: vi.fn(),
    resolveDuplicateGroup: vi.fn(),
    dismissRejectedSubmission: vi.fn(),
  };

  const storageTtlService: StorageTtlService = {
    loadStorageUsage: vi.fn(async () => ({
      ok: true as const,
      data: {
        quotaBytes: STORAGE_QUOTA_BYTES,
        totalKnownBytes: 185_000,
        totalPhotoCount: 1,
        sizeUnavailableCount: 0,
        usedPct: 0.02,
        exams: [
          {
            exam: SAMPLE_EXAM,
            photoCount: 1,
            knownBytes: 185_000,
            sizeUnavailableCount: 0,
            status: "active" as const,
          },
        ],
      },
    })),
    clearExamPhotos: vi.fn(),
    runAutoPurgeEligibleExams: vi.fn(async () => ({
      ok: true as const,
      data: { purgedExams: [], failedExams: [], abortedReason: null },
    })),
  };

  const scannerClient: ScannerClient = {
    getEngineState: vi.fn(() => ({ status: "idle" as const })),
    subscribeEngineState: vi.fn(() => () => {}),
    ensureReady: vi.fn(async () => ({ ok: true as const })),
    scanFile: vi.fn(),
    cancelJob: vi.fn(),
    dispose: vi.fn(),
  };

  return {
    examsService,
    studentsService,
    submissionsService,
    storageTtlService,
    scannerClient,
  };
}

function renderAtRoute(route: string, profile: DeviceProfile) {
  stubDeviceProfile(profile);
  window.history.replaceState(null, "", route);
  const harness = createMockAuthService({
    initialSession: createMockSession(),
  });
  const services = createFixtureServices();

  const view = render(
    <App
      authService={harness.service}
      examsService={services.examsService}
      studentsService={services.studentsService}
      submissionsService={services.submissionsService}
      storageTtlService={services.storageTtlService}
      scannerClient={services.scannerClient}
    />,
  );

  return { view, services };
}

describe("App full-route desktop vs narrow 768px vs mobile read-only gating E2E (P6.2)", () => {
  const originalUserAgent = navigator.userAgent;
  const originalInnerWidth = window.innerWidth;
  const originalMatchMedia = window.matchMedia;
  const originalCreateObjectUrlDescriptor = Object.getOwnPropertyDescriptor(
    URL,
    "createObjectURL",
  );
  const originalRevokeObjectUrlDescriptor = Object.getOwnPropertyDescriptor(
    URL,
    "revokeObjectURL",
  );

  beforeEach(() => {
    window.history.replaceState(null, "", "/exams");
  });

  afterEach(() => {
    vi.restoreAllMocks();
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
    if (originalCreateObjectUrlDescriptor) {
      Object.defineProperty(
        URL,
        "createObjectURL",
        originalCreateObjectUrlDescriptor,
      );
    } else {
      Reflect.deleteProperty(URL, "createObjectURL");
    }
    if (originalRevokeObjectUrlDescriptor) {
      Object.defineProperty(
        URL,
        "revokeObjectURL",
        originalRevokeObjectUrlDescriptor,
      );
    } else {
      Reflect.deleteProperty(URL, "revokeObjectURL");
    }
  });

  it.each([
    ["Desktop Wide (1440px)", DESKTOP_WIDE_PROFILE],
    ["Desktop Narrow Split-Screen (768px)", DESKTOP_NARROW_768_PROFILE],
  ])(
    "T-5: %s grants full access across all 8 workspace routes without mobile read-only banner",
    async (_label, profile) => {
      // 1. /exams
      {
        const { view } = renderAtRoute("/exams", profile);
        expect(
          await screen.findByText("Quarterly Math Assessment"),
        ).toBeInTheDocument();
        expect(
          document.querySelector('[data-device-mode="desktop"]'),
        ).not.toBeNull();
        expect(
          screen.queryByText(MOBILE_READONLY_NOTICE),
        ).not.toBeInTheDocument();
        expect(
          screen.getAllByRole("button", { name: /\+ new exam/i }).length,
        ).toBeGreaterThanOrEqual(1);
        expect(
          screen.getByRole("button", { name: /scan \/ upload sheets/i }),
        ).toBeEnabled();
        expect(
          screen.getByRole("button", { name: /edit keys/i }),
        ).toBeEnabled();
        expect(
          screen.getByRole("button", { name: /open review queue/i }),
        ).toBeEnabled();
        view.unmount();
      }

      // 2. /exams/new
      {
        const { view } = renderAtRoute("/exams/new", profile);
        expect(
          await screen.findByLabelText(/exam title/i),
        ).toBeInTheDocument();
        expect(
          screen.getByRole("button", { name: /create exam/i }),
        ).toBeEnabled();
        expect(
          screen.queryByText(/creating exams is available on desktop/i),
        ).not.toBeInTheDocument();
        view.unmount();
      }

      // 3. /exams/:id (Overview)
      {
        const { view } = renderAtRoute(`/exams/${EXAM_ID}`, profile);
        expect(
          await screen.findByRole("heading", {
            name: /quarterly math assessment/i,
          }),
        ).toBeInTheDocument();
        expect(
          screen.getAllByRole("button", { name: /scan \/ upload sheets/i })[0],
        ).toBeEnabled();
        expect(
          screen.getByRole("button", { name: /edit exam \/ answer keys/i }),
        ).toBeEnabled();
        expect(
          screen.getByRole("button", { name: /export marked pdfs/i }),
        ).toBeEnabled();
        expect(
          screen.getByRole("button", { name: /clear exam photos/i }),
        ).toBeEnabled();
        view.unmount();
      }

      // 4. /exams/:id/keys
      {
        const { view } = renderAtRoute(`/exams/${EXAM_ID}/keys`, profile);
        expect(
          await screen.findByRole("button", { name: /import key/i }),
        ).toBeEnabled();
        expect(
          screen.getByRole("button", { name: /save changes/i }),
        ).toBeInTheDocument();
        expect(
          screen.queryByText(/showing read-only answer keys below/i),
        ).not.toBeInTheDocument();
        view.unmount();
      }

      // 5. /exams/:id?tab=scan
      {
        const { view } = renderAtRoute(`/exams/${EXAM_ID}?tab=scan`, profile);
        expect(
          await screen.findByLabelText(/choose sheet photos/i),
        ).toBeInTheDocument();
        expect(
          screen.getByRole("button", { name: /choose sheet photos/i }),
        ).toBeEnabled();
        expect(
          screen.queryByText(PHASE_HINTS.SCAN_DESKTOP_ONLY),
        ).not.toBeInTheDocument();
        view.unmount();
      }

      // 6. /exams/:id?tab=review
      {
        const { view } = renderAtRoute(`/exams/${EXAM_ID}?tab=review`, profile);
        expect(
          await screen.findByRole("heading", { name: "Santos, Alex Rivera" }),
        ).toBeInTheDocument();
        expect(
          screen.queryByText(PHASE_HINTS.REVIEW_DESKTOP_ONLY),
        ).not.toBeInTheDocument();
        view.unmount();
      }

      // 7. /students
      {
        const { view } = renderAtRoute("/students", profile);
        expect(
          await screen.findByText("Santos, Alex Rivera"),
        ).toBeInTheDocument();
        expect(
          screen.getByRole("button", { name: /import csv/i }),
        ).toBeEnabled();
        expect(
          screen.getByRole("button", { name: /\+ add student/i }),
        ).toBeEnabled();
        view.unmount();
      }

      // 8. /settings
      {
        const { view } = renderAtRoute("/settings", profile);
        expect(
          await screen.findByRole("button", {
            name: /finalize & clear photos/i,
          }),
        ).toBeEnabled();
        expect(
          screen.queryByText(MOBILE_READONLY_NOTICE),
        ).not.toBeInTheDocument();
        view.unmount();
      }
    },
  );

  it("T-6: Mobile Touch-Only enforces read-only notice, permits view/MarkedSheetDrawer/CSV export, and blocks all 8 restricted actions & direct desktop-only routes", async () => {
    const createObjectUrlSpy = vi.fn(() => "blob:mock-csv-url");
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: createObjectUrlSpy,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: revokeObjectUrlSpy,
    });
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    // 1. /exams — banner shown, desktop actions hidden/disabled, exams readable
    {
      const { view } = renderAtRoute("/exams", MOBILE_TOUCH_PROFILE);
      expect(await screen.findByText(MOBILE_READONLY_NOTICE)).toBeInTheDocument();
      expect(
        document.querySelector('[data-device-mode="mobile-readonly"]'),
      ).not.toBeNull();
      expect(
        await screen.findByText("Quarterly Math Assessment"),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /\+ new exam/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /^new exam$/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /scan \/ upload sheets/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /edit keys/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /^review queue/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /open review queue/i }),
      ).toBeDisabled();
      view.unmount();
    }

    // 2. /students — Import CSV & + Add Student hidden, roster table readable
    {
      const { view } = renderAtRoute("/students", MOBILE_TOUCH_PROFILE);
      expect(await screen.findByText(MOBILE_READONLY_NOTICE)).toBeInTheDocument();
      expect(
        await screen.findByText("Santos, Alex Rivera"),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /import csv/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /\+ add student/i }),
      ).not.toBeInTheDocument();
      view.unmount();
    }

    // 3. /exams/:id Overview — desktop scan/review/PDF/clear disabled; View Answer Keys (Read-Only) shown
    {
      const { view } = renderAtRoute(`/exams/${EXAM_ID}`, MOBILE_TOUCH_PROFILE);
      expect(
        await screen.findByRole("button", {
          name: /view answer keys \(read-only\)/i,
        }),
      ).toBeEnabled();
      expect(
        screen.getByRole("button", { name: /scan \/ upload sheets/i }),
      ).toBeDisabled();
      expect(
        screen.getByRole("button", { name: /^review queue$/i }),
      ).toBeDisabled();
      expect(
        screen.getByRole("button", { name: /export marked pdfs/i }),
      ).toBeDisabled();
      expect(
        screen.getByRole("button", { name: /clear exam photos/i }),
      ).toBeDisabled();
      view.unmount();
    }

    // 4. /exams/:id?tab=results — CSV export + MarkedSheetDrawer work; PDF export disabled
    {
      const { view, services } = renderAtRoute(
        `/exams/${EXAM_ID}?tab=results`,
        MOBILE_TOUCH_PROFILE,
      );
      const studentBtn = await screen.findByRole("button", {
        name: "Santos, Alex Rivera",
      });
      const csvBtn = screen.getByRole("button", {
        name: /export results csv/i,
      });
      const pdfBtn = screen.getByRole("button", {
        name: /export marked pdfs/i,
      });

      await waitFor(() => {
        expect(csvBtn).toBeEnabled();
      });
      expect(pdfBtn).toBeDisabled();
      expect(
        screen.getByText(PHASE_HINTS.SCAN_DESKTOP_ONLY),
      ).toBeInTheDocument();

      // Trigger CSV export on mobile and verify scoped Blob download
      fireEvent.click(csvBtn);
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectUrlSpy).toHaveBeenCalledWith("blob:mock-csv-url");

      // Open read-only MarkedSheetDrawer and verify signed-URL load
      fireEvent.click(studentBtn);
      const dialog = await screen.findByRole("dialog");
      await waitFor(() => {
        expect(
          services.submissionsService.createWarpedSheetSignedUrl,
        ).toHaveBeenCalledWith(SAMPLE_SUBMISSION.warped_image_path, 3600);
      });
      expect(
        within(dialog).getByText(
          /mobile read-only view\. editing and review queue actions require a desktop browser\./i,
        ),
      ).toBeInTheDocument();
      expect(
        within(dialog).queryByRole("button", {
          name: /open in review queue/i,
        }),
      ).not.toBeInTheDocument();
      view.unmount();
    }

    // 5. Direct navigation to /exams/new -> blocked desktop-only card
    {
      const { view } = renderAtRoute("/exams/new", MOBILE_TOUCH_PROFILE);
      expect(
        await screen.findByText(/creating exams is available on desktop/i),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /create exam/i }),
      ).not.toBeInTheDocument();
      view.unmount();
    }

    // 6. Direct navigation to /exams/:id/keys -> read-only keys, hidden edit/import/save buttons
    {
      const { view } = renderAtRoute(
        `/exams/${EXAM_ID}/keys`,
        MOBILE_TOUCH_PROFILE,
      );
      expect(
        await screen.findByText(
          /editing answer keys is available on desktop browsers\. showing read-only answer keys below\./i,
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /import key/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /add set b key/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /save changes/i }),
      ).not.toBeInTheDocument();
      view.unmount();
    }

    // 7. Direct navigation to /exams/:id?tab=scan -> blocked desktop-only notice, no file input
    {
      const { view } = renderAtRoute(
        `/exams/${EXAM_ID}?tab=scan`,
        MOBILE_TOUCH_PROFILE,
      );
      expect(
        await screen.findByText(PHASE_HINTS.SCAN_DESKTOP_ONLY),
      ).toBeInTheDocument();
      expect(
        screen.queryByLabelText(/choose sheet photos/i),
      ).not.toBeInTheDocument();
      view.unmount();
    }

    // 8. Direct navigation to /exams/:id?tab=review -> blocked desktop-only notice + View Results
    {
      const { view } = renderAtRoute(
        `/exams/${EXAM_ID}?tab=review`,
        MOBILE_TOUCH_PROFILE,
      );
      expect(
        await screen.findByText(PHASE_HINTS.REVIEW_DESKTOP_ONLY),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /view results/i }),
      ).toBeEnabled();
      view.unmount();
    }

    // 9. Direct navigation to /review -> redirected to /exams
    {
      const { view } = renderAtRoute("/review", MOBILE_TOUCH_PROFILE);
      await waitFor(() => {
        expect(window.location.pathname).toBe("/exams");
      });
      expect(await screen.findByText(MOBILE_READONLY_NOTICE)).toBeInTheDocument();
      view.unmount();
    }

    // 10. /settings -> meter readable, Finalize & Clear Photos disabled with hint
    {
      const { view } = renderAtRoute("/settings", MOBILE_TOUCH_PROFILE);
      const clearBtn = await screen.findByRole("button", {
        name: /finalize & clear photos/i,
      });
      expect(clearBtn).toBeDisabled();
      expect(
        screen.getByText(PHASE_HINTS.SCAN_DESKTOP_ONLY),
      ).toBeInTheDocument();
      expect(screen.getByRole("progressbar")).toBeInTheDocument();
      view.unmount();
    }
  });
});
