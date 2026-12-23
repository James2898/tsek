import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import type { AnswerChoice, ExamRow, AnswerKeyRow, SubmissionRow, StudentRow } from "@/services/database.types";
import type { ExamsService, RescoreBatchResult } from "@/services/examsService";
import type { StudentsService } from "@/services/studentsService";
import {
  createMockAuthService,
  createMockSession,
} from "@/test/authTestHelpers";

const EXAM_ID = "11111111-1111-4111-8111-111111111111";

function makeKeyArray(len: number, choice: AnswerChoice = "A"): AnswerChoice[] {
  return Array.from({ length: len }, () => choice);
}

function make60Raw(choice = "A", overrides: Record<number, string> = {}): string[] {
  const arr = Array.from({ length: 60 }, () => choice);
  for (const [k, v] of Object.entries(overrides)) {
    arr[Number(k) - 1] = v;
  }
  return arr;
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
      value: 390,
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

function createInMemoryServices(seed?: {
  exam?: ExamRow;
  answerKeys?: AnswerKeyRow[];
  submissions?: SubmissionRow[];
  students?: StudentRow[];
  rescoreOverride?: () => Promise<RescoreBatchResult>;
}) {
  let exam: ExamRow = seed?.exam ?? {
    id: EXAM_ID,
    title: "Midterm Algebra",
    subject: "Mathematics",
    layout: "zg60",
    item_count: 60,
    photos_cleared_at: null,
    created_at: "2026-12-20T08:00:00Z",
  };
  let answerKeys: AnswerKeyRow[] = seed?.answerKeys ?? [
    {
      id: "ak-a",
      exam_id: EXAM_ID,
      set: "A",
      answers: makeKeyArray(exam.item_count, "A"),
      updated_at: "2026-12-20T08:05:00Z",
    },
  ];
  let submissions: SubmissionRow[] = seed?.submissions ?? [];
  const students: StudentRow[] = seed?.students ?? [
    {
      id: "stu-1",
      name: "Dela Cruz, Mateo",
      section: "10-Rizal",
      qr_value: "QR-001",
      created_at: "2026-12-19T08:00:00Z",
      updated_at: "2026-12-19T08:00:00Z",
    },
  ];

  const updateExamSpy = vi.fn<ExamsService["updateExam"]>(async (_id, update) => {
    exam = { ...exam, ...update };
    return { ok: true, data: exam };
  });

  const upsertKeysSpy = vi.fn<ExamsService["upsertAnswerKeys"]>(
    async (examId, _expected, keys) => {
      const bySet = new Map(answerKeys.map((k) => [k.set, k]));
      const saved: AnswerKeyRow[] = [];
      for (const k of keys) {
        const row: AnswerKeyRow = {
          id: bySet.get(k.set)?.id ?? `ak-${k.set.toLowerCase()}`,
          exam_id: examId,
          set: k.set,
          answers: [...k.answers],
          updated_at: "2026-12-21T08:00:00Z",
        };
        bySet.set(k.set, row);
        saved.push(row);
      }
      answerKeys = Array.from(bySet.values());
      return { ok: true, data: saved };
    },
  );

  const rescoreSpy = vi.fn<ExamsService["rescoreSubmissions"]>(
    async (_examId, mode, patches) => {
      if (seed?.rescoreOverride) {
        return seed.rescoreOverride();
      }
      const changed = patches.filter((p) => p.changed);
      const patchById = new Map(changed.map((p) => [p.id, p]));
      submissions = submissions.map((s) => {
        const patch = patchById.get(s.id);
        if (!patch) return s;
        return mode === "key_edit"
          ? { ...s, score_raw: patch.score_raw, score_pct: patch.score_pct }
          : {
              ...s,
              score_raw: patch.score_raw,
              score_pct: patch.score_pct,
              flags: [...patch.flags],
              status: patch.status,
            };
      });
      return {
        status: "success",
        updatedCount: changed.length,
        unchangedCount: patches.length - changed.length,
        failed: [],
        notAttemptedCount: 0,
        abortedReason: null,
        error: null,
      };
    },
  );

  const examsService: ExamsService = {
    loadDashboard: vi.fn(async () => ({
      ok: true as const,
      data: {
        exams: [exam],
        answerKeys: [...answerKeys],
        submissions: submissions.map((s) => ({
          id: s.id,
          exam_id: s.exam_id,
          student_id: s.student_id,
          set: s.set,
          score_raw: s.score_raw,
          score_pct: s.score_pct,
          status: s.status,
          flags: s.flags,
          warped_image_path: s.warped_image_path,
          source_filename: s.source_filename,
          exif_captured_at: s.exif_captured_at,
          created_at: s.created_at,
          updated_at: s.updated_at,
        })),
      },
    })),
    getExamDetail: vi.fn(async (id: string) => {
      if (id !== exam.id) {
        return {
          ok: false as const,
          error: {
            code: "NOT_FOUND" as const,
            sqlState: null,
            httpStatus: 404,
            userMessage: "Exam not found.",
            retryable: false,
            constraint: null,
            rawError: null,
          },
        };
      }
      return {
        ok: true as const,
        data: {
          exam,
          answerKeys: [...answerKeys],
          submissions: [...submissions],
        },
      };
    }),
    createExam: vi.fn(async (input) => {
      exam = {
        id: EXAM_ID,
        title: input.title.trim(),
        subject: input.subject.trim(),
        layout: input.layout ?? "zg60",
        item_count: input.item_count,
        photos_cleared_at: null,
        created_at: "2026-12-21T08:00:00Z",
      };
      return { ok: true as const, data: exam };
    }),
    updateExam: updateExamSpy,
    upsertAnswerKeys: upsertKeysSpy,
    rescoreSubmissions: rescoreSpy,
  };

  const studentsService: StudentsService = {
    listStudents: vi.fn(async () => ({ ok: true as const, data: students })),
    createStudent: vi.fn(),
    applyRosterDiff: vi.fn(),
  };

  return {
    examsService,
    studentsService,
    updateExamSpy,
    upsertKeysSpy,
    rescoreSpy,
  };
}

describe("P3.2 Exams Dashboard, Detail & Answer Key Editor", () => {
  const origUA = navigator.userAgent;
  const origWidth = window.innerWidth;
  const origMM = window.matchMedia;

  beforeEach(() => {
    stubDevice("desktop");
  });

  afterEach(() => {
    window.history.replaceState(null, "", "/");
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: origUA,
    });
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: origWidth,
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: origMM,
    });
  });

  it("RED #6: lowers item_count 60 -> 40, dims/disables Q41-Q60, retains draft on 60->40->60, blocks missing active items, and saves length 40", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}/keys`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createInMemoryServices({
      answerKeys: [
        {
          id: "ak-a",
          exam_id: EXAM_ID,
          set: "A",
          answers: makeKeyArray(60, "A"),
          updated_at: "2026-12-20T08:05:00Z",
        },
      ],
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
      />,
    );

    const itemCountInput = await screen.findByLabelText(/item count/i);
    // Change Q45 to B while 60 items active
    const q45B = screen.getByLabelText("Question 45 choice B");
    fireEvent.click(q45B);
    expect(q45B).toHaveAttribute("aria-pressed", "true");

    // Lower item_count to 40
    fireEvent.change(itemCountInput, { target: { value: "40" } });

    const q41A = screen.getByLabelText("Question 41 choice A");
    expect(q41A).toBeDisabled();
    expect(q41A).toHaveAttribute("aria-disabled", "true");

    // Toggle back to 60 -> Q45 still retains "B" in memory
    fireEvent.change(itemCountInput, { target: { value: "60" } });
    expect(screen.getByLabelText("Question 45 choice B")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Back to 40 and save -> persists length 40
    fireEvent.change(itemCountInput, { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(services.upsertKeysSpy).toHaveBeenCalled();
    });
    const [, expectedLen, savedKeys] = services.upsertKeysSpy.mock.calls[0]!;
    expect(expectedLen).toBe(40);
    expect(savedKeys[0]?.answers).toHaveLength(40);
  });

  it("RED #7: editing answer key with existing submissions triggers batch rescore and shows updated average on /exams/:id", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}/keys`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const subA: SubmissionRow = {
      id: "sub-a-1",
      exam_id: EXAM_ID,
      student_id: "stu-1",
      set: "A",
      // Answers: Q1="B", Q2..Q10="A" -> against all-"A" key = 9/10 (90%)
      answers: make60Raw("A", { 1: "B" }),
      per_bubble_confidence: {},
      score_raw: 9,
      score_pct: 90,
      status: "ok",
      flags: [],
      warped_image_path: null,
      source_filename: null,
      exif_captured_at: null,
      created_at: "2026-12-20T09:00:00Z",
      updated_at: "2026-12-20T09:00:00Z",
    };

    const services = createInMemoryServices({
      exam: {
        id: EXAM_ID,
        title: "Quiz 1",
        subject: "Physics",
        layout: "zg60",
        item_count: 10,
        photos_cleared_at: null,
        created_at: "2026-12-20T08:00:00Z",
      },
      answerKeys: [
        {
          id: "ak-a",
          exam_id: EXAM_ID,
          set: "A",
          answers: makeKeyArray(10, "A"),
          updated_at: "2026-12-20T08:05:00Z",
        },
      ],
      submissions: [subA],
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
      />,
    );

    const q1B = await screen.findByLabelText("Question 1 choice B");
    fireEvent.click(q1B);

    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(services.rescoreSpy).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText(/1 submission rescored/i)).toBeInTheDocument();

    // Navigate back to /exams/:id and verify updated 100% average
    fireEvent.click(screen.getByRole("button", { name: /back to exam/i }));
    expect(await screen.findByText(/100(\.0)?%/)).toBeInTheDocument();
  });

  it("RED #8 + BUG-006/007/008: changing item_count with existing submissions opens accessible confirmation modal with inert background and restores focus after inert clears", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}/keys`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const subA: SubmissionRow = {
      id: "sub-a-1",
      exam_id: EXAM_ID,
      student_id: "stu-1",
      set: "A",
      answers: make60Raw("A"),
      per_bubble_confidence: {},
      score_raw: 60,
      score_pct: 100,
      status: "ok",
      flags: [],
      warped_image_path: null,
      source_filename: null,
      exif_captured_at: null,
      created_at: "2026-12-20T09:00:00Z",
      updated_at: "2026-12-20T09:00:00Z",
    };

    const services = createInMemoryServices({
      submissions: [subA],
    });

    const { container } = render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
      />,
    );

    const itemCountInput = await screen.findByLabelText(/item count/i);
    fireEvent.change(itemCountInput, { target: { value: "40" } });

    const saveButton = screen.getByRole("button", { name: /save changes/i });
    const focusInertStates: boolean[] = [];
    const origFocus = saveButton.focus.bind(saveButton);
    vi.spyOn(saveButton, "focus").mockImplementation(() => {
      focusInertStates.push(Boolean(saveButton.closest("[inert]")));
      origFocus();
    });

    fireEvent.click(saveButton);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByText(/60.*40/)).toBeInTheDocument();
    expect(within(dialog).getByText(/1 existing submission/i)).toBeInTheDocument();

    const shellWrapper = container.querySelector("[data-app-shell-wrapper]");
    expect(shellWrapper?.hasAttribute("inert")).toBe(true);

    // Cancel performs zero DB writes and restores focus AFTER inert clears (BUG-008)
    fireEvent.click(within(dialog).getByRole("button", { name: /cancel/i }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(services.updateExamSpy).not.toHaveBeenCalled();
    expect(shellWrapper?.hasAttribute("inert")).toBe(false);
    expect(focusInertStates).toEqual([false]);

    // Confirm persists exam, keys, and full rescore
    fireEvent.click(saveButton);
    const confirmDialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: /confirm & rescore/i }),
    );

    await waitFor(() => {
      expect(services.updateExamSpy).toHaveBeenCalledTimes(1);
      expect(services.rescoreSpy).toHaveBeenCalledWith(
        EXAM_ID,
        "item_count_change",
        expect.any(Array),
      );
    });
  });

  it("mobile-readonly gating: /exams/new shows desktop-only notice and /exams/:id/keys renders read-only grid without mutations", async () => {
    stubDevice("mobile-readonly");
    window.history.replaceState(null, "", "/exams/new");
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createInMemoryServices();

    const { unmount } = render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
      />,
    );

    expect(
      await screen.findByText(/creating exams is available on desktop browsers/i),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/exam title/i)).not.toBeInTheDocument();
    unmount();

    window.history.replaceState(null, "", `/exams/${EXAM_ID}/keys`);
    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
      />,
    );

    expect(
      await screen.findByText(/editing answer keys is available on desktop/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /save changes/i }),
    ).not.toBeInTheDocument();
    const q1A = screen.getByLabelText("Question 1 choice A");
    expect(q1A).toBeDisabled();
  });

  it("displays enabled Phase 4 Quick-Start Scan, enabled Phase 5 Review Queue, and Phase 5.3 disabled hints on /exams dashboard", async () => {
    window.history.replaceState(null, "", "/exams");
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createInMemoryServices();

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
      />,
    );

    // AC-22: Await loaded dashboard data (exam row rendered) so loadDashboard() has resolved before checking enabled controls
    expect(await screen.findByText("Midterm Algebra")).toBeInTheDocument();
    const kpiStrip = screen.getByRole("region", { name: /exams summary kpis/i });
    expect(within(kpiStrip).getByText("Total Exams")).toBeInTheDocument();
    expect(within(kpiStrip).getByText("Graded Sheets")).toBeInTheDocument();
    expect(within(kpiStrip).getByText("Average Score")).toBeInTheDocument();
    expect(within(kpiStrip).getByText("Needs Review")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /scan \/ upload sheets/i }),
    ).not.toBeDisabled();
    expect(
      screen.getByRole("button", { name: /open review queue/i }),
    ).not.toBeDisabled();
    expect(
      screen.queryByText("Available in Phase 5.3"),
    ).not.toBeInTheDocument();
  });

  it("RED-13a: replaces CSV_EXPORT, PDF_EXPORT, and PHOTO_CLEANUP placeholders with live controls", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createInMemoryServices();

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "Midterm Algebra" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/available in phase 5\.3/i),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /export results csv/i }),
    ).not.toBeDisabled();
    expect(
      screen.getByRole("button", { name: /manage storage|clear exam photos/i }),
    ).not.toBeDisabled();
  });

  it("blocks Save on missing active items when increasing item_count and surfaces Retry Rescore on partial rescore failure (AC-16, AC-22)", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}/keys`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });

    let failRescore = true;
    const services = createInMemoryServices({
      exam: {
        id: EXAM_ID,
        title: "Quiz 2",
        subject: "Biology",
        layout: "zg60",
        item_count: 10,
        photos_cleared_at: null,
        created_at: "2026-12-20T08:00:00Z",
      },
      answerKeys: [
        {
          id: "ak-a",
          exam_id: EXAM_ID,
          set: "A",
          answers: makeKeyArray(10, "A"),
          updated_at: "2026-12-20T08:05:00Z",
        },
      ],
      submissions: [
        {
          id: "sub-1",
          exam_id: EXAM_ID,
          student_id: "stu-1",
          set: "A",
          answers: make60Raw("A"),
          per_bubble_confidence: {},
          score_raw: 10,
          score_pct: 100,
          status: "ok",
          flags: [],
          warped_image_path: null,
          source_filename: null,
          exif_captured_at: null,
          created_at: "2026-12-20T09:00:00Z",
          updated_at: "2026-12-20T09:00:00Z",
        },
      ],
      rescoreOverride: async () => {
        if (failRescore) {
          return {
            status: "partial_failure",
            updatedCount: 0,
            unchangedCount: 0,
            failed: [
              {
                submissionId: "sub-1",
                error: {
                  code: "UNKNOWN_DB_ERROR",
                  sqlState: null,
                  httpStatus: 500,
                  userMessage: "Temporary error",
                  retryable: true,
                  constraint: null,
                  rawError: null,
                },
              },
            ],
            notAttemptedCount: 0,
            abortedReason: null,
            error: null,
          };
        }
        return {
          status: "success",
          updatedCount: 1,
          unchangedCount: 0,
          failed: [],
          notAttemptedCount: 0,
          abortedReason: null,
          error: null,
        };
      },
    });

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
      />,
    );

    // Increase item_count 10 -> 12 without filling Q11 & Q12 -> blocks Save and lists missing Q11, Q12
    const itemCountInput = await screen.findByLabelText(/item count/i);
    fireEvent.change(itemCountInput, { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(
      await screen.findByText(/missing — set a: q11, q12/i),
    ).toBeInTheDocument();
    expect(services.updateExamSpy).not.toHaveBeenCalled();

    // Revert to 10, edit Q1 -> B, save -> triggers partial_failure warning + Retry Rescore
    fireEvent.change(itemCountInput, { target: { value: "10" } });
    fireEvent.click(screen.getByLabelText("Question 1 choice B"));
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(
      await screen.findByText(/stored scores may be out of date/i),
    ).toBeInTheDocument();
    const retryBtn = screen.getByRole("button", { name: /retry rescore/i });

    failRescore = false;
    fireEvent.click(retryBtn);

    expect(
      await screen.findByText(/1 submission rescored/i),
    ).toBeInTheDocument();
  });

  it("BUG-007: yields Escape to SessionExpiredModal when session pauses while ItemCountConfirmModal is open", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}/keys`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createInMemoryServices({
      submissions: [
        {
          id: "sub-1",
          exam_id: EXAM_ID,
          student_id: "stu-1",
          set: "A",
          answers: make60Raw("A"),
          per_bubble_confidence: {},
          score_raw: 60,
          score_pct: 100,
          status: "ok",
          flags: [],
          warped_image_path: null,
          source_filename: null,
          exif_captured_at: null,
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
      />,
    );

    const itemCountInput = await screen.findByLabelText(/item count/i);
    fireEvent.change(itemCountInput, { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    // Trigger unexpected SIGNED_OUT so SessionExpiredModal opens (isSessionPaused = true)
    harness.emitAuthEvent("SIGNED_OUT", null);

    expect(
      await screen.findByRole("heading", { name: /session expired/i }),
    ).toBeInTheDocument();

    // Pressing Escape while paused must NOT close ItemCountConfirmModal underneath
    fireEvent.keyDown(window, { key: "Escape" });
    expect(
      screen.getByText(/confirm item count change/i),
    ).toBeInTheDocument();
  });

  it("BUG-005 / AC-22: PausedDbBanner Retry on /exams/new keeps banner mounted while in flight and re-invokes createExam", async () => {
    window.history.replaceState(null, "", "/exams/new");
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createInMemoryServices();

    let resolveRetry!: (
      value: Awaited<ReturnType<ExamsService["createExam"]>>,
    ) => void;
    let callCount = 0;
    const createExamMock = vi.fn<ExamsService["createExam"]>(async (input) => {
      callCount += 1;
      if (callCount === 1) {
        return {
          ok: false,
          error: {
            code: "PAUSED_OR_UNREACHABLE",
            sqlState: null,
            httpStatus: 503,
            userMessage:
              "Database is sleeping (free tier). Unpause in Supabase Dashboard and retry.",
            retryable: true,
            constraint: null,
            rawError: null,
          },
        };
      }
      return new Promise((resolve) => {
        resolveRetry = resolve;
        void input;
      });
    });
    services.examsService.createExam = createExamMock;

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
      />,
    );

    fireEvent.change(await screen.findByLabelText(/exam title/i), {
      target: { value: "Finals" },
    });
    fireEvent.change(screen.getByLabelText(/subject/i), {
      target: { value: "Chemistry" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /create exam & configure keys/i }),
    );

    const pausedBanner = await screen.findByText(/database is sleeping/i);
    expect(pausedBanner).toBeInTheDocument();
    expect(createExamMock).toHaveBeenCalledTimes(1);

    const retryBtn = screen.getByRole("button", { name: /^retry$/i });
    fireEvent.click(retryBtn);

    // Banner stays mounted and Retry button is disabled + aria-busy while retry is in flight
    await waitFor(() => {
      expect(createExamMock).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByText(/database is sleeping/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^retry$/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^retry$/i })).toHaveAttribute(
      "aria-busy",
      "true",
    );

    resolveRetry({
      ok: true,
      data: {
        id: EXAM_ID,
        title: "Finals",
        subject: "Chemistry",
        layout: "zg60",
        item_count: 60,
        photos_cleared_at: null,
        created_at: "2026-12-21T08:00:00Z",
      },
    });

    await waitFor(() => {
      expect(window.location.pathname).toBe(`/exams/${EXAM_ID}/keys`);
    });
  });

  it("AC-22: surfaces inline alert with Retry inside Section Progress when studentsService.listStudents() returns RLS_DENIED", async () => {
    window.history.replaceState(null, "", "/exams");
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createInMemoryServices();

    const listStudentsMock = vi
      .fn<StudentsService["listStudents"]>()
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: "RLS_DENIED",
          sqlState: "42501",
          httpStatus: 403,
          userMessage: "You do not have permission to view students.",
          retryable: false,
          constraint: null,
          rawError: { code: "42501" },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: [
          {
            id: "stu-1",
            name: "Dela Cruz, Mateo",
            section: "10-Rizal",
            qr_value: "QR-001",
            created_at: "2026-12-19T08:00:00Z",
            updated_at: "2026-12-19T08:00:00Z",
          },
        ],
      });
    services.studentsService.listStudents = listStudentsMock;

    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
      />,
    );

    const sectionCard = await screen.findByRole("region", {
      name: /section progress/i,
    });
    const alert = await within(sectionCard).findByRole("alert");
    expect(alert).toHaveTextContent(/do not have permission to view students/i);
    expect(
      within(sectionCard).queryByText(/no students in roster yet/i),
    ).not.toBeInTheDocument();

    fireEvent.click(within(sectionCard).getByRole("button", { name: /retry/i }));

    expect(await within(sectionCard).findByText("10-Rizal")).toBeInTheDocument();
    expect(within(sectionCard).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("RED #10 (AC-25..AC-28): Import Key modal merges pasted answers into selected Set B draft with overwrite warning, switches active tab, performs zero Supabase writes, and restores focus after inert clears", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}/keys`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createInMemoryServices({
      exam: {
        id: EXAM_ID,
        title: "Quiz Import",
        subject: "Science",
        layout: "zg60",
        item_count: 10,
        photos_cleared_at: null,
        created_at: "2026-12-20T08:00:00Z",
      },
      answerKeys: [
        {
          id: "ak-a",
          exam_id: EXAM_ID,
          set: "A",
          answers: makeKeyArray(10, "A"),
          updated_at: "2026-12-20T08:05:00Z",
        },
        {
          id: "ak-b",
          exam_id: EXAM_ID,
          set: "B",
          answers: makeKeyArray(10, "D"),
          updated_at: "2026-12-20T08:06:00Z",
        },
      ],
    });

    const { container } = render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
      />,
    );

    const importTrigger = await screen.findByRole("button", {
      name: /import key/i,
    });

    const focusInertStates: boolean[] = [];
    const origFocus = importTrigger.focus.bind(importTrigger);
    vi.spyOn(importTrigger, "focus").mockImplementation(() => {
      focusInertStates.push(Boolean(importTrigger.closest("[inert]")));
      origFocus();
    });

    fireEvent.click(importTrigger);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");

    const shellWrapper = container.querySelector("[data-app-shell-wrapper]");
    expect(shellWrapper?.hasAttribute("inert")).toBe(true);

    // Defaults to Set A, switch destination to Set B
    const destSelect = within(dialog).getByLabelText(/destination set/i);
    expect(destSelect).toHaveValue("A");
    fireEvent.change(destSelect, { target: { value: "B" } });
    expect(
      within(dialog).getByText(/destination: set b \(10 \/ 10 filled\)/i),
    ).toBeInTheDocument();

    // Paste 2 valid items + 1 above item_count (Q15 ignored)
    const textarea = within(dialog).getByLabelText(/paste answer key/i);
    fireEvent.change(textarea, {
      target: { value: "1. B\n2. c\n15. A" },
    });

    // Shows overwrite warning for 2 existing answers in Set B and ignored warning for Q15
    expect(
      within(dialog).getByText(/will overwrite 2 existing answers in set b/i),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/1 answer.*above q10.*ignored/i),
    ).toBeInTheDocument();

    const applyBtn = within(dialog).getByRole("button", {
      name: /^import into set b$/i,
    });
    expect(applyBtn).not.toBeDisabled();
    fireEvent.click(applyBtn);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    // Background inert cleared and focus restored post-commit (BUG-008)
    expect(shellWrapper?.hasAttribute("inert")).toBe(false);
    expect(focusInertStates).toEqual([false]);

    // Switched active tab to Set B, updated ONLY Q1 & Q2, left Q3 as "D"
    const setBTab = screen.getByRole("tab", { name: /set b/i });
    expect(setBTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByLabelText("Question 1 choice B")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByLabelText("Question 2 choice C")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByLabelText("Question 3 choice D")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Unsaved changes indicator shown, ZERO Supabase writes until Save Changes
    expect(screen.getByText(/unsaved changes/i)).toBeInTheDocument();
    expect(services.upsertKeysSpy).not.toHaveBeenCalled();
    expect(services.updateExamSpy).not.toHaveBeenCalled();
  });

  it("RED #11 (AC-25, AC-26, AC-29): invalid lines or duplicate questions keep Import button disabled with inline errors, and mobile-readonly hides Import Key button", async () => {
    window.history.replaceState(null, "", `/exams/${EXAM_ID}/keys`);
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const services = createInMemoryServices();

    const { unmount } = render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /import key/i }),
    );
    const dialog = await screen.findByRole("dialog");

    const textarea = within(dialog).getByLabelText(/paste answer key/i);
    fireEvent.change(textarea, {
      target: { value: "1. A\n2. E\n1. B" },
    });

    const alert = within(dialog).getByRole("alert");
    expect(alert).toHaveTextContent(/line 2/i);
    expect(alert).toHaveTextContent(/duplicate question 1/i);

    const applyBtn = within(dialog).getByRole("button", {
      name: /^import into set a$/i,
    });
    expect(applyBtn).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("button", { name: /cancel/i }));
    unmount();

    // Mobile-readonly hides Import Key button completely
    stubDevice("mobile-readonly");
    window.history.replaceState(null, "", `/exams/${EXAM_ID}/keys`);
    render(
      <App
        authService={harness.service}
        examsService={services.examsService}
        studentsService={services.studentsService}
      />,
    );

    expect(
      await screen.findByText(/editing answer keys is available on desktop/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /import key/i }),
    ).not.toBeInTheDocument();
  });
});
