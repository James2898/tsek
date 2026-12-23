import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import { MarkedSheetView } from "@/components/MarkedSheetView";
import { computeMarkedSheetOverlayModel } from "@/domain/markedSheetOverlay";
import { DEFAULT_ZG60_LAYOUT } from "@/domain/zg60Layout";
import type {
  AnswerChoice,
  AnswerKeyRow,
  ExamRow,
  StudentRow,
  SubmissionRow,
} from "@/services/database.types";
import type { ExamsService } from "@/services/examsService";
import type { StudentsService } from "@/services/studentsService";
import type {
  ResolveDuplicateGroupInput,
  SubmissionsService,
} from "@/services/submissionsService";
import {
  createMockAuthService,
  createMockSession,
} from "@/test/authTestHelpers";

const EXAM_ID = "11111111-1111-4111-8111-111111111111";

function make60Answers(overrides: Record<number, string> = {}): string[] {
  const arr = Array.from<string>({ length: 60 }).fill("A");
  for (const [k, v] of Object.entries(overrides)) {
    arr[Number(k) - 1] = v;
  }
  return arr;
}

function makeKey(
  set: "A" | "B" | "C" | "D",
  length = 5,
  fill: AnswerChoice = "A",
  overrides: Record<number, AnswerChoice> = {},
): AnswerKeyRow {
  const answers = Array.from<AnswerChoice>({ length }).fill(fill);
  for (const [k, v] of Object.entries(overrides)) {
    answers[Number(k) - 1] = v;
  }
  return {
    id: `key-${set}`,
    exam_id: EXAM_ID,
    set,
    answers,
    updated_at: "2026-12-20T08:00:00Z",
  };
}

function stubDevice(mode: "desktop" | "mobile-readonly") {
  if (mode === "desktop") {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
    });
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1280,
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => ({
        media: query,
        matches:
          query === "(pointer: fine)" || query === "(any-pointer: fine)",
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(() => true),
      })),
    });
  } else {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
    });
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1280, // wide viewport on mobile device MUST still be mobile-readonly (AC-11)
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => ({
        media: query,
        matches: query === "(pointer: coarse)" || query === "(hover: none)",
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(() => true),
      })),
    });
  }
}

const SAMPLE_STUDENTS: StudentRow[] = [
  {
    id: "stu-1",
    name: "Ana Sample",
    section: "10-A",
    qr_value: "QR-001",
    created_at: "2026-12-20T07:00:00Z",
    updated_at: "2026-12-20T07:00:00Z",
  },
  {
    id: "stu-2",
    name: "Ben Example",
    section: "10-A",
    qr_value: "QR-002",
    created_at: "2026-12-20T07:00:00Z",
    updated_at: "2026-12-20T07:00:00Z",
  },
  {
    id: "stu-3",
    name: "Cara Fixture",
    section: "10-B",
    qr_value: "QR-003",
    created_at: "2026-12-20T07:00:00Z",
    updated_at: "2026-12-20T07:00:00Z",
  },
];

