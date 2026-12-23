import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PausedDbBanner } from "@/components/PausedDbBanner";
import {
  EMPTY_EXAMS,
  EMPTY_SUBMISSION_SUMMARIES,
  PHASE_HINTS,
} from "@/domain/examViewHelpers";
import { useAuth } from "@/hooks/useAuth";
import type { DeviceMode } from "@/lib/deviceMode";
import { navigateTo } from "@/lib/router";
import type { ExamRow } from "@/services/database.types";
import type {
  ExamsService,
  SubmissionSummaryRow,
} from "@/services/examsService";
import type { SubmissionsService } from "@/services/submissionsService";
import "@/components/ExamsScreens.css";

export interface ReviewOverviewScreenProps {
  readonly mode: DeviceMode;
  readonly examsService: ExamsService;
  readonly submissionsService: SubmissionsService;
  readonly onPendingReviewCountChange?: (count: number) => void;
}

type OverviewStatus = "loading" | "ready" | "paused_db" | "error";

export function ReviewOverviewScreen({
  mode,
  examsService,
  submissionsService,
  onPendingReviewCountChange,
}: ReviewOverviewScreenProps) {
  const isDesktop = mode === "desktop";
  const { reportAuthError } = useAuth();

  const [exams, setExams] = useState<readonly ExamRow[]>(EMPTY_EXAMS);
  const [flaggedSubs, setFlaggedSubs] = useState<
    readonly SubmissionSummaryRow[]
  >(EMPTY_SUBMISSION_SUMMARIES);
  const [status, setStatus] = useState<OverviewStatus>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isRetrying, setIsRetrying] = useState(false);

  const attemptRef = useRef(0);
  const isMountedRef = useRef(true);

  const loadOverview = useCallback(
    async (options?: { readonly isRetry?: boolean }) => {
      if (!isDesktop) return;
      const attemptId = ++attemptRef.current;
      if (options?.isRetry) {
        setIsRetrying(true);
      } else {
        setStatus("loading");
        setErrorMessage(null);
      }

      const [dashRes, flaggedRes] = await Promise.all([
        examsService.loadDashboard(),
        submissionsService.listFlaggedSubmissionsPaginated(),
      ]);

      if (!isMountedRef.current || attemptId !== attemptRef.current) {
        return;
      }

      setIsRetrying(false);

      if (!dashRes.ok) {
        if (dashRes.error.code === "AUTH_REQUIRED") {
          reportAuthError(dashRes.error.rawError);
          return;
        }
        if (dashRes.error.code === "PAUSED_OR_UNREACHABLE") {
          setStatus("paused_db");
          setErrorMessage(dashRes.error.userMessage);
          return;
        }
        setStatus("error");
        setErrorMessage(dashRes.error.userMessage);
        return;
      }

      if (!flaggedRes.ok) {
        if (flaggedRes.error.code === "AUTH_REQUIRED") {
          reportAuthError(flaggedRes.error.rawError);
          return;
        }
        if (flaggedRes.error.code === "PAUSED_OR_UNREACHABLE") {
          setStatus("paused_db");
          setErrorMessage(flaggedRes.error.userMessage);
          return;
        }
        setStatus("error");
        setErrorMessage(flaggedRes.error.userMessage);
        return;
      }

      setExams(dashRes.data.exams);
      setFlaggedSubs(flaggedRes.data);
      setStatus("ready");
      setErrorMessage(null);
    },
    [examsService, isDesktop, reportAuthError, submissionsService],
  );

  useEffect(() => {
    isMountedRef.current = true;
    if (isDesktop) {
      void loadOverview();
    }
    return () => {
      isMountedRef.current = false;
    };
  }, [isDesktop, loadOverview]);

  const examGroups = useMemo(() => {
    const examById = new Map<string, ExamRow>();
    for (const ex of exams) {
      examById.set(ex.id, ex);
    }

    const counts = new Map<
      string,
      { flaggedCount: number; rejectedCount: number }
    >();
    let totalFlagged = 0;

    for (const sub of flaggedSubs) {
      let bucket = counts.get(sub.exam_id);
      if (!bucket) {
        bucket = { flaggedCount: 0, rejectedCount: 0 };
        counts.set(sub.exam_id, bucket);
      }
      if (sub.status === "flagged") {
        bucket.flaggedCount += 1;
        totalFlagged += 1;
      } else if (sub.status === "rejected") {
        bucket.rejectedCount += 1;
      }
    }

    const rows = Array.from(counts.entries())
      .map(([examId, stat]) => ({
        examId,
        exam: examById.get(examId) ?? null,
        flaggedCount: stat.flaggedCount,
        rejectedCount: stat.rejectedCount,
      }))
      .sort(
        (a, b) =>
          b.flaggedCount +
          b.rejectedCount -
          (a.flaggedCount + a.rejectedCount),
      );

    return { rows, totalFlagged };
  }, [exams, flaggedSubs]);

  useEffect(() => {
    if (status === "ready") {
      onPendingReviewCountChange?.(examGroups.totalFlagged);
    }
  }, [examGroups.totalFlagged, onPendingReviewCountChange, status]);

  if (!isDesktop) {
    return (
      <section className="glass-card exams-card" aria-label="Review Queue">
        <div className="alert-banner alert-amber" role="status">
          <span>{PHASE_HINTS.REVIEW_DESKTOP_ONLY}</span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => navigateTo("/exams")}
          >
            Back to Exams
          </button>
        </div>
      </section>
    );
  }

  if (status === "loading") {
    return (
      <section className="glass-card exams-card" role="status">
        Loading cross-exam review queue…
      </section>
    );
  }

  if (status === "paused_db") {
    return (
      <section className="glass-card exams-card">
        <PausedDbBanner
          isRetrying={isRetrying}
          onRetry={() => void loadOverview({ isRetry: true })}
        />
      </section>
    );
  }

  if (status === "error") {
    return (
      <section className="glass-card exams-card">
        <div className="alert-banner alert-danger" role="alert">
          <span>{errorMessage ?? "Unable to load review queue."}</span>
          <button
            type="button"
            className="btn btn-white btn-sm"
            disabled={isRetrying}
            onClick={() => void loadOverview({ isRetry: true })}
          >
            {isRetrying ? "Retrying…" : "Retry"}
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="exams-stack">
      <section
        className="glass-card exams-card"
        aria-label="Cross-Exam Review Queue"
      >
        <div className="exams-card__header">
          <div>
            <h2 className="exams-card__title">Review Queue</h2>
            <p className="exams-card__sub">
              Exams with flagged or rejected sheets needing desktop review.
            </p>
          </div>
          <span className="pill pill-amber">
            {examGroups.totalFlagged} flagged
          </span>
        </div>

        {examGroups.rows.length === 0 ? (
          <div className="exams-empty">
            <strong>No flagged or rejected sheets across any exam.</strong>
            <span>All scanned sheets are clean or resolved.</span>
          </div>
        ) : (
          <div className="exams-table-wrap">
            <table className="exams-table">
              <thead>
                <tr>
                  <th>Exam</th>
                  <th>Subject</th>
                  <th>Flagged</th>
                  <th>Rejected</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {examGroups.rows.map((row) => (
                  <tr key={row.examId}>
                    <td>
                      <strong>{row.exam?.title ?? row.examId}</strong>
                    </td>
                    <td>{row.exam?.subject ?? "—"}</td>
                    <td>
                      <span className="pill pill-amber">
                        {row.flaggedCount}
                      </span>
                    </td>
                    <td>
                      <span className="pill pill-danger">
                        {row.rejectedCount}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() =>
                          navigateTo(`/exams/${row.examId}?tab=review`)
                        }
                      >
                        Review Exam
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
