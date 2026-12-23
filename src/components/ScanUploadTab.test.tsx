import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/components/AuthProvider";
import { ScanUploadTab } from "@/components/ScanUploadTab";
import {
  OMR_PROTOCOL_VERSION,
  type EngineState,
  type ScanJobInput,
  type ScanJobResult,
} from "@/domain/omrProtocol";
import type {
  AnswerChoice,
  AnswerKeyRow,
  ExamRow,
  StudentRow,
  SubmissionRow,
} from "@/services/database.types";
import * as scannerClientModule from "@/services/scannerClient";
import type { ScannerClient } from "@/services/scannerClient";
import type {
  PersistScannedSheetInput,
  PersistScannedSheetOutput,
  SubmissionsService,
  SubmissionsServiceResult,
} from "@/services/submissionsService";
import {
  createMockAuthService,
  createMockSession,
} from "@/test/authTestHelpers";

const EXAM_ID = "11111111-1111-4111-8111-111111111111";

const P5_SUBMISSIONS_STUBS = {
  listExamSubmissionsFullPaginated: vi.fn(),
  listFlaggedSubmissionsPaginated: vi.fn(),
  createWarpedSheetSignedUrl: vi.fn(),
  updateSubmissionReview: vi.fn(),
  removeWarpedSheets: vi.fn(),
  deleteSubmissionAndWarpedSheet: vi.fn(),
  resolveDuplicateGroup: vi.fn(),
  dismissRejectedSubmission: vi.fn(),
};

const EXAM: ExamRow = {
  id: EXAM_ID,
  title: "Midterm Algebra",
  subject: "Math",
  layout: "zg60",
  item_count: 60,
  photos_cleared_at: null,
  created_at: "2026-12-20T08:00:00Z",
};

const KEYS: AnswerKeyRow[] = [
  {
    id: "ak-a",
    exam_id: EXAM_ID,
    set: "A",
    answers: Array.from({ length: 60 }, () => "A" as AnswerChoice),
    updated_at: "2026-12-20T08:00:00Z",
  },
];

const STUDENTS: StudentRow[] = [
  {
    id: "33333333-3333-4333-8333-333333333333",
    name: "Santos, Elena",
    section: "10-Rizal",
    qr_value: "QR-001",
    created_at: "2026-12-19T08:00:00Z",
    updated_at: "2026-12-19T08:00:00Z",
  },
];

function makeFile(name: string): File {
  return new File(
    [new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9])],
    name,
    { type: "image/jpeg" },
  );
}

function makeParsedResult(jobId: string, qr: string | null = "QR-001"): ScanJobResult {
  const warped = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;
  return {
    type: "scan:result",
    protocolVersion: OMR_PROTOCOL_VERSION,
    jobId,
    outcome: "parsed",
    answers: Array.from({ length: 60 }, () => "A"),
    perBubbleConfidence: {},
    lowConfidenceItems: [],
    detectedSet: "A",
    rawQrValue: qr,
    qrDecodeStage: qr ? 1 : null,
    sheetFlags: qr ? [] : ["QR_UNREADABLE"],
    exifCapturedAt: null,
    detectedRotationDeg: 0,
    warpedJpegBuffer: warped,
    warpedJpegMimeType: "image/jpeg",
    warpedJpegByteLength: warped.byteLength,
    warpedWidth: 1200,
    warpedHeight: 1553,
    durationMs: 10,
  };
}