function createP5Services(seed?: {
  exam?: ExamRow;
  answerKeys?: AnswerKeyRow[];
  submissions?: SubmissionRow[];
  students?: StudentRow[];
  failStudentsList?: "RLS_DENIED" | "UNKNOWN_DB_ERROR" | null;
  duplicateQrOnCreate?: boolean;
  failStorageRemoveOnce?: boolean;
  failUpdatePausedOnce?: boolean;
  delayUpdateMs?: number;
}) {
  const exam: ExamRow = seed?.exam ?? {
    id: EXAM_ID,
    title: "Midterm Algebra",
    subject: "Mathematics",
    layout: "zg60",
    item_count: 5,
    photos_cleared_at: null,
    created_at: "2026-12-20T08:00:00Z",
  };
  const answerKeys: AnswerKeyRow[] = seed?.answerKeys ?? [
    makeKey("A", 5, "A", { 2: "B", 3: "C", 4: "D", 5: "A" }),
    makeKey("B", 5, "B"),
  ];
  let submissions: SubmissionRow[] = [...(seed?.submissions ?? [])];
  let students: StudentRow[] = [...(seed?.students ?? SAMPLE_STUDENTS)];
  let failStudents = seed?.failStudentsList ?? null;
  let failStorageRemove = seed?.failStorageRemoveOnce ?? false;
  let failUpdatePaused = seed?.failUpdatePausedOnce ?? false;

  const spies = {
    updateSubmissionReview: vi.fn(),
    resolveDuplicateGroup: vi.fn(),
    dismissRejectedSubmission: vi.fn(),
    removeWarpedSheets: vi.fn(),
    createStudent: vi.fn(),
    applyDuplicateFlags: vi.fn(),
  };

  const examsService: ExamsService = {
    loadDashboard: vi.fn(async () => ({
      ok: true as const,
      data: { exams: [exam], answerKeys, submissions },
    })),
    getExamDetail: vi.fn(async () => ({
      ok: true as const,
      data: { exam, answerKeys, submissions },
    })),
    createExam: vi.fn(),
    updateExam: vi.fn(),
    upsertAnswerKeys: vi.fn(),
    rescoreSubmissions: vi.fn(),
  };

  const studentsService: StudentsService = {
    listStudents: vi.fn(async () => {
      if (failStudents) {
        const code = failStudents;
        failStudents = null;
        return {
          ok: false as const,
          error: {
            code,
            sqlState: code === "RLS_DENIED" ? "42501" : null,
            httpStatus: code === "RLS_DENIED" ? 403 : 500,
            userMessage: "Failed to load student roster.",
            retryable: code !== "RLS_DENIED",
            constraint: null,
            rawError: new Error("roster fail"),
          },
        };
      }
      return { ok: true as const, data: [...students] };
    }),
    createStudent: vi.fn(async (input) => {
      spies.createStudent(input);
      if (
        seed?.duplicateQrOnCreate &&
        students.some((s) => s.qr_value === input.qr_value)
      ) {
        return {
          ok: false as const,
          error: {
            code: "UNIQUE_VIOLATION" as const,
            sqlState: "23505",
            httpStatus: 409,
            userMessage:
              "A student with this QR value already exists. Select them from the dropdown instead.",
            retryable: false,
            constraint: "uq_students_qr_value",
            rawError: { code: "23505" },
          },
        };
      }
      const created: StudentRow = {
        id: `stu-new-${students.length + 1}`,
        name: input.name,
        section: input.section,
        qr_value: input.qr_value,
        created_at: "2026-12-21T08:00:00Z",
        updated_at: "2026-12-21T08:00:00Z",
      };
      students = [...students, created];
      return { ok: true as const, data: created };
    }),
    applyRosterDiff: vi.fn(),
  };

  const submissionsService: SubmissionsService = {
    listExamSubmissionsPaginated: vi.fn(async () => ({
      ok: true as const,
      data: submissions.map((s) => ({
        id: s.id,
        exam_id: s.exam_id,
        student_id: s.student_id,
        status: s.status,
        flags: s.flags,
        exif_captured_at: s.exif_captured_at,
        created_at: s.created_at,
      })),
    })),
    listExamSubmissionsFullPaginated: vi.fn(async () => ({
      ok: true as const,
      data: [...submissions],
    })),
    listFlaggedSubmissionsPaginated: vi.fn(async () => ({
      ok: true as const,
      data: submissions.filter(
        (s) => s.status === "flagged" || s.status === "rejected",
      ),
    })),
    listStudentsPaginated: vi.fn(async () => {
      const res = await studentsService.listStudents();
      if (!res.ok) {
        return {
          ok: false as const,
          error: {
            ...res.error,
            stage: "read" as const,
            orphanStoragePath: null,
          },
        };
      }
      return { ok: true as const, data: res.data };
    }),
    createWarpedSheetSignedUrl: vi.fn(async (path: string) => ({
      ok: true as const,
      data: {
        signedUrl: `https://signed.example.invalid/${path}`,
        expiresAtMs: Date.now() + 3_600_000,
      },
    })),
    persistScannedSheet: vi.fn(),
    applyDuplicateFlags: vi.fn(async (_examId, updates) => {
      spies.applyDuplicateFlags(updates);
      const updated: SubmissionRow[] = [];
      for (const upd of updates) {
        submissions = submissions.map((s) => {
          if (s.id === upd.id) {
            const next = { ...s, flags: [...upd.flags], status: upd.status };
            updated.push(next);
            return next;
          }
          return s;
        });
      }
      return { updated, failed: [], abortedReason: null };
    }),
    updateSubmissionReview: vi.fn(async (input) => {
      spies.updateSubmissionReview(input);
      if (seed?.delayUpdateMs) {
        await new Promise((r) => setTimeout(r, seed.delayUpdateMs));
      }
      if (failUpdatePaused) {
        failUpdatePaused = false;
        return {
          ok: false as const,
          error: {
            code: "PAUSED_OR_UNREACHABLE" as const,
            sqlState: null,
            httpStatus: 503,
            userMessage: "Database is waking up. Please retry.",
            retryable: true,
            constraint: null,
            rawError: new Error("paused"),
            stage: "db_update" as const,
            orphanStoragePath: null,
          },
        };
      }
      let patched: SubmissionRow | null = null;
      submissions = submissions.map((s) => {
        if (s.id !== input.submissionId) return s;
        patched = {
          ...s,
          student_id:
            input.student_id !== undefined ? input.student_id : s.student_id,
          set: input.set !== undefined ? input.set : s.set,
          answers: input.answers ? [...input.answers] : s.answers,
          score_raw:
            input.score_raw !== undefined ? input.score_raw : s.score_raw,
          score_pct:
            input.score_pct !== undefined ? input.score_pct : s.score_pct,
          flags: [...input.flags],
          status: input.status,
          updated_at: "2026-12-22T10:00:00Z",
        };
        return patched;
      });
      if (!patched) {
        return {
          ok: false as const,
          error: {
            code: "NOT_FOUND" as const,
            sqlState: null,
            httpStatus: 404,
            userMessage: "Submission not found.",
            retryable: false,
            constraint: null,
            rawError: null,
            stage: "db_update" as const,
            orphanStoragePath: null,
          },
        };
      }
      return { ok: true as const, data: patched };
    }),
    removeWarpedSheets: vi.fn(async (paths) => {
      spies.removeWarpedSheets(paths);
      return { ok: true as const, data: { removedPaths: [...paths] } };
    }),
    deleteSubmissionAndWarpedSheet: vi.fn(),
    resolveDuplicateGroup: vi.fn(async (input: ResolveDuplicateGroupInput) => {
      spies.resolveDuplicateGroup(input);
      const loserIds = new Set(input.losers.map((l) => l.id));
      submissions = submissions.filter((s) => !loserIds.has(s.id));
      const nextFlags = input.winner.flags.filter(
        (f) => f !== "DUPLICATE_STUDENT",
      );
      const nextWinner: SubmissionRow = {
        ...input.winner,
        flags: nextFlags,
        status: nextFlags.length === 0 ? "resolved" : "flagged",
      };
      submissions = submissions.map((s) =>
        s.id === nextWinner.id ? nextWinner : s,
      );
      if (failStorageRemove) {
        failStorageRemove = false;
        const loserPaths = input.losers
          .map((l) => l.warped_image_path)
          .filter(
            (p): p is string =>
              Boolean(p) && p !== input.winner.warped_image_path,
          );
        return {
          ok: true as const,
          data: {
            winner: nextWinner,
            deletedLoserIds: input.losers.map((l) => l.id),
            storageWarning: {
              failedPaths: loserPaths,
              error: {
                code: "RLS_DENIED" as const,
                sqlState: null,
                httpStatus: 403,
                userMessage: "Unable to delete old sheet photo from storage.",
                retryable: false,
                constraint: null,
                rawError: null,
                stage: "storage_remove" as const,
                orphanStoragePath: loserPaths[0] ?? null,
              },
            },
          },
        };
      }
      return {
        ok: true as const,
        data: {
          winner: nextWinner,
          deletedLoserIds: input.losers.map((l) => l.id),
          storageWarning: null,
        },
      };
    }),
    dismissRejectedSubmission: vi.fn(async (_examId, submissionId) => {
      spies.dismissRejectedSubmission(submissionId);
      const target = submissions.find((s) => s.id === submissionId);
      submissions = submissions.filter((s) => s.id !== submissionId);
      if (failStorageRemove && target?.warped_image_path) {
        failStorageRemove = false;
        return {
          ok: true as const,
          data: {
            deletedId: submissionId,
            storageWarning: {
              failedPaths: [target.warped_image_path],
              error: {
                code: "RLS_DENIED" as const,
                sqlState: null,
                httpStatus: 403,
                userMessage: "Unable to delete old sheet photo from storage.",
                retryable: false,
                constraint: null,
                rawError: null,
                stage: "storage_remove" as const,
                orphanStoragePath: target.warped_image_path,
              },
            },
          },
        };
      }
      return {
        ok: true as const,
        data: {
          deletedId: submissionId,
          storageWarning: null,
        },
      };
    }),
  };

  return { examsService, studentsService, submissionsService, spies };
}

