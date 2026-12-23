import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MarkedSheetDrawer } from "@/components/MarkedSheetDrawer";
import { PausedDbBanner } from "@/components/PausedDbBanner";
import {
  buildExamResultsCsv,
  downloadBlobWithScopedUrl,
  sanitizeExportFilename,
} from "@/domain/csvExport";
import {
  EMPTY_STUDENTS,
  PHASE_HINTS,
  computeExamDetailStats,
  formatScorePct,
  formatUtcTimestampLabel,
} from "@/domain/examViewHelpers";
import { computeAbsentStudents } from "@/domain/markedSheetOverlay";
import {
  formatPdfClearedTooltip,
  sortEligibleSubmissionsForExport,
} from "@/domain/pdfExportHelpers";
import { DEFAULT_ZG60_LAYOUT } from "@/domain/zg60Layout";
import { useAuth } from "@/hooks/useAuth";
import type { DeviceMode } from "@/lib/deviceMode";
import { navigateTo } from "@/lib/router";
import type {
  AnswerKeyRow,
  ExamRow,
  StudentRow,
  SubmissionRow,
} from "@/services/database.types";
import {
  createPdfExportClient,
  downloadSubmissionJpegsForPdf,
  type DownloadWarpedJpegFn,
  type PdfExportClient,
} from "@/services/pdfExportClient";
import type { SubmissionsService } from "@/services/submissionsService";
import type { TypedSupabaseClient } from "@/services/supabaseClient";

export interface ExamResultsTabProps {
  readonly exam: ExamRow;
  readonly answerKeys: readonly AnswerKeyRow[];
  readonly submissions: readonly SubmissionRow[];
  readonly mode: DeviceMode;
  readonly submissionsService: SubmissionsService;
  readonly client?: TypedSupabaseClient;
  readonly pdfExportClientFactory?: () => PdfExportClient;
  readonly downloadWarpedJpeg?: DownloadWarpedJpegFn;
  readonly modalContainer?: HTMLElement | null;
  readonly onDrawerOpenChange?: (open: boolean) => void;
}

type RosterLoadStatus = "loading" | "ready" | "paused_db" | "error";

