import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ExamResultsTab } from "@/components/ExamResultsTab";
import { ExamReviewTab } from "@/components/ExamReviewTab";
import { ArrowLeftIcon, ScanFrameIcon } from "@/components/Icons";
import { PausedDbBanner } from "@/components/PausedDbBanner";
import { ScanUploadTab } from "@/components/ScanUploadTab";
import {
  EMPTY_ANSWER_KEYS,
  EMPTY_SUBMISSIONS,
  PHASE_HINTS,
  computeExamDetailStats,
  computeSetBreakdown,
  formatScorePct,
  formatUtcDateLabel,
} from "@/domain/examViewHelpers";
import { formatPdfClearedTooltip } from "@/domain/pdfExportHelpers";
import { useAuth } from "@/hooks/useAuth";
import type { DeviceMode } from "@/lib/deviceMode";
import { navigateTo } from "@/lib/router";
import type {
  AnswerKeyRow,
  ExamRow,
  SubmissionRow,
} from "@/services/database.types";
import type { ExamsService } from "@/services/examsService";
import type { ScannerClient } from "@/services/scannerClient";
import type { StudentsService } from "@/services/studentsService";
import type { SubmissionsService } from "@/services/submissionsService";
import "@/components/ExamsScreens.css";

export interface ExamDetailScreenProps {
  readonly examId: string;
  readonly activeTab?: string | null;
  readonly mode: DeviceMode;
  readonly examsService: ExamsService;
  readonly studentsService: StudentsService;
  readonly submissionsService: SubmissionsService;
  readonly scannerClient?: ScannerClient;
  readonly modalContainer?: HTMLElement | null;
  readonly onDrawerOpenChange?: (open: boolean) => void;
}

type DetailLoadStatus = "loading" | "ready" | "not_found" | "paused_db" | "error";