describe("P4.3 ScanUploadTab (RED-10, RED-11, RED-12)", () => {
  it("RED-10: dropping 5 files uploads/inserts each completed sheet immediately without waiting for file #5", async () => {
    const resolvers = new Map<string, (res: ScanJobResult) => void>();
    const scanOrder: string[] = [];
    const persistCalls: PersistScannedSheetInput[] = [];

    const scannerClient: ScannerClient = {
      getEngineState: (): EngineState => ({
        status: "ready",
        cacheUsed: false,
        loadMs: 5,
      }),
      subscribeEngineState: () => () => {},
      ensureReady: vi.fn(async () => ({ ok: true as const })),
      scanFile: vi.fn(
        (input: ScanJobInput) =>
          new Promise<ScanJobResult>((resolve) => {
            scanOrder.push(input.file.name);
            resolvers.set(input.file.name, resolve);
          }),
      ),
      cancelJob: vi.fn(),
      dispose: vi.fn(),
    };

    const submissionsService: SubmissionsService = {
      ...P5_SUBMISSIONS_STUBS,
      listExamSubmissionsPaginated: vi.fn(async () => ({
        ok: true as const,
        data: [],
      })),
      listStudentsPaginated: vi.fn(async () => ({
        ok: true as const,
        data: STUDENTS,
      })),
      persistScannedSheet: vi.fn(async (input: PersistScannedSheetInput) => {
        persistCalls.push(input);
        const row: SubmissionRow = {
          id: input.submissionId,
          exam_id: EXAM_ID,
          student_id: STUDENTS[0]!.id,
          set: "A",
          answers: Array.from({ length: 60 }, () => "A"),
          per_bubble_confidence: {},
          score_raw: 60,
          score_pct: 100,
          status: input.outcome === "rejected" ? "rejected" : "ok",
          flags: [],
          warped_image_path:
            input.outcome === "rejected" ? null : `${EXAM_ID}/${input.submissionId}.jpg`,
          source_filename: input.sourceFilename ?? null,
          exif_captured_at: null,
          created_at: "2026-12-22T09:00:00Z",
          updated_at: "2026-12-22T09:00:00Z",
        };
        return {
          ok: true as const,
          data: {
            submission: row,
            updatedDuplicates: [],
            duplicateSyncFailures: [],
            abortedDuplicateReason: null,
          },
        };
      }),
      applyDuplicateFlags: vi.fn(async () => ({
        updated: [],
        failed: [],
        abortedReason: null,
      })),
    };

    const auth = createMockAuthService({ initialSession: createMockSession() });

    render(
      <AuthProvider authService={auth.service}>
        <ScanUploadTab
          exam={EXAM}
          answerKeys={KEYS}
          mode="desktop"
          submissionsService={submissionsService}
          scannerClient={scannerClient}
        />
      </AuthProvider>,
    );

    const fileInput = await screen.findByLabelText(/choose sheet photos/i);
    const files = [
      makeFile("s1.jpg"),
      makeFile("s2.jpg"),
      makeFile("s3.jpg"),
      makeFile("s4.jpg"),
      makeFile("s5.jpg"),
    ];
    fireEvent.change(fileInput, { target: { files } });

    // Wait for first file to enter scanFile
    await waitFor(() => {
      expect(resolvers.has("s1.jpg")).toBe(true);
    });

    // Complete ONLY file #1 while files #2..#5 have not finished
    resolvers.get("s1.jpg")!(makeParsedResult("job-1"));

    await waitFor(() => {
      expect(persistCalls).toHaveLength(1);
    });
    // File #5 has not even started yet, proving immediate per-sheet persistence
    expect(resolvers.has("s5.jpg")).toBe(false);
  });

  it("RED-11: activates window beforeunload while queue is active and clears immediately when queue reaches idle or unmounts", async () => {
    let resolveScan!: (res: ScanJobResult) => void;
    const scannerClient: ScannerClient = {
      getEngineState: (): EngineState => ({
        status: "ready",
        cacheUsed: false,
        loadMs: 5,
      }),
      subscribeEngineState: () => () => {},
      ensureReady: vi.fn(async () => ({ ok: true as const })),
      scanFile: vi.fn(
        () =>
          new Promise<ScanJobResult>((resolve) => {
            resolveScan = resolve;
          }),
      ),
      cancelJob: vi.fn(),
      dispose: vi.fn(),
    };

    const submissionsService: SubmissionsService = {
      ...P5_SUBMISSIONS_STUBS,
      listExamSubmissionsPaginated: vi.fn(async () => ({
        ok: true as const,
        data: [],
      })),
      listStudentsPaginated: vi.fn(async () => ({
        ok: true as const,
        data: STUDENTS,
      })),
      persistScannedSheet: vi.fn(async (input: PersistScannedSheetInput) => ({
        ok: true as const,
        data: {
          submission: {
            id: input.submissionId,
            exam_id: EXAM_ID,
            student_id: STUDENTS[0]!.id,
            set: "A" as const,
            answers: Array.from({ length: 60 }, () => "A"),
            per_bubble_confidence: {},
            score_raw: 60,
            score_pct: 100,
            status: "ok" as const,
            flags: [],
            warped_image_path: `${EXAM_ID}/${input.submissionId}.jpg`,
            source_filename: input.sourceFilename ?? null,
            exif_captured_at: null,
            created_at: "2026-12-22T09:00:00Z",
            updated_at: "2026-12-22T09:00:00Z",
          },
          updatedDuplicates: [],
          duplicateSyncFailures: [],
          abortedDuplicateReason: null,
        },
      })),
      applyDuplicateFlags: vi.fn(async () => ({
        updated: [],
        failed: [],
        abortedReason: null,
      })),
    };

    const auth = createMockAuthService({ initialSession: createMockSession() });

    render(
      <AuthProvider authService={auth.service}>
        <ScanUploadTab
          exam={EXAM}
          answerKeys={KEYS}
          mode="desktop"
          submissionsService={submissionsService}
          scannerClient={scannerClient}
        />
      </AuthProvider>,
    );

    const fileInput = await screen.findByLabelText(/choose sheet photos/i);

    // Idle before drop: beforeunload should NOT prevent default
    const idleEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(idleEvent);
    expect(idleEvent.defaultPrevented).toBe(false);

    // Drop 1 file -> active
    fireEvent.change(fileInput, { target: { files: [makeFile("s1.jpg")] } });

    await waitFor(() => {
      expect(scannerClient.scanFile).toHaveBeenCalledTimes(1);
    });

    const activeEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(activeEvent);
    expect(activeEvent.defaultPrevented).toBe(true);

    // Complete scan -> persists -> reaches idle
    resolveScan(makeParsedResult("job-1"));

    await waitFor(() => {
      expect(submissionsService.persistScannedSheet).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      const doneEvent = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(doneEvent);
      expect(doneEvent.defaultPrevented).toBe(false);
    });
  });

  it("StrictMode: owned ScannerClient recreates cleanly on simulated double-mount and remains live for scanning", async () => {
    const createdClients: Array<{ disposed: boolean; scanFile: ReturnType<typeof vi.fn> }> = [];
    const createSpy = vi
      .spyOn(scannerClientModule, "createScannerClient")
      .mockImplementation(() => {
        const entry = {
          disposed: false,
          scanFile: vi.fn(async (input: ScanJobInput) => {
            if (entry.disposed) {
              return {
                type: "scan:result" as const,
                protocolVersion: OMR_PROTOCOL_VERSION,
                jobId: input.jobId,
                outcome: "rejected" as const,
                rejectionFlag: "WORKER_ERROR" as const,
                message: "Scanner client has been disposed.",
                exifCapturedAt: null,
                durationMs: 0,
              };
            }
            return makeParsedResult(input.jobId);
          }),
        };
        createdClients.push(entry);
        const client: ScannerClient = {
          getEngineState: (): EngineState => ({
            status: "ready",
            cacheUsed: false,
            loadMs: 1,
          }),
          subscribeEngineState: () => () => {},
          ensureReady: vi.fn(async () => ({ ok: true as const })),
          scanFile: entry.scanFile,
          cancelJob: vi.fn(),
          dispose: vi.fn(() => {
            entry.disposed = true;
          }),
        };
        return client;
      });

    try {
      const submissionsService: SubmissionsService = {
        ...P5_SUBMISSIONS_STUBS,
        listExamSubmissionsPaginated: vi.fn(async () => ({
          ok: true as const,
          data: [],
        })),
        listStudentsPaginated: vi.fn(async () => ({
          ok: true as const,
          data: STUDENTS,
        })),
        persistScannedSheet: vi.fn(async (input: PersistScannedSheetInput) => ({
          ok: true as const,
          data: {
            submission: {
              id: input.submissionId,
              exam_id: EXAM_ID,
              student_id: STUDENTS[0]!.id,
              set: "A" as const,
              answers: Array.from({ length: 60 }, () => "A"),
              per_bubble_confidence: {},
              score_raw: 60,
              score_pct: 100,
              status: "ok" as const,
              flags: [],
              warped_image_path: `${EXAM_ID}/${input.submissionId}.jpg`,
            source_filename: input.sourceFilename ?? null,
              exif_captured_at: null,
              created_at: "2026-12-22T09:00:00Z",
              updated_at: "2026-12-22T09:00:00Z",
            },
            updatedDuplicates: [],
            duplicateSyncFailures: [],
            abortedDuplicateReason: null,
          },
        })),
        applyDuplicateFlags: vi.fn(async () => ({
          updated: [],
          failed: [],
          abortedReason: null,
        })),
      };

      const auth = createMockAuthService({
        initialSession: createMockSession(),
      });

      const { unmount } = render(
        <StrictMode>
          <AuthProvider authService={auth.service}>
            <ScanUploadTab
              exam={EXAM}
              answerKeys={KEYS}
              mode="desktop"
              submissionsService={submissionsService}
            />
          </AuthProvider>
        </StrictMode>,
      );

      const fileInput = await screen.findByLabelText(/choose sheet photos/i);
      expect(createdClients.length).toBeGreaterThanOrEqual(2);
      expect(createdClients[0]!.disposed).toBe(true);
      const activeClient = createdClients[createdClients.length - 1]!;
      expect(activeClient.disposed).toBe(false);

      fireEvent.change(fileInput, { target: { files: [makeFile("strict.jpg")] } });

      await waitFor(() => {
        expect(activeClient.scanFile).toHaveBeenCalledTimes(1);
        expect(submissionsService.persistScannedSheet).toHaveBeenCalledTimes(1);
      });

      // Ensure the persisted outcome was parsed (not WORKER_ERROR from disposed client)
      const persistedCall = (
        submissionsService.persistScannedSheet as ReturnType<typeof vi.fn>
      ).mock.calls[0]![0] as PersistScannedSheetInput;
      expect(persistedCall.outcome).toBe("parsed");

      unmount();
      expect(activeClient.disposed).toBe(true);
    } finally {
      createSpy.mockRestore();
    }
  });

  it("AC-25: Retry Duplicate Sync preserves pre-existing prior-row flags and status", async () => {
    const priorId = "44444444-4444-4444-8444-444444444444";
    const priorFlags = [
      "BLANK_ITEM:5",
      "LOW_CONFIDENCE:12",
      "DUPLICATE_STUDENT",
    ];
    const patchedPriorRow: SubmissionRow = {
      id: priorId,
      exam_id: EXAM_ID,
      student_id: STUDENTS[0]!.id,
      set: "A",
      answers: Array.from({ length: 60 }, () => "A"),
      per_bubble_confidence: {},
      score_raw: 59,
      score_pct: 98.33,
      status: "flagged",
      flags: priorFlags,
      warped_image_path: `${EXAM_ID}/${priorId}.jpg`,
      source_filename: null,
      exif_captured_at: null,
      created_at: "2026-12-22T08:00:00Z",
      updated_at: "2026-12-22T09:05:00Z",
    };

    const scannerClient: ScannerClient = {
      getEngineState: (): EngineState => ({
        status: "ready",
        cacheUsed: false,
        loadMs: 5,
      }),
      subscribeEngineState: () => () => {},
      ensureReady: vi.fn(async () => ({ ok: true as const })),
      scanFile: vi.fn(async (input: ScanJobInput) =>
        makeParsedResult(input.jobId),
      ),
      cancelJob: vi.fn(),
      dispose: vi.fn(),
    };

    const applyDuplicateFlagsMock = vi.fn(async () => ({
      updated: [patchedPriorRow],
      failed: [],
      abortedReason: null,
    }));

    const submissionsService: SubmissionsService = {
      ...P5_SUBMISSIONS_STUBS,
      listExamSubmissionsPaginated: vi.fn(async () => ({
        ok: true as const,
        data: [
          {
            id: priorId,
            exam_id: EXAM_ID,
            student_id: STUDENTS[0]!.id,
            status: "flagged" as const,
            flags: ["BLANK_ITEM:5", "LOW_CONFIDENCE:12"],
            exif_captured_at: null,
            created_at: "2026-12-22T08:00:00Z",
          },
        ],
      })),
      listStudentsPaginated: vi.fn(async () => ({
        ok: true as const,
        data: STUDENTS,
      })),
      persistScannedSheet: vi.fn(async (input: PersistScannedSheetInput) => ({
        ok: true as const,
        data: {
          submission: {
            id: input.submissionId,
            exam_id: EXAM_ID,
            student_id: STUDENTS[0]!.id,
            set: "A" as const,
            answers: Array.from({ length: 60 }, () => "A"),
            per_bubble_confidence: {},
            score_raw: 60,
            score_pct: 100,
            status: "flagged" as const,
            flags: ["DUPLICATE_STUDENT"],
            warped_image_path: `${EXAM_ID}/${input.submissionId}.jpg`,
            source_filename: input.sourceFilename ?? null,
            exif_captured_at: null,
            created_at: "2026-12-22T09:00:00Z",
            updated_at: "2026-12-22T09:00:00Z",
          },
          updatedDuplicates: [],
          duplicateSyncFailures: [
            {
              submissionId: priorId,
              flags: priorFlags,
              status: "flagged" as const,
              error: {
                code: "UNKNOWN_DB_ERROR" as const,
                sqlState: null,
                httpStatus: 500,
                userMessage: "Temporary error",
                retryable: true,
                constraint: null,
                rawError: new Error("temp"),
                stage: "duplicate_update" as const,
                orphanStoragePath: null,
              },
            },
          ],
          abortedDuplicateReason: null,
        },
      })),
      applyDuplicateFlags: applyDuplicateFlagsMock,
    };

    const onSubmissionPersisted = vi.fn();
    const auth = createMockAuthService({ initialSession: createMockSession() });

    render(
      <AuthProvider authService={auth.service}>
        <ScanUploadTab
          exam={EXAM}
          answerKeys={KEYS}
          mode="desktop"
          submissionsService={submissionsService}
          scannerClient={scannerClient}
          onSubmissionPersisted={onSubmissionPersisted}
        />
      </AuthProvider>,
    );

    const fileInput = await screen.findByLabelText(/choose sheet photos/i);
    fireEvent.change(fileInput, { target: { files: [makeFile("dup.jpg")] } });

    const retryBtn = await screen.findByRole("button", {
      name: /retry duplicate sync/i,
    });
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(applyDuplicateFlagsMock).toHaveBeenCalledTimes(1);
    });
    expect(applyDuplicateFlagsMock).toHaveBeenCalledWith(EXAM_ID, [
      {
        id: priorId,
        flags: ["BLANK_ITEM:5", "LOW_CONFIDENCE:12", "DUPLICATE_STUDENT"],
        status: "flagged",
      },
    ]);
    expect(onSubmissionPersisted).toHaveBeenCalledWith(patchedPriorRow, []);
  });

  it("renders a circular progress ring per queue item and updates 0% -> intermediate % -> 90% -> 100%", async () => {
    const progressCallbacks = new Map<string, (pct: number) => void>();
    const scanResolvers = new Map<string, (res: ScanJobResult) => void>();
    const persistResolvers = new Map<
      string,
      (res: SubmissionsServiceResult<PersistScannedSheetOutput>) => void
    >();

    const scannerClient: ScannerClient = {
      getEngineState: (): EngineState => ({
        status: "ready",
        cacheUsed: false,
        loadMs: 5,
      }),
      subscribeEngineState: () => () => {},
      ensureReady: vi.fn(async () => ({ ok: true as const })),
      scanFile: vi.fn(
        (input: ScanJobInput) =>
          new Promise<ScanJobResult>((resolve) => {
            if (input.onProgress) {
              progressCallbacks.set(input.file.name, input.onProgress);
            }
            scanResolvers.set(input.file.name, resolve);
          }),
      ),
      cancelJob: vi.fn(),
      dispose: vi.fn(),
    };

    const submissionsService: SubmissionsService = {
      ...P5_SUBMISSIONS_STUBS,
      listExamSubmissionsPaginated: vi.fn(async () => ({
        ok: true as const,
        data: [],
      })),
      listStudentsPaginated: vi.fn(async () => ({
        ok: true as const,
        data: STUDENTS,
      })),
      persistScannedSheet: vi.fn(
        (input: PersistScannedSheetInput) =>
          new Promise<SubmissionsServiceResult<PersistScannedSheetOutput>>(
            (resolve) => {
              persistResolvers.set(input.submissionId, resolve);
            },
          ),
      ),
      applyDuplicateFlags: vi.fn(async () => ({
        updated: [],
        failed: [],
        abortedReason: null,
      })),
    };

    const auth = createMockAuthService({ initialSession: createMockSession() });

    render(
      <AuthProvider authService={auth.service}>
        <ScanUploadTab
          exam={EXAM}
          answerKeys={KEYS}
          mode="desktop"
          submissionsService={submissionsService}
          scannerClient={scannerClient}
        />
      </AuthProvider>,
    );

    const fileInput = await screen.findByLabelText(/choose sheet photos/i);
    fireEvent.change(fileInput, {
      target: { files: [makeFile("ring-1.jpg"), makeFile("ring-2.jpg")] },
    });

    await waitFor(() => {
      expect(scanResolvers.has("ring-1.jpg")).toBe(true);
    });

    const ring1 = screen.getByRole("progressbar", {
      name: /ring-1\.jpg scan progress/i,
    });
    const ring2 = screen.getByRole("progressbar", {
      name: /ring-2\.jpg scan progress/i,
    });

    // Queued second sheet starts at 0%, active first sheet starts at 10%
    expect(ring2).toHaveAttribute("aria-valuemin", "0");
    expect(ring2).toHaveAttribute("aria-valuemax", "100");
    expect(ring2).toHaveAttribute("aria-valuenow", "0");
    expect(ring2).toHaveTextContent("0%");

    expect(ring1).toHaveAttribute("aria-valuenow", "10");
    expect(ring1).toHaveTextContent("10%");

    // Intermediate worker progress updates
    act(() => {
      progressCallbacks.get("ring-1.jpg")?.(40);
    });
    expect(ring1).toHaveAttribute("aria-valuenow", "40");
    expect(ring1).toHaveTextContent("40%");

    act(() => {
      progressCallbacks.get("ring-1.jpg")?.(65);
    });
    expect(ring1).toHaveAttribute("aria-valuenow", "65");
    expect(ring1).toHaveTextContent("65%");

    // Finish scan -> enters persisting at 90%
    act(() => {
      scanResolvers.get("ring-1.jpg")!(makeParsedResult("scan-1"));
    });

    await waitFor(() => {
      expect(ring1).toHaveAttribute("aria-valuenow", "90");
      expect(ring1).toHaveTextContent("90%");
    });

    // Finish persist -> 100%
    const [firstSubId] = Array.from(persistResolvers.keys());
    expect(firstSubId).toBeDefined();
    act(() => {
      persistResolvers.get(firstSubId!)!({
        ok: true,
        data: {
          submission: {
            id: firstSubId!,
            exam_id: EXAM_ID,
            student_id: STUDENTS[0]!.id,
            set: "A",
            answers: Array.from({ length: 60 }, () => "A"),
            per_bubble_confidence: {},
            score_raw: 60,
            score_pct: 100,
            status: "ok",
            flags: [],
            warped_image_path: `${EXAM_ID}/${firstSubId!}.jpg`,
            source_filename: "sheet1.jpg",
            exif_captured_at: null,
            created_at: "2026-12-22T09:00:00Z",
            updated_at: "2026-12-22T09:00:00Z",
          },
          updatedDuplicates: [],
          duplicateSyncFailures: [],
          abortedDuplicateReason: null,
        },
      });
    });

    await waitFor(() => {
      expect(ring1).toHaveAttribute("aria-valuenow", "100");
      expect(ring1).toHaveTextContent("100%");
    });
  });

  it("passes sourceFilename to persistScannedSheet for both parsed and rejected sheets", async () => {
    const authHarness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const persistCalls: PersistScannedSheetInput[] = [];
    const submissionsService: SubmissionsService = {
      ...P5_SUBMISSIONS_STUBS,
      listExamSubmissionsPaginated: vi.fn(async () => ({
        ok: true as const,
        data: [],
      })),
      listStudentsPaginated: vi.fn(async () => ({
        ok: true as const,
        data: STUDENTS,
      })),
      persistScannedSheet: vi.fn(async (input: PersistScannedSheetInput) => {
        persistCalls.push(input);
        const row: SubmissionRow = {
          id: input.submissionId,
          exam_id: EXAM_ID,
          student_id: input.outcome === "rejected" ? null : STUDENTS[0]!.id,
          set: input.outcome === "rejected" ? null : "A",
          answers: Array.from({ length: 60 }, () => "A"),
          per_bubble_confidence: {},
          score_raw: input.outcome === "rejected" ? 0 : 60,
          score_pct: input.outcome === "rejected" ? 0 : 100,
          status: input.outcome === "rejected" ? "rejected" : "ok",
          flags: input.outcome === "rejected" ? [input.rejectionFlag] : [],
          warped_image_path:
            input.outcome === "rejected"
              ? null
              : `${EXAM_ID}/${input.submissionId}.jpg`,
          source_filename: input.sourceFilename ?? null,
          exif_captured_at: null,
          created_at: "2026-12-22T09:00:00Z",
          updated_at: "2026-12-22T09:00:00Z",
        };
        return {
          ok: true as const,
          data: {
            submission: row,
            updatedDuplicates: [],
            duplicateSyncFailures: [],
            abortedDuplicateReason: null,
          },
        };
      }),
      applyDuplicateFlags: vi.fn(async () => ({
        updated: [],
        failed: [],
        abortedReason: null,
      })),
    };

    const scannerClient: ScannerClient = {
      getEngineState: (): EngineState => ({
        status: "ready",
        cacheUsed: false,
        loadMs: 5,
      }),
      subscribeEngineState: () => () => {},
      ensureReady: vi.fn(async () => ({ ok: true as const })),
      scanFile: vi.fn(async ({ jobId, file }: ScanJobInput) => {
        if (file.name === "broken_scan.jpg") {
          return {
            type: "scan:result" as const,
            protocolVersion: 1 as const,
            jobId,
            outcome: "rejected" as const,
            rejectionFlag: "MARKS_NOT_FOUND" as const,
            message: "Corner marks not found.",
            exifCapturedAt: null,
            durationMs: 5,
          };
        }
        return makeParsedResult(jobId);
      }),
      cancelJob: vi.fn(),
      dispose: vi.fn(),
    };

    render(
      <AuthProvider authService={authHarness.service}>
        <ScanUploadTab
          exam={EXAM}
          answerKeys={KEYS}
          mode="desktop"
          submissionsService={submissionsService}
          scannerClient={scannerClient}
        />
      </AuthProvider>,
    );

    const fileInput = await screen.findByLabelText(/choose sheet photos/i);
    fireEvent.change(fileInput, {
      target: {
        files: [makeFile("grade10_sheet_01.jpg"), makeFile("broken_scan.jpg")],
      },
    });

    await waitFor(() => {
      expect(persistCalls).toHaveLength(2);
    });

    expect(persistCalls[0]).toMatchObject({
      outcome: "parsed",
      sourceFilename: "grade10_sheet_01.jpg",
    });
    expect(persistCalls[1]).toMatchObject({
      outcome: "rejected",
      sourceFilename: "broken_scan.jpg",
    });
  });
});