export function ExamResultsTab({
  exam,
  answerKeys,
  submissions,
  mode,
  submissionsService,
  client,
  pdfExportClientFactory,
  downloadWarpedJpeg,
  modalContainer,
  onDrawerOpenChange,
}: ExamResultsTabProps) {
  const isDesktop = mode === "desktop";
  const { reportAuthError } = useAuth();

  const [students, setStudents] =
    useState<readonly StudentRow[]>(EMPTY_STUDENTS);
  const [rosterStatus, setRosterStatus] = useState<RosterLoadStatus>("loading");
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [isRetryingRoster, setIsRetryingRoster] = useState(false);

  const [includeAbsent, setIncludeAbsent] = useState(false);
  const [selectedSubmissionId, setSelectedSubmissionId] = useState<
    string | null
  >(null);

  // PDF Export state
  const [isBuildingPdf, setIsBuildingPdf] = useState(false);
  const [pdfProgressText, setPdfProgressText] = useState<string | null>(null);
  const [pdfWarningMessage, setPdfWarningMessage] = useState<string | null>(
    null,
  );
  const [pdfErrorMessage, setPdfErrorMessage] = useState<string | null>(null);
  const [pdfPausedDb, setPdfPausedDb] = useState(false);

  const triggerRef = useRef<HTMLElement | null>(null);
  const rosterAttemptRef = useRef(0);
  const isMountedRef = useRef(true);
  const pdfClientRef = useRef<PdfExportClient | null>(null);
  const pdfInFlightRef = useRef(false);
  const pdfAttemptIdRef = useRef(0);

  // BUG-016: Create & dispose owned worker client inside the SAME useEffect (StrictMode safe)
  useEffect(() => {
    const ownedClient = pdfExportClientFactory
      ? pdfExportClientFactory()
      : createPdfExportClient();
    pdfClientRef.current = ownedClient;
    return () => {
      pdfAttemptIdRef.current += 1;
      pdfInFlightRef.current = false;
      ownedClient.dispose();
      if (pdfClientRef.current === ownedClient) {
        pdfClientRef.current = null;
      }
    };
  }, [pdfExportClientFactory]);

  const loadRoster = useCallback(
    async (options?: { readonly isRetry?: boolean }) => {
      const attemptId = ++rosterAttemptRef.current;
      if (options?.isRetry) {
        setIsRetryingRoster(true);
      } else {
        setRosterStatus("loading");
        setRosterError(null);
      }

      const res = await submissionsService.listStudentsPaginated();

      if (!isMountedRef.current || attemptId !== rosterAttemptRef.current) {
        return;
      }

      setIsRetryingRoster(false);

      if (!res.ok) {
        if (res.error.code === "AUTH_REQUIRED") {
          reportAuthError(res.error.rawError);
          return;
        }
        if (res.error.code === "PAUSED_OR_UNREACHABLE") {
          setRosterStatus("paused_db");
          setRosterError(res.error.userMessage);
          return;
        }
        // BUG-011: Surface inline error + Retry instead of silent EMPTY_STUDENTS
        setRosterStatus("error");
        setRosterError(res.error.userMessage);
        return;
      }

      setStudents(res.data);
      setRosterStatus("ready");
      setRosterError(null);
    },
    [reportAuthError, submissionsService],
  );

  useEffect(() => {
    isMountedRef.current = true;
    void loadRoster();
    return () => {
      isMountedRef.current = false;
      onDrawerOpenChange?.(false);
    };
  }, [loadRoster, onDrawerOpenChange]);

  const stats = useMemo(
    () => computeExamDetailStats(submissions),
    [submissions],
  );

  const studentById = useMemo(() => {
    const map = new Map<string, StudentRow>();
    for (const s of students) {
      map.set(s.id, s);
    }
    return map;
  }, [students]);

  const eligibleSubmissions = useMemo(
    () => sortEligibleSubmissionsForExport(submissions, studentById),
    [submissions, studentById],
  );

  const absentStudents = useMemo(
    () =>
      includeAbsent
        ? computeAbsentStudents(students, submissions)
        : EMPTY_STUDENTS,
    [includeAbsent, students, submissions],
  );

  const selectedSubmission = useMemo(
    () =>
      selectedSubmissionId
        ? (submissions.find((s) => s.id === selectedSubmissionId) ?? null)
        : null,
    [selectedSubmissionId, submissions],
  );

  const selectedStudent = useMemo(
    () =>
      selectedSubmission?.student_id
        ? (studentById.get(selectedSubmission.student_id) ?? null)
        : null,
    [selectedSubmission, studentById],
  );

  const handleOpenDrawer = useCallback(
    (sub: SubmissionRow, triggerEl: HTMLElement) => {
      triggerRef.current = triggerEl;
      setSelectedSubmissionId(sub.id);
      onDrawerOpenChange?.(true);
    },
    [onDrawerOpenChange],
  );

  const handleCloseDrawer = useCallback(() => {
    // BUG-008: Batch drawer close + inert release so post-commit effect restores focus after inert clears
    setSelectedSubmissionId(null);
    onDrawerOpenChange?.(false);
  }, [onDrawerOpenChange]);

  const handleJumpToReview = useCallback(() => {
    setSelectedSubmissionId(null);
    onDrawerOpenChange?.(false);
    navigateTo(`/exams/${exam.id}?tab=review`);
  }, [exam.id, onDrawerOpenChange]);

  const handleExportCsv = useCallback(() => {
    if (rosterStatus !== "ready") {
      return;
    }
    const result = buildExamResultsCsv({
      exam,
      students,
      submissions,
      includeAbsent,
    });
    const blob = new Blob([result.csvText], {
      type: "text/csv;charset=utf-8",
    });
    downloadBlobWithScopedUrl(blob, result.filename);
  }, [exam, includeAbsent, rosterStatus, students, submissions]);

  const handleCancelPdf = useCallback(() => {
    pdfAttemptIdRef.current += 1;
    pdfClientRef.current?.cancelActive();
    pdfInFlightRef.current = false;
    setIsBuildingPdf(false);
    setPdfProgressText(null);
  }, []);

  const handleExportPdf = useCallback(async () => {
    // Synchronous guards: capability, roster readiness, cleared photos, empty submissions, in-flight mutex
    if (
      !isDesktop ||
      rosterStatus !== "ready" ||
      exam.photos_cleared_at !== null ||
      eligibleSubmissions.length === 0 ||
      pdfInFlightRef.current
    ) {
      return;
    }

    const pdfClient = pdfClientRef.current;
    if (!pdfClient) {
      return;
    }

    pdfInFlightRef.current = true;
    const attemptId = ++pdfAttemptIdRef.current;
    setIsBuildingPdf(true);
    setPdfErrorMessage(null);
    setPdfWarningMessage(null);
    setPdfProgressText(
      `Building PDF: 0 / ${eligibleSubmissions.length} pages…`,
    );

    try {
      const dlRes = await downloadSubmissionJpegsForPdf({
        client,
        downloadWarpedJpeg,
        entries: eligibleSubmissions,
        isCancelled: () =>
          !isMountedRef.current || attemptId !== pdfAttemptIdRef.current,
      });

      if (!isMountedRef.current || attemptId !== pdfAttemptIdRef.current) {
        return;
      }

      if (!dlRes.ok) {
        if (dlRes.error.code === "CANCELLED") {
          return;
        }
        if (dlRes.error.code === "AUTH_REQUIRED") {
          setPdfPausedDb(false);
          reportAuthError(dlRes.error.rawError);
          return;
        }
        if (dlRes.error.code === "PAUSED_OR_UNREACHABLE") {
          setPdfPausedDb(true);
          setPdfErrorMessage(dlRes.error.userMessage);
          return;
        }
        setPdfPausedDb(false);
        setPdfErrorMessage(dlRes.error.userMessage);
        return;
      }

      setPdfPausedDb(false);

      const buildRes = await pdfClient.buildPdf(
        {
          examTitle: exam.title,
          itemCount: exam.item_count,
          layout: DEFAULT_ZG60_LAYOUT,
          answerKeys: answerKeys.map((k) => ({
            set: k.set,
            answers: k.answers,
          })),
          pages: dlRes.data.pages,
        },
        {
          onProgress: (prog) => {
            if (isMountedRef.current && attemptId === pdfAttemptIdRef.current) {
              setPdfProgressText(prog.message);
            }
          },
        },
      );

      if (!isMountedRef.current || attemptId !== pdfAttemptIdRef.current) {
        return;
      }

      if (!buildRes.ok) {
        if (
          buildRes.error.code === "CANCELLED" ||
          buildRes.error.code === "DISPOSED"
        ) {
          return;
        }
        setPdfErrorMessage(buildRes.error.userMessage);
        return;
      }

      if (
        buildRes.data.pageCount > 0 &&
        buildRes.data.missingPhotoCount >= buildRes.data.pageCount
      ) {
        setPdfErrorMessage(
          "All sheet photos for this exam are unavailable or corrupt. Use CSV export instead.",
        );
        return;
      }

      const pdfBlob = new Blob([buildRes.data.pdfBuffer], {
        type: "application/pdf",
      });
      const filename = sanitizeExportFilename(
        exam.title,
        "pdf",
        exam.created_at,
      );
      downloadBlobWithScopedUrl(pdfBlob, filename);

      if (buildRes.data.missingPhotoCount > 0) {
        const missing = buildRes.data.missingPhotoCount;
        setPdfWarningMessage(
          `${missing} ${missing === 1 ? "sheet had an unavailable photo and was" : "sheets had unavailable photos and were"} exported with placeholder pages.`,
        );
      }
    } finally {
      if (attemptId === pdfAttemptIdRef.current) {
        pdfInFlightRef.current = false;
        if (isMountedRef.current) {
          setIsBuildingPdf(false);
          setPdfProgressText(null);
        }
      }
    }
  }, [
    answerKeys,
    client,
    downloadWarpedJpeg,
    eligibleSubmissions,
    exam.created_at,
    exam.item_count,
    exam.photos_cleared_at,
    exam.title,
    isDesktop,
    reportAuthError,
    rosterStatus,
  ]);

  const rosterNotReadyReason: string | null =
    rosterStatus === "loading"
      ? "Loading student roster…"
      : rosterStatus !== "ready"
        ? "Student roster could not be loaded. Retry loading the roster before exporting."
        : null;

  const isCsvDisabled = rosterNotReadyReason !== null;

  const pdfDisabledReason: string | null = !isDesktop
    ? PHASE_HINTS.SCAN_DESKTOP_ONLY
    : exam.photos_cleared_at !== null
      ? formatPdfClearedTooltip(exam.photos_cleared_at)
      : rosterNotReadyReason !== null
        ? rosterNotReadyReason
        : eligibleSubmissions.length === 0
          ? "No scanned sheets available to export."
          : null;

  const isPdfDisabled = pdfDisabledReason !== null || isBuildingPdf;
  const totalVisibleRows = submissions.length + absentStudents.length;

  return (
    <div className="exams-stack">
      {/* Live Summary KPIs (synthetic absent + persisted rejected excluded from numeric averages) */}
      <section className="kpi-strip" aria-label="Results summary KPIs">
        <article className="glass-card kpi-card">
          <span className="kpi-card__label">Total Submissions</span>
          <span className="kpi-card__value">{stats.totalSubmissions}</span>
          <span className="kpi-card__sub">{stats.gradedCount} graded</span>
        </article>

        <article className="glass-card kpi-card">
          <span className="kpi-card__label">Average Score</span>
          <span className="kpi-card__value">
            {formatScorePct(stats.averageScorePct)}
          </span>
          <span className="kpi-card__sub">
            {stats.averageScoreRaw !== null
              ? `${stats.averageScoreRaw} / ${exam.item_count} raw`
              : "No graded sheets yet"}
          </span>
        </article>

        <article className="glass-card kpi-card">
          <span className="kpi-card__label">Flagged</span>
          <span className="kpi-card__value">{stats.flaggedCount}</span>
          <span className="kpi-card__sub">Pending review</span>
        </article>

        <article className="glass-card kpi-card">
          <span className="kpi-card__label">Rejected</span>
          <span className="kpi-card__value">{stats.rejectedCount}</span>
          <span className="kpi-card__sub">Excluded from averages</span>
        </article>
      </section>

      {/* AC-1 Pre-Export Review Warning Banner (Non-Blocking) */}
      {stats.flaggedCount > 0 && (
        <div className="alert-banner alert-amber" role="status">
          <span>
            {stats.flaggedCount === 1
              ? "1 sheet still needs review — unresolved sheets will be marked in the export"
              : `${stats.flaggedCount} sheets still need review — unresolved sheets will be marked in the export`}
          </span>
          {isDesktop ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => navigateTo(`/exams/${exam.id}?tab=review`)}
            >
              Go to Review Queue
            </button>
          ) : (
            <span className="phase-hint-text">
              {PHASE_HINTS.REVIEW_DESKTOP_ONLY}
            </span>
          )}
        </div>
      )}

      {/* PDF Progress Banner */}
      {isBuildingPdf && pdfProgressText && (
        <div
          className="alert-banner alert-olive pdf-export-progress"
          role="status"
          aria-live="polite"
        >
          <span>{pdfProgressText}</span>
          <button
            type="button"
            className="btn btn-white btn-sm"
            onClick={handleCancelPdf}
          >
            Cancel
          </button>
        </div>
      )}

      {/* PDF Missing-Photo Partial Warning */}
      {pdfWarningMessage && (
        <div className="alert-banner alert-amber" role="status">
          <span>{pdfWarningMessage}</span>
          <button
            type="button"
            className="btn btn-white btn-sm"
            onClick={() => setPdfWarningMessage(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* PDF Paused DB / Error Banner */}
      {pdfPausedDb && (
        <PausedDbBanner
          isRetrying={isBuildingPdf}
          onRetry={() => void handleExportPdf()}
        />
      )}

      {!pdfPausedDb && pdfErrorMessage && (
        <div className="alert-banner alert-danger" role="alert">
          <span>{pdfErrorMessage}</span>
          <button
            type="button"
            className="btn btn-white btn-sm"
            onClick={() => setPdfErrorMessage(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Roster Fetch Error States (BUG-011) */}
      {rosterStatus === "paused_db" && (
        <PausedDbBanner
          isRetrying={isRetryingRoster}
          onRetry={() => void loadRoster({ isRetry: true })}
        />
      )}

      {rosterStatus === "error" && rosterError && (
        <div className="alert-banner alert-danger" role="alert">
          <span>{rosterError}</span>
          <button
            type="button"
            className="btn btn-white btn-sm"
            disabled={isRetryingRoster}
            onClick={() => void loadRoster({ isRetry: true })}
          >
            {isRetryingRoster ? "Retrying…" : "Retry"}
          </button>
        </div>
      )}

      {/* Results Table Card */}
      <section className="glass-card exams-card" aria-label="Exam Results">
        <div className="exams-card__header">
          <div>
            <h3 className="exams-card__title">Student Results</h3>
            <p className="exams-card__sub">
              Click any scanned submission row to inspect the live marked sheet
              overlay.
            </p>
          </div>

          <div className="results-toolbar">
            <label className="results-toggle-label">
              <input
                type="checkbox"
                checked={includeAbsent}
                disabled={rosterStatus !== "ready"}
                onChange={(e) => setIncludeAbsent(e.target.checked)}
              />
              <span>Include absent students</span>
            </label>

            <button
              type="button"
              className="btn btn-white btn-sm"
              disabled={isCsvDisabled}
              aria-disabled={isCsvDisabled}
              onClick={handleExportCsv}
              title={
                rosterNotReadyReason ?? "Download RFC 4180 UTF-8 CSV results"
              }
            >
              Export Results CSV
            </button>
            <button
              type="button"
              className="btn btn-white btn-sm"
              disabled={isPdfDisabled}
              aria-disabled={isPdfDisabled}
              title={
                pdfDisabledReason ??
                "Compile and download marked answer sheets as PDF"
              }
              onClick={() => void handleExportPdf()}
            >
              {isBuildingPdf ? "Building PDF…" : "Export Marked PDFs"}
            </button>
          </div>
        </div>

        {pdfDisabledReason && (
          <p className="phase-hint-text">{pdfDisabledReason}</p>
        )}

        {totalVisibleRows === 0 ? (
          <div className="exams-empty">
            <span>No submissions recorded for this exam yet.</span>
          </div>
        ) : (
          <div className="exams-table-wrap">
            <table className="exams-table">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Section</th>
                  <th>Set</th>
                  <th>Score</th>
                  <th>Status</th>
                  <th>Captured / Recorded</th>
                </tr>
              </thead>
              <tbody>
                {submissions.map((sub) => {
                  const stu = sub.student_id
                    ? (studentById.get(sub.student_id) ?? null)
                    : null;
                  const statusClass =
                    sub.status === "ok" || sub.status === "resolved"
                      ? "pill-olive"
                      : sub.status === "flagged"
                        ? "pill-amber"
                        : "pill-danger";
                  return (
                    <tr key={sub.id}>
                      <td>
                        <button
                          type="button"
                          className="exams-table__title-btn"
                          onClick={(e) =>
                            handleOpenDrawer(sub, e.currentTarget)
                          }
                        >
                          {stu ? stu.name : "Unmatched Student"}
                        </button>
                      </td>
                      <td>{stu ? stu.section : "—"}</td>
                      <td>{sub.set ?? "—"}</td>
                      <td>
                        {sub.status === "rejected"
                          ? "—"
                          : `${sub.score_raw} / ${exam.item_count} (${formatScorePct(sub.score_pct)})`}
                      </td>
                      <td>
                        <span className={`pill ${statusClass}`}>
                          {sub.status}
                        </span>
                      </td>
                      <td>
                        {formatUtcTimestampLabel(
                          sub.exif_captured_at ?? sub.created_at,
                        )}
                      </td>
                    </tr>
                  );
                })}

                {absentStudents.map((stu) => (
                  <tr
                    key={`absent-${stu.id}`}
                    className="results-row--absent"
                  >
                    <td>{stu.name}</td>
                    <td>{stu.section}</td>
                    <td>—</td>
                    <td>—</td>
                    <td>
                      <span className="pill pill-slate">absent</span>
                    </td>
                    <td>—</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <MarkedSheetDrawer
        open={selectedSubmission !== null}
        mode={mode}
        exam={exam}
        answerKeys={answerKeys}
        submission={selectedSubmission}
        student={selectedStudent}
        submissionsService={submissionsService}
        modalContainer={modalContainer}
        triggerRef={triggerRef}
        onClose={handleCloseDrawer}
        onJumpToReview={isDesktop ? handleJumpToReview : undefined}
      />
    </div>
  );
}
