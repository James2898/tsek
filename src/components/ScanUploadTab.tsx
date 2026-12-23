import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  AlertTriangleIcon,
  ScanFrameIcon,
  UploadIcon,
} from "@/components/Icons";
import { PausedDbBanner } from "@/components/PausedDbBanner";
import {
  EMPTY_STUDENTS,
  PHASE_HINTS,
  formatScorePct,
} from "@/domain/examViewHelpers";
import type { EngineState, ScanJobResult } from "@/domain/omrProtocol";
import {
  buildStudentQrMap,
  matchQrToStudent,
} from "@/domain/qrMatcher";
import { consumePendingScanFiles } from "@/domain/scanHandoff";
import {
  MAX_SCAN_BATCH_SIZE,
  QUEUE_STAGE_LABELS,
  SCAN_ACCEPTED_EXTENSIONS,
  hasActiveQueueItems,
  type ScanQueueItem,
} from "@/domain/scanQueueHelpers";
import type { DuplicateCandidate } from "@/domain/scoring";
import { useAuth } from "@/hooks/useAuth";
import type { DeviceMode } from "@/lib/deviceMode";
import type {
  AnswerKeyRow,
  ExamRow,
  StudentRow,
  SubmissionRow,
} from "@/services/database.types";
import {
  createScannerClient,
  type ScannerClient,
} from "@/services/scannerClient";
import {
  generateSubmissionId,
  type DuplicateSyncFailure,
  type SubmissionsService,
} from "@/services/submissionsService";

export interface ScanUploadTabProps {
  readonly exam: ExamRow;
  readonly answerKeys: readonly AnswerKeyRow[];
  readonly mode: DeviceMode;
  readonly submissionsService: SubmissionsService;
  readonly scannerClient?: ScannerClient;
  readonly onSubmissionPersisted?: (
    submission: SubmissionRow,
    updatedDuplicates: readonly SubmissionRow[],
  ) => void;
}

type SetupStatus =
  | "loading"
  | "ready"
  | "paused_db"
  | "config_error"
  | "error";

const RING_RADIUS = 16;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function getProgressRingTone(
  stage: ScanQueueItem["stage"],
): "olive" | "amber" | "danger" {
  if (stage === "flagged") return "amber";
  if (stage === "rejected" || stage === "persist_error") return "danger";
  return "olive";
}

