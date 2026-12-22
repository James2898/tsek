import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MarkedSheetDrawer } from "@/components/MarkedSheetDrawer";
import { PausedDbBanner } from "@/components/PausedDbBanner";
import {
  EMPTY_STUDENTS,
  PHASE_HINTS,
  computeExamDetailStats,
  formatScorePct,
  formatUtcTimestampLabel,
} from "@/domain/examViewHelpers";
import { computeAbsentStudents } from "@/domain/markedSheetOverlay";
import { useAuth } from "@/hooks/useAuth";
import type { DeviceMode } from "@/lib/deviceMode";
import { navigateTo } from "@/lib/router";
import type {
  AnswerKeyRow,
  ExamRow,
  StudentRow,
  SubmissionRow,
} from "@/services/database.types";
import type { SubmissionsService } from "@/services/submissionsService";

export interface ExamResultsTabProps {
  readonly exam: ExamRow;
  readonly answerKeys: readonly AnswerKeyRow[];
  readonly submissions: readonly SubmissionRow[];
  readonly mode: DeviceMode;
  readonly submissionsService: SubmissionsService;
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

  const triggerRef = useRef<HTMLElement | null>(null);
  const rosterAttemptRef = useRef(0);
  const isMountedRef = useRef(true);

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

  const absentStudents = useMemo(
    () => (includeAbsent ? computeAbsentStudents(students, submissions) : []),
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

      {/* Flagged Warning Banner */}
      {stats.flaggedCount > 0 && (
        <div className="alert-banner alert-amber" role="status">
          <span>
            <strong>{stats.flaggedCount}</strong>{" "}
            {stats.flaggedCount === 1 ? "submission has" : "submissions have"}{" "}
            flagged items pending review.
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
              disabled
              aria-disabled="true"
              title={PHASE_HINTS.CSV_EXPORT}
            >
              Export Results CSV
            </button>
            <button
              type="button"
              className="btn btn-white btn-sm"
              disabled
              aria-disabled="true"
              title={PHASE_HINTS.PDF_EXPORT}
            >
              Export Marked PDFs
            </button>
          </div>
        </div>

        <p className="phase-hint-text">
          CSV Export, Marked PDFs, and Photo Cleanup: {PHASE_HINTS.CSV_EXPORT}
        </p>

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