describe("P5.1 + P5.2 MarkedSheetView, Results Tab, Drawer & Review Queue", () => {
  beforeEach(() => {
    stubDevice("desktop");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("RED #1 & #2 (AC-1..AC-4): MarkedSheetView renders SVG overlay states, BLANK tag, NEEDS REVIEW watermark iff flagged, and dynamically updates on key change", () => {
    const keyV1 = makeKey("A", 5, "A", { 2: "B", 3: "C", 4: "D", 5: "A" });
    const answers = make60Answers({
      1: "A",
      2: "A",
      3: "",
      4: "AC",
      5: "A",
    });

    const overlayV1 = computeMarkedSheetOverlayModel({
      layout: DEFAULT_ZG60_LAYOUT,
      itemCount: 5,
      answers,
      set: "A",
      answerKeys: [keyV1],
      status: "flagged",
      flags: ["BLANK_ITEM:3", "MULTI_FILL:4", "LOW_CONFIDENCE:5"],
    });

    const { rerender } = render(
      <MarkedSheetView
        overlay={overlayV1}
        imageUrl="https://signed.example.invalid/exam-1/sub-1.jpg"
        imageState="ready"
        imageError={null}
      />,
    );

    expect(screen.getByText("NEEDS REVIEW")).toBeInTheDocument();
    expect(screen.getByText("BLANK")).toBeInTheDocument();
    expect(
      document.querySelector('[data-visual-role="correct_fill"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-visual-role="wrong_mark"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-visual-role="blank_key_ring"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-visual-role="multi_amber"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-low-confidence="true"]'),
    ).not.toBeNull();

    // Dynamic key update + resolved status clears watermark without modifying image
    const keyV2 = makeKey("A", 5, "A", { 2: "A", 3: "C", 4: "D", 5: "A" });
    const overlayV2 = computeMarkedSheetOverlayModel({
      layout: DEFAULT_ZG60_LAYOUT,
      itemCount: 5,
      answers,
      set: "A",
      answerKeys: [keyV2],
      status: "resolved",
      flags: [],
    });
    rerender(
      <MarkedSheetView
        overlay={overlayV2}
        imageUrl="https://signed.example.invalid/exam-1/sub-1.jpg"
        imageState="ready"
        imageError={null}
      />,
    );
    expect(screen.queryByText("NEEDS REVIEW")).not.toBeInTheDocument();
  });

  it("RED #3 (AC-6, AC-7, BUG-011): Results KPIs exclude rejected/absent, Include absent students appends unscanned + rejected-only with — scores, and roster error shows inline alert + Retry", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}?tab=results`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createP5Services({
      failStudentsList: "RLS_DENIED",
      submissions: [
        {
          id: "sub-ok",
          exam_id: EXAM_ID,
          student_id: "stu-1",
          set: "A",
          answers: make60Answers({ 1: "A", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 5,
          score_pct: 100,
          status: "ok",
          flags: [],
          warped_image_path: "exam-1/sub-ok.jpg",
          source_filename: null,
          exif_captured_at: "2026-12-20T09:00:00Z",
          created_at: "2026-12-20T09:00:00Z",
          updated_at: "2026-12-20T09:00:00Z",
        },
        {
          id: "sub-rej",
          exam_id: EXAM_ID,
          student_id: "stu-2",
          set: null,
          answers: make60Answers({ 1: "", 2: "", 3: "", 4: "", 5: "" }),
          per_bubble_confidence: {},
          score_raw: 0,
          score_pct: 0,
          status: "rejected",
          flags: ["MARKS_NOT_FOUND"],
          warped_image_path: null,
          source_filename: null,
          exif_captured_at: null,
          created_at: "2026-12-20T09:05:00Z",
          updated_at: "2026-12-20T09:05:00Z",
        },
      ],
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        submissionsService={services.submissionsService}
      />,
    );

    // Average score must be 100.0% (rejected excluded)
    expect(await screen.findByText("100.0%")).toBeInTheDocument();

    // BUG-011: Roster failure shows inline role="alert" + Retry
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/failed to load student roster/i);
    fireEvent.click(within(alert).getByRole("button", { name: /retry/i }));

    await waitFor(() => {
      expect(screen.queryByText(/failed to load student roster/i)).not.toBeInTheDocument();
    });

    // Toggle "Include absent students" ON -> Ben Example (rejected-only) & Cara Fixture (unscanned) appear
    const toggle = screen.getByLabelText(/include absent students/i);
    fireEvent.click(toggle);

    expect(await screen.findByText("Cara Fixture")).toBeInTheDocument();
    // Clicking an absent row must NOT open MarkedSheetDrawer
    fireEvent.click(screen.getByText("Cara Fixture"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // KPI still 100.0%
    expect(screen.getByText("100.0%")).toBeInTheDocument();

    // Toggle OFF removes absent rows
    fireEvent.click(toggle);
    expect(screen.queryByText("Cara Fixture")).not.toBeInTheDocument();
  });

  it("RED #4 & AC-20 (AC-13): Desktop Review Queue bubble override confirms LOW_CONFIDENCE without blanking, transitions flagged -> resolved, and guards double-click with mutex", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}?tab=review`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createP5Services({
      delayUpdateMs: 40,
      submissions: [
        {
          id: "sub-low",
          exam_id: EXAM_ID,
          student_id: "stu-1",
          set: "A",
          answers: make60Answers({ 1: "A", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 5,
          score_pct: 100,
          status: "flagged",
          flags: ["LOW_CONFIDENCE:2"],
          warped_image_path: "exam-1/sub-low.jpg",
          source_filename: null,
          exif_captured_at: "2026-12-20T09:00:00Z",
          created_at: "2026-12-20T09:00:00Z",
          updated_at: "2026-12-20T09:00:00Z",
        },
      ],
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        submissionsService={services.submissionsService}
      />,
    );

    const bubbleBtn = await screen.findByRole("button", {
      name: /item 2, choice b/i,
    });
    // Rapid double-click MUST only invoke updateSubmissionReview ONCE (AC-20 mutex)
    fireEvent.click(bubbleBtn);
    fireEvent.click(bubbleBtn);

    await waitFor(() => {
      expect(services.spies.updateSubmissionReview).toHaveBeenCalledTimes(1);
    });
    const payload = services.spies.updateSubmissionReview.mock.calls[0]![0];
    expect(payload.answers[1]).toBe("B"); // confirmed, NOT blanked
    expect(payload.flags).toEqual([]);
    expect(payload.status).toBe("resolved");
  });

  it("RED #5 (AC-14, AC-15): Inline Quick-Add Student surfaces 23505 inline and assigning a colliding student flags BOTH rows", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}?tab=review`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createP5Services({
      duplicateQrOnCreate: true,
      submissions: [
        {
          id: "sub-unmatched",
          exam_id: EXAM_ID,
          student_id: null,
          set: "A",
          answers: make60Answers({ 1: "A", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 5,
          score_pct: 100,
          status: "flagged",
          flags: ["QR_NO_MATCH"],
          warped_image_path: "exam-1/sub-unmatched.jpg",
          source_filename: null,
          exif_captured_at: "2026-12-20T09:00:00Z",
          created_at: "2026-12-20T09:00:00Z",
          updated_at: "2026-12-20T09:00:00Z",
        },
        {
          id: "sub-existing",
          exam_id: EXAM_ID,
          student_id: "stu-1",
          set: "A",
          answers: make60Answers({ 1: "A", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 5,
          score_pct: 100,
          status: "ok",
          flags: [],
          warped_image_path: "exam-1/sub-existing.jpg",
          source_filename: null,
          exif_captured_at: "2026-12-20T08:50:00Z",
          created_at: "2026-12-20T08:50:00Z",
          updated_at: "2026-12-20T08:50:00Z",
        },
      ],
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        submissionsService={services.submissionsService}
      />,
    );

    // Open inline quick-add student form
    const quickAddToggle = await screen.findByRole("button", {
      name: /quick-add student/i,
    });
    fireEvent.click(quickAddToggle);

    fireEvent.change(screen.getByLabelText(/student name/i), {
      target: { value: "Ana Duplicate" },
    });
    fireEvent.change(screen.getByLabelText(/^section$/i), {
      target: { value: "10-A" },
    });
    fireEvent.change(screen.getByLabelText(/qr value/i), {
      target: { value: "QR-001" }, // collides with Ana Sample -> 23505
    });
    fireEvent.click(screen.getByRole("button", { name: /save & assign/i }));

    expect(
      await screen.findByText(/already exists/i),
    ).toBeInTheDocument();

    // Assign existing Ana Sample (stu-1) -> requires two-step inline confirmation with duplicate warning
    const selectBtn = screen.getByRole("button", { name: /assign ana sample/i });
    expect(within(selectBtn).getByText(/has scan/i)).toBeInTheDocument();
    fireEvent.click(selectBtn);

    // First click must NOT mutate immediately
    expect(services.spies.updateSubmissionReview).not.toHaveBeenCalled();
    expect(selectBtn).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByText(
        /ana sample already has a submission in this exam.*DUPLICATE_STUDENT/i,
      ),
    ).toBeInTheDocument();

    // Cancel aborts with 0 mutation calls
    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(services.spies.updateSubmissionReview).not.toHaveBeenCalled();
    expect(
      screen.queryByText(/already has a submission in this exam/i),
    ).not.toBeInTheDocument();

    // Re-select and confirm -> triggers DUPLICATE_STUDENT on BOTH
    fireEvent.click(selectBtn);
    fireEvent.click(screen.getByRole("button", { name: /confirm assign/i }));

    await waitFor(() => {
      expect(services.spies.updateSubmissionReview).toHaveBeenCalledTimes(1);
    });
    const targetCall = services.spies.updateSubmissionReview.mock.calls[0]![0];
    expect(targetCall.student_id).toBe("stu-1");
    expect(targetCall.flags).toContain("DUPLICATE_STUDENT");
    expect(services.spies.applyDuplicateFlags).toHaveBeenCalledTimes(1);
  });

  it("RED #6 (AC-17, AC-18): Side-by-Side Duplicate Resolver pre-selects newer UTC exif_captured_at, executes Keep This Scan, and surfaces Storage warning + Retry", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}?tab=review`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createP5Services({
      failStorageRemoveOnce: true,
      submissions: [
        {
          id: "sub-older",
          exam_id: EXAM_ID,
          student_id: "stu-1",
          set: "A",
          answers: make60Answers({ 1: "A", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 5,
          score_pct: 100,
          status: "flagged",
          flags: ["DUPLICATE_STUDENT"],
          warped_image_path: "exam-1/sub-older.jpg",
          source_filename: null,
          exif_captured_at: "2026-12-20T08:00:00Z",
          created_at: "2026-12-20T08:05:00Z",
          updated_at: "2026-12-20T08:05:00Z",
        },
        {
          id: "sub-newer",
          exam_id: EXAM_ID,
          student_id: "stu-1",
          set: "A",
          answers: make60Answers({ 1: "A", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 5,
          score_pct: 100,
          status: "flagged",
          flags: ["DUPLICATE_STUDENT"],
          warped_image_path: "exam-1/sub-newer.jpg",
          source_filename: null,
          exif_captured_at: "2026-12-20T09:00:00Z",
          created_at: "2026-12-20T09:05:00Z",
          updated_at: "2026-12-20T09:05:00Z",
        },
      ],
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        submissionsService={services.submissionsService}
      />,
    );

    expect(await screen.findByText(/recommended/i)).toBeInTheDocument();
    const keepButtons = screen.getAllByRole("button", {
      name: /keep this scan/i,
    });
    expect(keepButtons).toHaveLength(2);
    fireEvent.click(keepButtons[0]!);

    // First click must NOT delete immediately; shows inline confirmation
    expect(services.spies.resolveDuplicateGroup).not.toHaveBeenCalled();
    expect(
      screen.getByText(/keep this scan and permanently delete 1 other scan/i),
    ).toBeInTheDocument();

    // Cancel aborts with 0 mutation calls
    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(services.spies.resolveDuplicateGroup).not.toHaveBeenCalled();
    expect(
      screen.queryByText(/keep this scan and permanently delete/i),
    ).not.toBeInTheDocument();

    // Re-click Keep This Scan and Confirm Keep
    const keepButtonsAfterCancel = screen.getAllByRole("button", {
      name: /keep this scan/i,
    });
    fireEvent.click(keepButtonsAfterCancel[0]!);
    fireEvent.click(screen.getByRole("button", { name: /confirm keep/i }));

    await waitFor(() => {
      expect(services.spies.resolveDuplicateGroup).toHaveBeenCalledTimes(1);
    });

    // Post-DB Storage failure warning + Retry
    expect(
      await screen.findByText(/unable to delete old sheet photo/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /retry cleanup/i }));
    await waitFor(() => {
      expect(services.spies.removeWarpedSheets).toHaveBeenCalledTimes(1);
    });
  });

  it("Regression (AC-10, BUG-008): MarkedSheetDrawer sets inert on shell wrapper and restores focus to trigger AFTER inert clears", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}?tab=results`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createP5Services({
      submissions: [
        {
          id: "sub-1",
          exam_id: EXAM_ID,
          student_id: "stu-1",
          set: "A",
          answers: make60Answers({ 1: "A", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 5,
          score_pct: 100,
          status: "ok",
          flags: [],
          warped_image_path: "exam-1/sub-1.jpg",
          source_filename: null,
          exif_captured_at: "2026-12-20T09:00:00Z",
          created_at: "2026-12-20T09:00:00Z",
          updated_at: "2026-12-20T09:00:00Z",
        },
      ],
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        submissionsService={services.submissionsService}
      />,
    );

    const inspectBtn = await screen.findByRole("button", {
      name: /ana sample/i,
    });
    let inertAtFocusTime: Element | null | undefined = undefined;
    const focusSpy = vi.spyOn(inspectBtn, "focus").mockImplementation(() => {
      inertAtFocusTime = inspectBtn.closest("[inert]");
    });
    fireEvent.click(inspectBtn);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    const wrapper = document.querySelector("[data-app-shell-wrapper]");
    expect(wrapper?.hasAttribute("inert")).toBe(true);

    // Close drawer -> inert clears BEFORE focus restores to inspectBtn
    fireEvent.click(within(dialog).getByRole("button", { name: /close/i }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(wrapper?.hasAttribute("inert")).toBe(false);
    expect(focusSpy).toHaveBeenCalled();
    expect(inertAtFocusTime).toBeNull();
  });

  it("Regression (AC-11, AC-9): Mobile capability gating on ?tab=review shows desktop-only notice + link to ?tab=results and renders zero mutation controls", async () => {
    stubDevice("mobile-readonly");
    window.history.replaceState(null, "", `/exams/${EXAM_ID}?tab=review`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createP5Services({
      submissions: [
        {
          id: "sub-flag",
          exam_id: EXAM_ID,
          student_id: "stu-1",
          set: "A",
          answers: make60Answers({ 1: "", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 4,
          score_pct: 80,
          status: "flagged",
          flags: ["BLANK_ITEM:1"],
          warped_image_path: "exam-1/sub-flag.jpg",
          source_filename: null,
          exif_captured_at: "2026-12-20T09:00:00Z",
          created_at: "2026-12-20T09:00:00Z",
          updated_at: "2026-12-20T09:00:00Z",
        },
      ],
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        submissionsService={services.submissionsService}
      />,
    );

    expect(
      await screen.findByText(/review queue is available on desktop/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /view results/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /item 1, choice a/i }),
    ).not.toBeInTheDocument();
    expect(services.spies.updateSubmissionReview).not.toHaveBeenCalled();
  });

  it("Regression (AC-19, AC-21): Rejected Dismiss and PausedDbBanner retry", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}?tab=review`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createP5Services({
      submissions: [
        {
          id: "sub-rej",
          exam_id: EXAM_ID,
          student_id: null,
          set: null,
          answers: make60Answers({ 1: "", 2: "", 3: "", 4: "", 5: "" }),
          per_bubble_confidence: {},
          score_raw: 0,
          score_pct: 0,
          status: "rejected",
          flags: ["MARKS_NOT_FOUND"],
          warped_image_path: null,
          source_filename: null,
          exif_captured_at: null,
          created_at: "2026-12-20T09:05:00Z",
          updated_at: "2026-12-20T09:05:00Z",
        },
      ],
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        submissionsService={services.submissionsService}
      />,
    );

    const dismissBtn = await screen.findByRole("button", {
      name: /dismiss rejected/i,
    });
    fireEvent.click(dismissBtn);

    // First click must NOT delete immediately; shows inline confirmation
    expect(services.spies.dismissRejectedSubmission).not.toHaveBeenCalled();
    expect(
      screen.getByText(/permanently delete this rejected scan/i),
    ).toBeInTheDocument();

    // Cancel aborts with 0 mutation calls
    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(services.spies.dismissRejectedSubmission).not.toHaveBeenCalled();
    expect(
      screen.queryByText(/permanently delete this rejected scan/i),
    ).not.toBeInTheDocument();

    // Re-click Dismiss Rejected Scan and Confirm Dismiss
    fireEvent.click(
      screen.getByRole("button", { name: /dismiss rejected/i }),
    );
    fireEvent.click(screen.getByRole("button", { name: /confirm dismiss/i }));

    await waitFor(() => {
      expect(services.spies.dismissRejectedSubmission).toHaveBeenCalledWith(
        "sub-rej",
      );
    });
  });

  it("Regression (AC-21, BUG-010): PausedDbBanner retry re-executes failed bubble override while banner stays mounted", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}?tab=review`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createP5Services({
      failUpdatePausedOnce: true,
      submissions: [
        {
          id: "sub-paused",
          exam_id: EXAM_ID,
          student_id: "stu-1",
          set: "A",
          answers: make60Answers({ 1: "", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 4,
          score_pct: 80,
          status: "flagged",
          flags: ["BLANK_ITEM:1"],
          warped_image_path: "exam-1/sub-paused.jpg",
          source_filename: null,
          exif_captured_at: "2026-12-20T09:00:00Z",
          created_at: "2026-12-20T09:00:00Z",
          updated_at: "2026-12-20T09:00:00Z",
        },
      ],
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        submissionsService={services.submissionsService}
      />,
    );

    const bubbleBtn = await screen.findByRole("button", {
      name: /item 1, choice a/i,
    });
    fireEvent.click(bubbleBtn);

    const retryBtn = await screen.findByRole("button", { name: /retry/i });
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(services.spies.updateSubmissionReview).toHaveBeenCalledTimes(2);
    });
  });

  it("Regression (AC-10, BUG-007): MarkedSheetDrawer suspends capture-phase keydown guard while isSessionPaused is true", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}?tab=results`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createP5Services({
      submissions: [
        {
          id: "sub-bug007",
          exam_id: EXAM_ID,
          student_id: "stu-1",
          set: "A",
          answers: make60Answers({ 1: "A", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 5,
          score_pct: 100,
          status: "ok",
          flags: [],
          warped_image_path: "exam-1/sub-bug007.jpg",
          source_filename: null,
          exif_captured_at: "2026-12-20T09:00:00Z",
          created_at: "2026-12-20T09:00:00Z",
          updated_at: "2026-12-20T09:00:00Z",
        },
      ],
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        submissionsService={services.submissionsService}
      />,
    );

    const inspectBtn = await screen.findByRole("button", {
      name: /ana sample/i,
    });
    fireEvent.click(inspectBtn);

    expect(
      await screen.findByRole("dialog", { name: /ana sample/i }),
    ).toBeInTheDocument();

    // Pause session -> SessionExpiredModal opens and MarkedSheetDrawer must suspend capture-phase keydown
    harness.emitAuthEvent("SIGNED_OUT", null);
    expect(
      await screen.findByText(/session expired/i),
    ).toBeInTheDocument();

    // Escape should NOT close MarkedSheetDrawer while isSessionPaused is true
    fireEvent.keyDown(window, { key: "Escape" });
    expect(
      screen.getByRole("dialog", { name: /ana sample/i }),
    ).toBeInTheDocument();
  });

  it("Regression (AC-10, BUG-015): ExamDetailScreen clears inert on examId change / unmount while MarkedSheetDrawer is open", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}?tab=results`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createP5Services({
      submissions: [
        {
          id: "sub-bug015",
          exam_id: EXAM_ID,
          student_id: "stu-1",
          set: "A",
          answers: make60Answers({ 1: "A", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 5,
          score_pct: 100,
          status: "ok",
          flags: [],
          warped_image_path: "exam-1/sub-bug015.jpg",
          source_filename: null,
          exif_captured_at: "2026-12-20T09:00:00Z",
          created_at: "2026-12-20T09:00:00Z",
          updated_at: "2026-12-20T09:00:00Z",
        },
      ],
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        submissionsService={services.submissionsService}
      />,
    );

    const inspectBtn = await screen.findByRole("button", {
      name: /ana sample/i,
    });
    fireEvent.click(inspectBtn);
    await screen.findByRole("dialog", { name: /ana sample/i });

    const wrapper = document.querySelector("[data-app-shell-wrapper]");
    expect(wrapper?.hasAttribute("inert")).toBe(true);

    // Navigate to a different examId while drawer is open -> ExamDetailScreen remounts/unmounts and clears inert
    window.history.pushState(
      null,
      "",
      "/exams/22222222-2222-4222-8222-222222222222?tab=results",
    );
    fireEvent(window, new PopStateEvent("popstate"));

    await waitFor(() => {
      expect(wrapper?.hasAttribute("inert")).toBe(false);
    });
  });

  it("Regression (AC-19): Rejected Dismiss WITH non-null warped_image_path surfaces post-DB Storage warning and retries cleanup", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}?tab=review`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createP5Services({
      failStorageRemoveOnce: true,
      submissions: [
        {
          id: "sub-rej-img",
          exam_id: EXAM_ID,
          student_id: null,
          set: null,
          answers: make60Answers({ 1: "", 2: "", 3: "", 4: "", 5: "" }),
          per_bubble_confidence: {},
          score_raw: 0,
          score_pct: 0,
          status: "rejected",
          flags: ["UNREADABLE_FILE"],
          warped_image_path: "exam-1/sub-rej-img.jpg",
          source_filename: null,
          exif_captured_at: null,
          created_at: "2026-12-20T09:05:00Z",
          updated_at: "2026-12-20T09:05:00Z",
        },
      ],
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        submissionsService={services.submissionsService}
      />,
    );

    const dismissBtn = await screen.findByRole("button", {
      name: /dismiss rejected/i,
    });
    fireEvent.click(dismissBtn);
    expect(services.spies.dismissRejectedSubmission).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /confirm dismiss/i }));

    await waitFor(() => {
      expect(services.spies.dismissRejectedSubmission).toHaveBeenCalledWith(
        "sub-rej-img",
      );
    });

    expect(
      await screen.findByText(/unable to delete old sheet photo/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /retry cleanup/i }));

    await waitFor(() => {
      expect(services.spies.removeWarpedSheets).toHaveBeenCalledWith([
        "exam-1/sub-rej-img.jpg",
      ]);
    });
    await waitFor(() => {
      expect(
        screen.queryByText(/unable to delete old sheet photo/i),
      ).not.toBeInTheDocument();
    });
  });

  it("Regression (AC-21, LESSON-012): ExamDetailScreen handles !paged.ok explicitly when >= 1000 submissions fail pagination hydration", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}?tab=results`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const manySubmissions: SubmissionRow[] = Array.from(
      { length: 1000 },
      (_, idx) => ({
        id: `sub-${idx}`,
        exam_id: EXAM_ID,
        student_id: "stu-1",
        set: "A",
        answers: make60Answers({ 1: "A", 2: "B", 3: "C", 4: "D", 5: "A" }),
        per_bubble_confidence: {},
        score_raw: 5,
        score_pct: 100,
        status: "ok",
        flags: [],
        warped_image_path: null,
        source_filename: null,
        exif_captured_at: null,
        created_at: "2026-12-20T09:00:00Z",
        updated_at: "2026-12-20T09:00:00Z",
      }),
    );

    const services = createP5Services({ submissions: manySubmissions });
    vi.mocked(
      services.submissionsService.listExamSubmissionsFullPaginated,
    ).mockResolvedValueOnce({
      ok: false,
      error: {
        code: "PAUSED_OR_UNREACHABLE",
        sqlState: null,
        httpStatus: 503,
        userMessage: "Database is waking up. Please retry.",
        retryable: true,
        constraint: null,
        rawError: new Error("paused"),
        stage: "read",
        orphanStoragePath: null,
      },
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        submissionsService={services.submissionsService}
      />,
    );

    // PAUSED_OR_UNREACHABLE -> PausedDbBanner rendered instead of truncated rows
    expect(
      await screen.findByText(/database is sleeping/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/midterm algebra/i)).not.toBeInTheDocument();

    // Retry succeeds -> renders hydrated exam detail
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(await screen.findByText(/midterm algebra/i)).toBeInTheDocument();
  });

  it("displays source_filename in Review Queue list, inspector header, duplicate cards, and rejected card", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}?tab=review`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createP5Services({
      submissions: [
        {
          id: "sub-flag-name",
          exam_id: EXAM_ID,
          student_id: "stu-2",
          set: "A",
          answers: make60Answers({ 1: "A", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 5,
          score_pct: 100,
          status: "flagged",
          flags: ["LOW_CONFIDENCE:1"],
          warped_image_path: "exam-1/sub-flag-name.jpg",
          source_filename: "IMG_FLAG_001.JPG",
          exif_captured_at: "2026-12-20T09:00:00Z",
          created_at: "2026-12-20T09:05:00Z",
          updated_at: "2026-12-20T09:05:00Z",
        },
        {
          id: "sub-dup-1",
          exam_id: EXAM_ID,
          student_id: "stu-1",
          set: "A",
          answers: make60Answers({ 1: "A", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 5,
          score_pct: 100,
          status: "flagged",
          flags: ["DUPLICATE_STUDENT"],
          warped_image_path: "exam-1/sub-dup-1.jpg",
          source_filename: "DUP_OLDER.JPG",
          exif_captured_at: "2026-12-20T08:00:00Z",
          created_at: "2026-12-20T08:05:00Z",
          updated_at: "2026-12-20T08:05:00Z",
        },
        {
          id: "sub-dup-2",
          exam_id: EXAM_ID,
          student_id: "stu-1",
          set: "A",
          answers: make60Answers({ 1: "A", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 5,
          score_pct: 100,
          status: "flagged",
          flags: ["DUPLICATE_STUDENT"],
          warped_image_path: "exam-1/sub-dup-2.jpg",
          source_filename: "DUP_NEWER.JPG",
          exif_captured_at: "2026-12-20T09:00:00Z",
          created_at: "2026-12-20T09:05:00Z",
          updated_at: "2026-12-20T09:05:00Z",
        },
        {
          id: "sub-rej-name",
          exam_id: EXAM_ID,
          student_id: null,
          set: null,
          answers: make60Answers({}),
          per_bubble_confidence: {},
          score_raw: 0,
          score_pct: 0,
          status: "rejected",
          flags: ["MARKS_NOT_FOUND"],
          warped_image_path: null,
          source_filename: "BAD_PHOTO_99.HEIC",
          exif_captured_at: null,
          created_at: "2026-12-20T09:10:00Z",
          updated_at: "2026-12-20T09:10:00Z",
        },
      ],
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        submissionsService={services.submissionsService}
      />,
    );

    // Queue list shows filenames
    const queueList = await screen.findByLabelText(/flagged queue list/i);
    expect(within(queueList).getByText("IMG_FLAG_001.JPG")).toBeInTheDocument();
    expect(within(queueList).getByText("DUP_OLDER.JPG")).toBeInTheDocument();
    expect(within(queueList).getByText("DUP_NEWER.JPG")).toBeInTheDocument();
    expect(within(queueList).getByText("BAD_PHOTO_99.HEIC")).toBeInTheDocument();

    // Active inspector header shows filename
    const inspector = screen.getByLabelText(/review inspector/i);
    expect(
      within(inspector).getByText("File: IMG_FLAG_001.JPG"),
    ).toBeInTheDocument();

    // Selecting duplicate shows both filenames on DuplicateCompareCard
    fireEvent.click(within(queueList).getByText("DUP_OLDER.JPG"));
    expect(within(inspector).getByText("DUP_OLDER.JPG")).toBeInTheDocument();
    expect(within(inspector).getByText("DUP_NEWER.JPG")).toBeInTheDocument();

    // Selecting rejected shows filename in header and rejected banner
    fireEvent.click(within(queueList).getByText("BAD_PHOTO_99.HEIC"));
    expect(
      within(inspector).getByText("File: BAD_PHOTO_99.HEIC"),
    ).toBeInTheDocument();
    expect(
      within(inspector).getByText(/BAD_PHOTO_99\.HEIC: This scan was rejected/i),
    ).toBeInTheDocument();
  });

  it("inline student assignment confirmation differentiates neutral vs amber duplicate warning and resets on submission switch", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}?tab=review`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createP5Services({
      submissions: [
        {
          id: "sub-unmatched-1",
          exam_id: EXAM_ID,
          student_id: null,
          set: "A",
          answers: make60Answers({ 1: "A", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 5,
          score_pct: 100,
          status: "flagged",
          flags: ["QR_NO_MATCH"],
          warped_image_path: "exam-1/sub-unmatched-1.jpg",
          source_filename: "SHEET_01.JPG",
          exif_captured_at: "2026-12-20T09:00:00Z",
          created_at: "2026-12-20T09:00:00Z",
          updated_at: "2026-12-20T09:00:00Z",
        },
        {
          id: "sub-unmatched-2",
          exam_id: EXAM_ID,
          student_id: null,
          set: "A",
          answers: make60Answers({ 1: "A", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 5,
          score_pct: 100,
          status: "flagged",
          flags: ["QR_NO_MATCH"],
          warped_image_path: "exam-1/sub-unmatched-2.jpg",
          source_filename: "SHEET_02.JPG",
          exif_captured_at: "2026-12-20T09:01:00Z",
          created_at: "2026-12-20T09:01:00Z",
          updated_at: "2026-12-20T09:01:00Z",
        },
        {
          id: "sub-ana-ok",
          exam_id: EXAM_ID,
          student_id: "stu-1",
          set: "A",
          answers: make60Answers({ 1: "A", 2: "B", 3: "C", 4: "D", 5: "A" }),
          per_bubble_confidence: {},
          score_raw: 5,
          score_pct: 100,
          status: "ok",
          flags: [],
          warped_image_path: "exam-1/sub-ana-ok.jpg",
          source_filename: "ANA_OK.JPG",
          exif_captured_at: "2026-12-20T08:50:00Z",
          created_at: "2026-12-20T08:50:00Z",
          updated_at: "2026-12-20T08:50:00Z",
        },
        {
          id: "sub-ben-rejected",
          exam_id: EXAM_ID,
          student_id: "stu-2",
          set: null,
          answers: make60Answers({}),
          per_bubble_confidence: {},
          score_raw: 0,
          score_pct: 0,
          status: "rejected",
          flags: ["MARKS_NOT_FOUND"],
          warped_image_path: null,
          source_filename: "BEN_REJ.JPG",
          exif_captured_at: null,
          created_at: "2026-12-20T08:55:00Z",
          updated_at: "2026-12-20T08:55:00Z",
        },
      ],
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
        submissionsService={services.submissionsService}
      />,
    );

    const anaBtn = await screen.findByRole("button", {
      name: /assign ana sample/i,
    });
    const benBtn = screen.getByRole("button", { name: /assign ben example/i });

    // Ana has an active non-rejected submission -> "Has scan" badge shown
    expect(within(anaBtn).getByText(/has scan/i)).toBeInTheDocument();
    // Ben only has a rejected submission -> NO "Has scan" badge
    expect(within(benBtn).queryByText(/has scan/i)).not.toBeInTheDocument();

    // Selecting Ana shows amber duplicate warning banner
    fireEvent.click(anaBtn);
    const dupWarningText = screen.getByText(
      /ana sample already has a submission in this exam.*DUPLICATE_STUDENT/i,
    );
    expect(dupWarningText.closest(".alert-amber")).not.toBeNull();
    expect(services.spies.updateSubmissionReview).not.toHaveBeenCalled();

    // Switching to Ben shows neutral/olive confirmation without duplicate warning
    fireEvent.click(benBtn);
    const neutralText = screen.getByText(
      /assign ben example \(10-a\) to this sheet\?/i,
    );
    expect(neutralText.closest(".alert-olive")).not.toBeNull();
    expect(
      screen.queryByText(/already has a submission in this exam/i),
    ).not.toBeInTheDocument();

    // Switching active submission in the queue resets pendingStudentId
    const queueList = screen.getByLabelText(/flagged queue list/i);
    fireEvent.click(within(queueList).getByText("SHEET_02.JPG"));
    expect(
      screen.queryByText(/assign ben example \(10-a\) to this sheet\?/i),
    ).not.toBeInTheDocument();
    expect(services.spies.updateSubmissionReview).not.toHaveBeenCalled();
  });
});