export function ScanUploadTab({
  exam,
  answerKeys,
  mode,
  submissionsService,
  scannerClient: injectedScannerClient,
  onSubmissionPersisted,
}: ScanUploadTabProps) {
  const isDesktop = mode === "desktop";
  const { reportAuthError, isSessionPaused } = useAuth();

  const [setupStatus, setSetupStatus] = useState<SetupStatus>("loading");
  const [setupError, setSetupError] = useState<string | null>(null);
  const [isRetryingSetup, setIsRetryingSetup] = useState(false);

  const [students, setStudents] =
    useState<readonly StudentRow[]>(EMPTY_STUDENTS);

  const [queue, setQueue] = useState<readonly ScanQueueItem[]>([]);
  const [overflowNotice, setOverflowNotice] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [persistPausedBanner, setPersistPausedBanner] = useState(false);
  const [isRetryingPausedPersist, setIsRetryingPausedPersist] = useState(false);

  const scannerClientRef = useRef<ScannerClient | null>(
    injectedScannerClient ?? null,
  );
  const [engineState, setEngineState] = useState<EngineState>(() =>
    injectedScannerClient
      ? injectedScannerClient.getEngineState()
      : { status: "idle" },
  );

  const isMountedRef = useRef(true);
  const setupAttemptIdRef = useRef(0);
  const drainInFlightRef = useRef(false);
  const retryInFlightRef = useRef(false);
  const queueRef = useRef<readonly ScanQueueItem[]>(queue);
  const candidatesRef = useRef<DuplicateCandidate[]>([]);
  const studentMapRef = useRef<ReadonlyMap<string, StudentRow>>(new Map());
  const sessionPausedRef = useRef(isSessionPaused);
  const dbPausedRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const jobSeqRef = useRef(0);

  queueRef.current = queue;
  sessionPausedRef.current = isSessionPaused;

  const studentQrMap = useMemo(() => buildStudentQrMap(students), [students]);
  studentMapRef.current = studentQrMap;

  useEffect(() => {
    isMountedRef.current = true;
    const client = injectedScannerClient ?? createScannerClient();
    const isOwned = !injectedScannerClient;
    scannerClientRef.current = client;
    setEngineState(client.getEngineState());
    const unsubscribe = client.subscribeEngineState((next) => {
      if (isMountedRef.current) {
        setEngineState(next);
      }
    });
    return () => {
      isMountedRef.current = false;
      unsubscribe();
      if (isOwned) {
        client.dispose();
        if (scannerClientRef.current === client) {
          scannerClientRef.current = null;
        }
      }
    };
  }, [injectedScannerClient]);

  // AC-26 / RED-11: Activate beforeunload whenever any queue item is active/pending/persisting
  const isQueueActive = useMemo(() => hasActiveQueueItems(queue), [queue]);

  useEffect(() => {
    if (!isQueueActive) {
      return;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [isQueueActive]);

  const updateQueueItem = useCallback(
    (jobId: string, updater: (item: ScanQueueItem) => ScanQueueItem) => {
      queueRef.current = queueRef.current.map((it) =>
        it.jobId === jobId ? updater(it) : it,
      );
      setQueue((prev) =>
        prev.map((it) => (it.jobId === jobId ? updater(it) : it)),
      );
    },
    [],
  );

  const persistItemResult = useCallback(
    async (item: ScanQueueItem, scanResult: ScanJobResult) => {
      if (!isMountedRef.current) return;

      const studentMatch =
        scanResult.outcome === "parsed"
          ? matchQrToStudent(scanResult.rawQrValue, studentMapRef.current)
          : null;

      updateQueueItem(item.jobId, (cur) => ({
        ...cur,
        stage: "persisting",
        progressPct: 90,
        scanResult,
        studentMatch,
        rawQrValue:
          scanResult.outcome === "parsed" ? scanResult.rawQrValue : null,
        matchedStudentName:
          studentMatch?.kind === "matched" ? studentMatch.student.name : null,
        errorMessage: null,
        persistError: null,
      }));

      const persistRes =
        scanResult.outcome === "rejected"
          ? await submissionsService.persistScannedSheet({
              outcome: "rejected",
              submissionId: item.submissionId,
              examId: exam.id,
              rejectionFlag: scanResult.rejectionFlag,
              exifCapturedAt: scanResult.exifCapturedAt,
              sourceFilename: item.file.name,
            })
          : await submissionsService.persistScannedSheet({
              outcome: "parsed",
              submissionId: item.submissionId,
              exam,
              answerKeys,
              existingCandidates: candidatesRef.current,
              answers: scanResult.answers,
              perBubbleConfidence: scanResult.perBubbleConfidence,
              lowConfidenceItems: scanResult.lowConfidenceItems,
              detectedSet: scanResult.detectedSet,
              studentMatch: studentMatch!,
              exifCapturedAt: scanResult.exifCapturedAt,
              sourceFilename: item.file.name,
              warpedJpeg: new Blob([scanResult.warpedJpegBuffer], {
                type: "image/jpeg",
              }),
            });

      if (!isMountedRef.current) return;

      if (!persistRes.ok) {
        if (persistRes.error.code === "AUTH_REQUIRED") {
          sessionPausedRef.current = true;
          reportAuthError(persistRes.error.rawError);
        } else if (persistRes.error.code === "PAUSED_OR_UNREACHABLE") {
          dbPausedRef.current = true;
          setPersistPausedBanner(true);
        }
        updateQueueItem(item.jobId, (cur) => ({
          ...cur,
          stage: "persist_error",
          progressPct: 90,
          errorMessage: persistRes.error.userMessage,
          persistError: persistRes.error,
        }));
        return;
      }

      const {
        submission,
        updatedDuplicates,
        duplicateSyncFailures,
        abortedDuplicateReason,
      } = persistRes.data;

      if (abortedDuplicateReason === "AUTH_REQUIRED") {
        sessionPausedRef.current = true;
        if (duplicateSyncFailures[0]) {
          reportAuthError(duplicateSyncFailures[0].error.rawError);
        }
      } else if (abortedDuplicateReason === "PAUSED_OR_UNREACHABLE") {
        dbPausedRef.current = true;
        setPersistPausedBanner(true);
      } else {
        const hasOtherPausedError = queueRef.current.some(
          (it) =>
            it.jobId !== item.jobId &&
            it.stage === "persist_error" &&
            it.persistError?.code === "PAUSED_OR_UNREACHABLE",
        );
        if (!hasOtherPausedError) {
          dbPausedRef.current = false;
          setPersistPausedBanner(false);
        }
      }

      // Update local candidates immediately so subsequent sheets in the same batch see this student
      const updatedMap = new Map(updatedDuplicates.map((u) => [u.id, u]));
      candidatesRef.current = [
        ...candidatesRef.current.map((c) => updatedMap.get(c.id) ?? c),
        submission,
      ];

      onSubmissionPersisted?.(submission, updatedDuplicates);

      const terminalStage: ScanQueueItem["stage"] =
        submission.status === "rejected"
          ? "rejected"
          : submission.status === "flagged"
            ? "flagged"
            : "ok";

      updateQueueItem(item.jobId, (cur) => ({
        ...cur,
        stage: terminalStage,
        progressPct: 100,
        flags: submission.flags,
        detectedSet: submission.set,
        scoreRaw: submission.score_raw,
        scorePct: submission.score_pct,
        persistedRow: submission,
        duplicateSyncFailures,
        errorMessage:
          scanResult.outcome === "rejected" ? scanResult.message : null,
        persistError: null,
      }));
    },
    [
      answerKeys,
      exam,
      onSubmissionPersisted,
      reportAuthError,
      submissionsService,
      updateQueueItem,
    ],
  );

  const drainQueue = useCallback(async () => {
    if (
      drainInFlightRef.current ||
      sessionPausedRef.current ||
      dbPausedRef.current ||
      !scannerClientRef.current
    ) {
      return;
    }
    drainInFlightRef.current = true;
    try {
      while (
        isMountedRef.current &&
        !sessionPausedRef.current &&
        !dbPausedRef.current
      ) {
        const activeScanner = scannerClientRef.current;
        if (!activeScanner) {
          break;
        }
        const nextItem = queueRef.current.find((it) => it.stage === "queued");
        if (!nextItem) {
          break;
        }

        updateQueueItem(nextItem.jobId, (cur) => ({
          ...cur,
          stage: "scanning",
          progressPct: 10,
          errorMessage: null,
        }));

        const scanResult = await activeScanner.scanFile({
          jobId: nextItem.jobId,
          file: nextItem.file,
          examItemCount: exam.item_count,
          onProgress: (progressPct) => {
            if (!isMountedRef.current) return;
            const clamped = Math.max(0, Math.min(100, Math.round(progressPct)));
            updateQueueItem(nextItem.jobId, (cur) =>
              cur.stage === "scanning"
                ? { ...cur, progressPct: Math.max(cur.progressPct, clamped) }
                : cur,
            );
          },
        });

        if (!isMountedRef.current) {
          return;
        }

        // Persist immediately as each sheet finishes (RED-10 / AC-24)
        await persistItemResult(nextItem, scanResult);
      }
    } finally {
      drainInFlightRef.current = false;
    }
  }, [exam.item_count, persistItemResult, updateQueueItem]);

  // Resume draining if auth session recovers while items are queued
  useEffect(() => {
    if (!isSessionPaused && setupStatus === "ready") {
      void drainQueue();
    }
  }, [drainQueue, isSessionPaused, setupStatus]);

  const enqueueFiles = useCallback(
    (incomingFiles: readonly File[]) => {
      if (incomingFiles.length === 0) {
        return;
      }

      const accepted = incomingFiles.slice(0, MAX_SCAN_BATCH_SIZE);
      const overflowCount = incomingFiles.length - accepted.length;
      if (overflowCount > 0) {
        setOverflowNotice(
          `Batch cap is ${MAX_SCAN_BATCH_SIZE} sheets. Accepted ${accepted.length}; ${overflowCount} extra ${overflowCount === 1 ? "file was" : "files were"} skipped.`,
        );
      } else {
        setOverflowNotice(null);
      }

      const newItems: ScanQueueItem[] = accepted.map((file) => ({
        jobId: `scan-${++jobSeqRef.current}`,
        submissionId: generateSubmissionId(),
        file,
        fileName: file.name,
        stage: "queued",
        progressPct: 0,
        flags: [],
        detectedSet: null,
        scoreRaw: null,
        scorePct: null,
        matchedStudentName: null,
        rawQrValue: null,
        errorMessage: null,
        persistError: null,
        scanResult: null,
        studentMatch: null,
        persistedRow: null,
        duplicateSyncFailures: [],
      }));

      // SEED-007: append to existing queue without overwriting active/queued items
      queueRef.current = [...queueRef.current, ...newItems];
      setQueue((prev) => [...prev, ...newItems]);

      void drainQueue();
    },
    [drainQueue],
  );

  const loadScanContext = useCallback(
    async (options?: { readonly isRetry?: boolean }) => {
      if (!isDesktop) {
        return;
      }
      const attemptId = ++setupAttemptIdRef.current;
      if (options?.isRetry) {
        setIsRetryingSetup(true);
      } else {
        setSetupStatus("loading");
        setSetupError(null);
      }

      const [subsRes, studentsRes] = await Promise.all([
        submissionsService.listExamSubmissionsPaginated(exam.id),
        submissionsService.listStudentsPaginated(),
      ]);

      if (!isMountedRef.current || attemptId !== setupAttemptIdRef.current) {
        return;
      }

      setIsRetryingSetup(false);

      const firstFailure = !subsRes.ok
        ? subsRes.error
        : !studentsRes.ok
          ? studentsRes.error
          : null;

      if (firstFailure) {
        // BUG-011: Never silently fall back to EMPTY_* arrays on secondary query failure
        if (firstFailure.code === "AUTH_REQUIRED") {
          reportAuthError(firstFailure.rawError);
          return;
        }
        if (firstFailure.code === "CONFIG_ERROR") {
          setSetupStatus("config_error");
          setSetupError(PHASE_HINTS.SCAN_SUPABASE_UNCONFIGURED);
          return;
        }
        if (firstFailure.code === "PAUSED_OR_UNREACHABLE") {
          setSetupStatus("paused_db");
          setSetupError(firstFailure.userMessage);
          return;
        }
        setSetupStatus("error");
        setSetupError(firstFailure.userMessage);
        return;
      }

      if (subsRes.ok && studentsRes.ok) {
        setStudents(studentsRes.data);
        candidatesRef.current = [...subsRes.data];
        studentMapRef.current = buildStudentQrMap(studentsRes.data);
        setSetupStatus("ready");
        setSetupError(null);

        // Consume any files dropped from /exams Dashboard Quick-Start strip
        const handoffFiles = consumePendingScanFiles(exam.id);
        if (handoffFiles.length > 0) {
          enqueueFiles(handoffFiles);
        }
      }
    },
    [enqueueFiles, exam.id, isDesktop, reportAuthError, submissionsService],
  );

  useEffect(() => {
    if (isDesktop) {
      void loadScanContext();
    }
  }, [isDesktop, loadScanContext]);

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    const files = fileList ? Array.from(fileList) : [];
    // BUG-014: Always reset value so re-selecting the same filename triggers onChange
    event.target.value = "";
    if (files.length === 0) {
      setOverflowNotice(null);
      return;
    }
    enqueueFiles(files);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragOver(false);
    const files = event.dataTransfer?.files
      ? Array.from(event.dataTransfer.files)
      : [];
    if (files.length === 0) {
      return;
    }
    enqueueFiles(files);
  };

  const handleRetryItemPersist = async (jobId: string) => {
    if (retryInFlightRef.current) return;
    const target = queueRef.current.find((it) => it.jobId === jobId);
    if (!target || !target.scanResult) return;

    retryInFlightRef.current = true;
    try {
      await persistItemResult(target, target.scanResult);
    } finally {
      retryInFlightRef.current = false;
    }
  };

  const handleRetryPausedPersist = async () => {
    if (retryInFlightRef.current) return;
    retryInFlightRef.current = true;
    dbPausedRef.current = false;
    setIsRetryingPausedPersist(true);
    try {
      const failedItems = queueRef.current.filter(
        (it) => it.stage === "persist_error" && it.scanResult !== null,
      );
      for (const item of failedItems) {
        if (
          !isMountedRef.current ||
          sessionPausedRef.current ||
          dbPausedRef.current
        ) {
          break;
        }
        await persistItemResult(item, item.scanResult!);
      }
      if (isMountedRef.current) {
        const hasPausedFailures = queueRef.current.some(
          (it) =>
            it.stage === "persist_error" &&
            it.persistError?.code === "PAUSED_OR_UNREACHABLE",
        );
        if (!hasPausedFailures && !dbPausedRef.current) {
          setPersistPausedBanner(false);
          if (!sessionPausedRef.current) {
            void drainQueue();
          }
        }
      }
    } finally {
      if (isMountedRef.current) {
        setIsRetryingPausedPersist(false);
      }
      retryInFlightRef.current = false;
    }
  };

  const handleRetryDuplicateSync = async (
    jobId: string,
    failures: readonly DuplicateSyncFailure[],
  ) => {
    if (retryInFlightRef.current || failures.length === 0) return;
    retryInFlightRef.current = true;
    try {
      const updates = failures.map((f) => ({
        id: f.submissionId,
        flags: [...f.flags],
        status: f.status,
      }));
      const res = await submissionsService.applyDuplicateFlags(
        exam.id,
        updates,
      );
      if (!isMountedRef.current) return;
      if (res.updated.length > 0) {
        const updatedMap = new Map(res.updated.map((u) => [u.id, u]));
        candidatesRef.current = candidatesRef.current.map(
          (c) => updatedMap.get(c.id) ?? c,
        );
        onSubmissionPersisted?.(res.updated[0]!, res.updated.slice(1));
      }
      if (res.abortedReason === "AUTH_REQUIRED" && res.failed[0]) {
        sessionPausedRef.current = true;
        reportAuthError(res.failed[0].error.rawError);
      } else if (res.abortedReason === "PAUSED_OR_UNREACHABLE") {
        dbPausedRef.current = true;
        setPersistPausedBanner(true);
      }
      updateQueueItem(jobId, (cur) => ({
        ...cur,
        duplicateSyncFailures: res.failed,
      }));
    } finally {
      retryInFlightRef.current = false;
    }
  };

  const queueCounts = useMemo(() => {
    let ok = 0;
    let flagged = 0;
    let rejected = 0;
    let pending = 0;
    let failed = 0;
    for (const item of queue) {
      if (item.stage === "ok") ok += 1;
      else if (item.stage === "flagged") flagged += 1;
      else if (item.stage === "rejected") rejected += 1;
      else if (item.stage === "persist_error") failed += 1;
      else pending += 1;
    }
    return { ok, flagged, rejected, pending, failed, total: queue.length };
  }, [queue]);

  // AC-21: Strictly desktop capability gated
  if (!isDesktop) {
    return (
      <section className="glass-card exams-card" aria-label="Scan and Upload">
        <div className="alert-banner alert-amber" role="status">
          <AlertTriangleIcon size={16} />
          <span>{PHASE_HINTS.SCAN_DESKTOP_ONLY}</span>
        </div>
      </section>
    );
  }

  if (setupStatus === "loading") {
    return (
      <section className="glass-card exams-card" role="status">
        Loading roster and existing submissions for scanning…
      </section>
    );
  }

  if (setupStatus === "config_error") {
    return (
      <section className="glass-card exams-card" aria-label="Scan and Upload">
        <div className="alert-banner alert-amber" role="alert">
          <AlertTriangleIcon size={16} />
          <span>{setupError ?? PHASE_HINTS.SCAN_SUPABASE_UNCONFIGURED}</span>
        </div>
      </section>
    );
  }

  if (setupStatus === "paused_db") {
    return (
      <section className="glass-card exams-card" aria-label="Scan and Upload">
        <PausedDbBanner
          isRetrying={isRetryingSetup}
          onRetry={() => void loadScanContext({ isRetry: true })}
        />
      </section>
    );
  }

  if (setupStatus === "error") {
    return (
      <section className="glass-card exams-card" aria-label="Scan and Upload">
        <div className="alert-banner alert-danger" role="alert">
          <span>
            {setupError ?? "Unable to load roster or submissions for scanning."}
          </span>
          <button
            type="button"
            className="btn btn-white btn-sm"
            disabled={isRetryingSetup}
            onClick={() => void loadScanContext({ isRetry: true })}
          >
            {isRetryingSetup ? "Retrying…" : "Retry"}
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="exams-stack">
      {persistPausedBanner && (
        <PausedDbBanner
          isRetrying={isRetryingPausedPersist}
          onRetry={() => void handleRetryPausedPersist()}
        />
      )}

      {/* Engine Loading / Error Banner (AC-1) */}
      {engineState.status === "loading" && (
        <div className="alert-banner alert-olive" role="status">
          <span>
            {engineState.message}
            {engineState.progressPct !== null
              ? ` (${engineState.progressPct}%)`
              : ""}
          </span>
        </div>
      )}

      {engineState.status === "error" && (
        <div className="alert-banner alert-danger" role="alert">
          <span>OMR engine error: {engineState.message}</span>
          {engineState.retryable && (
            <button
              type="button"
              className="btn btn-white btn-sm"
              onClick={() => void scannerClientRef.current?.ensureReady()}
            >
              Retry Engine
            </button>
          )}
        </div>
      )}

      {/* Dropzone & File Picker (AC-22) */}
      <section className="glass-card exams-card" aria-label="Batch Sheet Dropzone">
        <div className="exams-card__header">
          <div>
            <h3 className="exams-card__title">Scan &amp; Upload Answer Sheets</h3>
            <p className="exams-card__sub">
              Drop up to {MAX_SCAN_BATCH_SIZE} photos (JPEG, PNG, WebP, or HEIC).
              Each sheet processes locally in your browser and saves immediately
              to Supabase.
            </p>
          </div>
          <span className="pill pill-sand">
            {students.length} roster{" "}
            {students.length === 1 ? "student" : "students"} ·{" "}
            {answerKeys.length}{" "}
            {answerKeys.length === 1 ? "answer key" : "answer keys"}
          </span>
        </div>

        <div
          className={`scan-dropzone${isDragOver ? " scan-dropzone--active" : ""}`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <div className="scan-dropzone__icon" aria-hidden="true">
            <ScanFrameIcon size={28} />
          </div>
          <p className="scan-dropzone__title">
            Drag and drop student answer-sheet photos here
          </p>
          <p className="scan-dropzone__sub">
            JPEG, PNG, WebP, HEIC · Up to {MAX_SCAN_BATCH_SIZE} photos per batch
          </p>
          <input
            ref={fileInputRef}
            id="scan-sheet-file-input"
            type="file"
            multiple
            accept={SCAN_ACCEPTED_EXTENSIONS}
            aria-label="Choose sheet photos"
            className="scan-dropzone__input"
            onChange={handleFileInputChange}
          />
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <UploadIcon size={15} />
            Choose Sheet Photos
          </button>
        </div>

        {overflowNotice && (
          <div className="alert-banner alert-amber" role="status">
            <AlertTriangleIcon size={16} />
            <span>{overflowNotice}</span>
          </div>
        )}
      </section>

      {/* Live Processing Queue (AC-23, AC-24) */}
      {queue.length > 0 && (
        <section className="glass-card exams-card" aria-label="Scan Batch Queue">
          <div className="exams-card__header">
            <div>
              <h3 className="exams-card__title">
                Batch Queue ({queueCounts.total})
              </h3>
              <p className="exams-card__sub">
                {queueCounts.ok} OK · {queueCounts.flagged} Flagged ·{" "}
                {queueCounts.rejected} Rejected
                {queueCounts.pending > 0 ? ` · ${queueCounts.pending} In Progress` : ""}
                {queueCounts.failed > 0 ? ` · ${queueCounts.failed} Save Failed` : ""}
              </p>
            </div>
            {isQueueActive && (
              <span className="pill pill-amber">
                Scanning in progress — keep tab open
              </span>
            )}
          </div>

          <div className="exams-table-wrap">
            <table className="exams-table" aria-label="Scanned sheets queue">
              <thead>
                <tr>
                  <th scope="col">File</th>
                  <th scope="col">Status</th>
                  <th scope="col">Student / QR</th>
                  <th scope="col">Set</th>
                  <th scope="col">Score</th>
                  <th scope="col">Flags &amp; Notes</th>
                </tr>
              </thead>
              <tbody>
                {queue.map((item) => {
                  const badge = QUEUE_STAGE_LABELS.get(item.stage) ?? {
                    label: item.stage,
                    pillClass: "pill-slate",
                  };
                  const ringTone = getProgressRingTone(item.stage);
                  const dashOffset =
                    RING_CIRCUMFERENCE * (1 - item.progressPct / 100);
                  return (
                    <tr key={item.jobId}>
                      <td>
                        <strong>{item.fileName}</strong>
                      </td>
                      <td>
                        <div className="scan-status-cell">
                          <div
                            className={`scan-progress-ring scan-progress-ring--${ringTone}`}
                            role="progressbar"
                            aria-label={`${item.fileName} scan progress`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={item.progressPct}
                          >
                            <svg
                              className="scan-progress-ring__svg"
                              viewBox="0 0 40 40"
                              aria-hidden="true"
                            >
                              <circle
                                className="scan-progress-ring__track"
                                cx="20"
                                cy="20"
                                r={RING_RADIUS}
                              />
                              <circle
                                className="scan-progress-ring__fill"
                                cx="20"
                                cy="20"
                                r={RING_RADIUS}
                                strokeDasharray={RING_CIRCUMFERENCE}
                                strokeDashoffset={dashOffset}
                              />
                            </svg>
                            <span className="scan-progress-ring__label">
                              {item.progressPct}%
                            </span>
                          </div>
                          <span className={`pill ${badge.pillClass}`}>
                            {badge.label}
                          </span>
                        </div>
                      </td>
                      <td>
                        {item.matchedStudentName ? (
                          <span>{item.matchedStudentName}</span>
                        ) : item.rawQrValue ? (
                          <span className="exams-card__sub">
                            Unmatched QR: <code>{item.rawQrValue}</code>
                          </span>
                        ) : (
                          <span className="exams-card__sub">—</span>
                        )}
                      </td>
                      <td>{item.detectedSet ?? "—"}</td>
                      <td>
                        {item.stage === "ok" || item.stage === "flagged" ? (
                          <span>
                            {item.scoreRaw ?? 0}/{exam.item_count} (
                            {formatScorePct(item.scorePct)})
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        <div className="scan-queue-flags">
                          {item.flags.map((flag) => (
                            <span key={flag} className="pill pill-amber">
                              {flag}
                            </span>
                          ))}
                          {item.errorMessage && (
                            <span className="scan-queue-error">
                              {item.errorMessage}
                            </span>
                          )}
                          {item.stage === "persist_error" && (
                            <button
                              type="button"
                              className="btn btn-white btn-sm"
                              onClick={() =>
                                void handleRetryItemPersist(item.jobId)
                              }
                            >
                              Retry Save
                            </button>
                          )}
                          {item.duplicateSyncFailures.length > 0 && (
                            <button
                              type="button"
                              className="btn btn-amber btn-sm"
                              onClick={() =>
                                void handleRetryDuplicateSync(
                                  item.jobId,
                                  item.duplicateSyncFailures,
                                )
                              }
                            >
                              Retry Duplicate Sync (
                              {item.duplicateSyncFailures.length})
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