export function ExamDetailScreen({
  examId,
  activeTab = null,
  mode,
  examsService,
  studentsService,
  submissionsService,
  scannerClient,
  modalContainer,
  onDrawerOpenChange,
}: ExamDetailScreenProps) {
  const isDesktop = mode === "desktop";
  const isScanTab = activeTab === "scan";
  const isResultsTab = activeTab === "results";
  const isReviewTab = activeTab === "review";
  const isOverviewTab = !isScanTab && !isResultsTab && !isReviewTab;
  const { reportAuthError } = useAuth();

  const [exam, setExam] = useState<ExamRow | null>(null);
  const [answerKeys, setAnswerKeys] =
    useState<readonly AnswerKeyRow[]>(EMPTY_ANSWER_KEYS);
  const [submissions, setSubmissions] =
    useState<readonly SubmissionRow[]>(EMPTY_SUBMISSIONS);
  const [loadStatus, setLoadStatus] = useState<DetailLoadStatus>("loading");
  const [isRetrying, setIsRetrying] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadAttemptIdRef = useRef(0);
  const isMountedRef = useRef(true);

  const loadDetail = useCallback(
    async (options?: { readonly isRetry?: boolean }) => {
      const attemptId = ++loadAttemptIdRef.current;
      if (options?.isRetry) {
        setIsRetrying(true);
      } else {
        setLoadStatus("loading");
        setErrorMessage(null);
      }

      const res = await examsService.getExamDetail(examId);

      if (!isMountedRef.current || attemptId !== loadAttemptIdRef.current) {
        return;
      }

      if (!res.ok) {
        setIsRetrying(false);
        if (res.error.code === "AUTH_REQUIRED") {
          reportAuthError(res.error.rawError);
          return;
        }
        if (res.error.code === "PAUSED_OR_UNREACHABLE") {
          setLoadStatus("paused_db");
          setErrorMessage(res.error.userMessage);
          return;
        }
        if (res.error.code === "NOT_FOUND") {
          setLoadStatus("not_found");
          setErrorMessage(res.error.userMessage);
          return;
        }
        setLoadStatus("error");
        setErrorMessage(res.error.userMessage);
        return;
      }

      // LESSON-012: If exam detail hit PostgREST's 1,000-row cap, hydrate full paginated rows
      let hydratedSubmissions: readonly SubmissionRow[] = res.data.submissions;
      if (res.data.submissions.length >= 1000) {
        const paged =
          await submissionsService.listExamSubmissionsFullPaginated(examId);
        if (!isMountedRef.current || attemptId !== loadAttemptIdRef.current) {
          return;
        }
        if (!paged.ok) {
          setIsRetrying(false);
          if (paged.error.code === "AUTH_REQUIRED") {
            reportAuthError(paged.error.rawError);
            return;
          }
          if (paged.error.code === "PAUSED_OR_UNREACHABLE") {
            setLoadStatus("paused_db");
            setErrorMessage(paged.error.userMessage);
            return;
          }
          setLoadStatus("error");
          setErrorMessage(paged.error.userMessage);
          return;
        }
        hydratedSubmissions = paged.data;
      }

      setIsRetrying(false);
      setExam(res.data.exam);
      setAnswerKeys(res.data.answerKeys);
      setSubmissions(hydratedSubmissions);
      setLoadStatus("ready");
      setErrorMessage(null);
    },
    [examId, examsService, reportAuthError, submissionsService],
  );

  useEffect(() => {
    isMountedRef.current = true;
    void loadDetail();
    return () => {
      isMountedRef.current = false;
      // BUG-015: Clear lifted inert state on unmount / examId param change
      onDrawerOpenChange?.(false);
    };
  }, [loadDetail, onDrawerOpenChange]);

  const stats = useMemo(
    () => computeExamDetailStats(submissions),
    [submissions],
  );

  const setBreakdown = useMemo(
    () => computeSetBreakdown(answerKeys, submissions),
    [answerKeys, submissions],
  );

  const handleSubmissionPersisted = useCallback(
    (
      submission: SubmissionRow,
      updatedDuplicates: readonly SubmissionRow[],
    ) => {
      setSubmissions((prev) => {
        const updatedMap = new Map(updatedDuplicates.map((u) => [u.id, u]));
        const next = prev.map((row) => updatedMap.get(row.id) ?? row);
        const existingIdx = next.findIndex((row) => row.id === submission.id);
        if (existingIdx >= 0) {
          next[existingIdx] = submission;
          return next;
        }
        return [...next, submission];
      });
    },
    [],
  );

  if (loadStatus === "loading") {
    return (
      <section className="glass-card exams-card" role="status">
        Loading exam details…
      </section>
    );
  }

  if (loadStatus === "paused_db") {
    return (
      <section className="glass-card exams-card">
        <PausedDbBanner
          isRetrying={isRetrying}
          onRetry={() => void loadDetail({ isRetry: true })}
        />
      </section>
    );
  }

  if (loadStatus === "not_found" || exam === null) {
    return (
      <section className="glass-card exams-card">
        <h2 className="exams-card__title">Exam Not Found</h2>
        <p className="exams-card__sub">
          {errorMessage ?? "The requested exam could not be found."}
        </p>
        <div>
          <button
            type="button"
            className="btn btn-white btn-sm"
            onClick={() => navigateTo("/exams")}
          >
            <ArrowLeftIcon size={15} />
            Back to Exams
          </button>
        </div>
      </section>
    );
  }

  if (loadStatus === "error") {
    return (
      <section className="glass-card exams-card">
        <div className="alert-banner alert-danger" role="alert">
          <span>{errorMessage ?? "Unable to load exam details."}</span>
          <button
            type="button"
            className="btn btn-white btn-sm"
            disabled={isRetrying}
            onClick={() => void loadDetail({ isRetry: true })}
          >
            {isRetrying ? "Retrying…" : "Retry"}
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="exams-stack">
      <div>
        <button
          type="button"
          className="btn btn-white btn-sm"
          onClick={() => navigateTo("/exams")}
        >
          <ArrowLeftIcon size={15} />
          Back to Exams
        </button>
      </div>

      {/* Header & Metadata */}
      <section className="glass-card exams-card">
        <div className="exam-detail-header">
          <div>
            <h2 className="exams-card__title">{exam.title}</h2>
            <p className="exams-card__sub">
              {exam.subject} · Layout <strong>{exam.layout}</strong> ·{" "}
              <strong>{exam.item_count}</strong> active items · Created{" "}
              {formatUtcDateLabel(exam.created_at)} UTC
            </p>
          </div>

          <div className="exam-detail-actions">
            {isDesktop ? (
              <>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => navigateTo(`/exams/${exam.id}?tab=scan`)}
                >
                  <ScanFrameIcon size={15} />
                  Scan / Upload Sheets
                </button>
                <button
                  type="button"
                  className="btn btn-white btn-sm"
                  onClick={() => navigateTo(`/exams/${exam.id}/keys`)}
                >
                  Edit Exam / Answer Keys
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-white btn-sm"
                onClick={() => navigateTo(`/exams/${exam.id}/keys`)}
              >
                View Answer Keys (Read-Only)
              </button>
            )}
          </div>
        </div>

        {/* Exam Detail Tab Bar (Overview | Scan & Upload | Results | Review Queue) */}
        <div
          className="set-tabs exam-detail-tabs"
          role="tablist"
          aria-label="Exam sections"
        >
          <button
            type="button"
            role="tab"
            aria-selected={isOverviewTab}
            className={`set-tab-btn${isOverviewTab ? " set-tab-btn--active" : ""}`}
            onClick={() => navigateTo(`/exams/${exam.id}`)}
          >
            Overview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isScanTab}
            className={`set-tab-btn${isScanTab ? " set-tab-btn--active" : ""}`}
            onClick={() => navigateTo(`/exams/${exam.id}?tab=scan`)}
          >
            Scan &amp; Upload
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isResultsTab}
            className={`set-tab-btn${isResultsTab ? " set-tab-btn--active" : ""}`}
            onClick={() => navigateTo(`/exams/${exam.id}?tab=results`)}
          >
            Results
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isReviewTab}
            className={`set-tab-btn${isReviewTab ? " set-tab-btn--active" : ""}`}
            onClick={() => navigateTo(`/exams/${exam.id}?tab=review`)}
          >
            Review Queue{stats.flaggedCount > 0 ? ` (${stats.flaggedCount})` : ""}
          </button>
        </div>
      </section>

      {isScanTab ? (
        <ScanUploadTab
          exam={exam}
          answerKeys={answerKeys}
          mode={mode}
          submissionsService={submissionsService}
          scannerClient={scannerClient}
          onSubmissionPersisted={handleSubmissionPersisted}
        />
      ) : isResultsTab ? (
        <ExamResultsTab
          exam={exam}
          answerKeys={answerKeys}
          submissions={submissions}
          mode={mode}
          submissionsService={submissionsService}
          modalContainer={modalContainer}
          onDrawerOpenChange={onDrawerOpenChange}
        />
      ) : isReviewTab ? (
        <ExamReviewTab
          exam={exam}
          answerKeys={answerKeys}
          submissions={submissions}
          mode={mode}
          studentsService={studentsService}
          submissionsService={submissionsService}
          onSubmissionsChange={setSubmissions}
        />
      ) : (
        <>
          {/* Live Summary KPIs */}
          <section className="kpi-strip" aria-label="Exam summary statistics">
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

          {/* Per-Set A-D Breakdown */}
          <section
            className="glass-card exams-card"
            aria-label="Answer key sets breakdown"
          >
            <div>
              <h3 className="exams-card__title">Sets A–D Breakdown</h3>
              <p className="exams-card__sub">
                Configured answer keys and non-rejected submission counts per
                set.
              </p>
            </div>

            <div className="set-breakdown-grid">
              {setBreakdown.map((item) => (
                <div key={item.set} className="set-breakdown-card">
                  <div className="exams-card__header">
                    <strong>Set {item.set}</strong>
                    <span
                      className={`pill ${item.isConfigured ? "pill-olive" : "pill-slate"}`}
                    >
                      {item.isConfigured ? "Configured" : "Not configured"}
                    </span>
                  </div>
                  <span className="exams-card__sub">
                    {item.submissionCount}{" "}
                    {item.submissionCount === 1 ? "submission" : "submissions"}
                  </span>
                  {item.updatedAt && (
                    <span className="kpi-card__sub">
                      Updated {formatUtcDateLabel(item.updatedAt)} UTC
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Phase 5 Actions (Disabled with exact hints) */}
          <section
            className="glass-card exams-card"
            aria-label="Scanning and export actions"
          >
            <div>
              <h3 className="exams-card__title">
                Scanning, Review &amp; Exports
              </h3>
              <p className="exams-card__sub">
                Scan sheets now or review upcoming Phase 5 actions for this
                exam.
              </p>
            </div>

            <div className="phase-actions-grid">
              <div className="disabled-action-row">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!isDesktop}
                  aria-disabled={!isDesktop}
                  title={
                    isDesktop
                      ? "Open Scan & Upload tab"
                      : PHASE_HINTS.SCAN_DESKTOP_ONLY
                  }
                  onClick={() => {
                    if (isDesktop) {
                      navigateTo(`/exams/${exam.id}?tab=scan`);
                    }
                  }}
                >
                  Scan / Upload Sheets
                </button>
                {!isDesktop && (
                  <p className="phase-hint-text">
                    {PHASE_HINTS.SCAN_DESKTOP_ONLY}
                  </p>
                )}
              </div>

              <div className="disabled-action-row">
                <button
                  type="button"
                  className="btn btn-white btn-sm"
                  onClick={() => navigateTo(`/exams/${exam.id}?tab=results`)}
                >
                  Results &amp; Sheet Overlays
                </button>
              </div>

              <div className="disabled-action-row">
                <button
                  type="button"
                  className="btn btn-white btn-sm"
                  disabled={!isDesktop}
                  aria-disabled={!isDesktop}
                  title={
                    isDesktop
                      ? "Open Review Queue"
                      : PHASE_HINTS.REVIEW_DESKTOP_ONLY
                  }
                  onClick={() => {
                    if (isDesktop) {
                      navigateTo(`/exams/${exam.id}?tab=review`);
                    }
                  }}
                >
                  Review Queue
                </button>
                {!isDesktop && (
                  <p className="phase-hint-text">
                    {PHASE_HINTS.REVIEW_DESKTOP_ONLY}
                  </p>
                )}
              </div>

              <div className="disabled-action-row">
                <button
                  type="button"
                  className="btn btn-white btn-sm"
                  title="Open Results tab to export CSV"
                  onClick={() => navigateTo(`/exams/${exam.id}?tab=results`)}
                >
                  Export Results CSV
                </button>
              </div>

              <div className="disabled-action-row">
                <button
                  type="button"
                  className="btn btn-white btn-sm"
                  disabled={!isDesktop || exam.photos_cleared_at !== null}
                  aria-disabled={!isDesktop || exam.photos_cleared_at !== null}
                  title={
                    !isDesktop
                      ? PHASE_HINTS.SCAN_DESKTOP_ONLY
                      : exam.photos_cleared_at !== null
                        ? formatPdfClearedTooltip(exam.photos_cleared_at)
                        : "Open Results tab to compile Marked PDFs"
                  }
                  onClick={() => {
                    if (isDesktop && exam.photos_cleared_at === null) {
                      navigateTo(`/exams/${exam.id}?tab=results`);
                    }
                  }}
                >
                  Export Marked PDFs
                </button>
                {!isDesktop && (
                  <p className="phase-hint-text">
                    {PHASE_HINTS.SCAN_DESKTOP_ONLY}
                  </p>
                )}
              </div>

              <div className="disabled-action-row">
                <button
                  type="button"
                  className="btn btn-danger-soft btn-sm"
                  disabled={!isDesktop}
                  aria-disabled={!isDesktop}
                  title={
                    isDesktop
                      ? "Manage storage & clear exam photos in Settings"
                      : PHASE_HINTS.SCAN_DESKTOP_ONLY
                  }
                  onClick={() => {
                    if (isDesktop) {
                      navigateTo("/settings");
                    }
                  }}
                >
                  Clear Exam Photos
                </button>
                {!isDesktop && (
                  <p className="phase-hint-text">
                    {PHASE_HINTS.SCAN_DESKTOP_ONLY}
                  </p>
                )}
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
