import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { PlusIcon, ScanFrameIcon, SearchIcon } from "@/components/Icons";
import { PausedDbBanner } from "@/components/PausedDbBanner";
import {
  EMPTY_ANSWER_KEYS,
  EMPTY_EXAMS,
  EMPTY_STUDENTS,
  EMPTY_SUBMISSION_SUMMARIES,
  PHASE_HINTS,
  buildExamRowSummaries,
  computeDashboardKpis,
  computeQueueStorageStats,
  computeSectionProgress,
  filterExamRowSummaries,
  formatScorePct,
  type ExamDashboardFilter,
} from "@/domain/examViewHelpers";
import { setPendingScanFiles } from "@/domain/scanHandoff";
import { useAuth } from "@/hooks/useAuth";
import type { DeviceMode } from "@/lib/deviceMode";
import { navigateTo } from "@/lib/router";
import type {
  AnswerKeyRow,
  ExamRow,
  StudentRow,
} from "@/services/database.types";
import type {
  ExamsService,
  SubmissionSummaryRow,
} from "@/services/examsService";
import type { StudentsService } from "@/services/studentsService";
import "@/components/ExamsScreens.css";

export interface ExamsDashboardScreenProps {
  readonly mode: DeviceMode;
  readonly examsService: ExamsService;
  readonly studentsService: StudentsService;
  readonly onPendingReviewCountChange?: (count: number) => void;
}

type DashboardLoadStatus = "loading" | "ready" | "paused_db" | "error";

const DASHBOARD_FILTERS: readonly (readonly [ExamDashboardFilter, string])[] = [
  ["all", "All"],
  ["needs_review", "Needs Review"],
  ["no_keys", "No Keys"],
];

export function ExamsDashboardScreen({
  mode,
  examsService,
  studentsService,
  onPendingReviewCountChange,
}: ExamsDashboardScreenProps) {
  const isDesktop = mode === "desktop";
  const { reportAuthError } = useAuth();

  const [exams, setExams] = useState<readonly ExamRow[]>(EMPTY_EXAMS);
  const [answerKeys, setAnswerKeys] =
    useState<readonly AnswerKeyRow[]>(EMPTY_ANSWER_KEYS);
  const [submissions, setSubmissions] = useState<
    readonly SubmissionSummaryRow[]
  >(EMPTY_SUBMISSION_SUMMARIES);
  const [students, setStudents] =
    useState<readonly StudentRow[]>(EMPTY_STUDENTS);

  const [loadStatus, setLoadStatus] = useState<DashboardLoadStatus>("loading");
  const [isRetrying, setIsRetrying] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [studentsError, setStudentsError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<ExamDashboardFilter>("all");
  const [selectedScanExamId, setSelectedScanExamId] = useState<string>("");
  const [isQuickDropOver, setIsQuickDropOver] = useState(false);

  const effectiveScanExamId = useMemo(() => {
    if (
      selectedScanExamId &&
      exams.some((exam) => exam.id === selectedScanExamId)
    ) {
      return selectedScanExamId;
    }
    return exams[0]?.id ?? "";
  }, [exams, selectedScanExamId]);

  const handleQuickStartDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsQuickDropOver(false);
    if (!effectiveScanExamId) return;
    const files = event.dataTransfer?.files
      ? Array.from(event.dataTransfer.files)
      : [];
    if (files.length === 0) return;
    setPendingScanFiles(effectiveScanExamId, files);
    navigateTo(`/exams/${effectiveScanExamId}?tab=scan`);
  };

  const loadAttemptIdRef = useRef(0);
  const isMountedRef = useRef(true);

  const loadDashboardData = useCallback(
    async (options?: { readonly isRetry?: boolean }) => {
      const attemptId = ++loadAttemptIdRef.current;
      if (options?.isRetry) {
        setIsRetrying(true);
      } else {
        setLoadStatus("loading");
        setErrorMessage(null);
        setStudentsError(null);
      }

      const [dashRes, studentsRes] = await Promise.all([
        examsService.loadDashboard(),
        studentsService.listStudents(),
      ]);

      if (!isMountedRef.current || attemptId !== loadAttemptIdRef.current) {
        return;
      }

      setIsRetrying(false);

      if (!dashRes.ok) {
        if (dashRes.error.code === "AUTH_REQUIRED") {
          reportAuthError(dashRes.error.rawError);
          return;
        }
        if (dashRes.error.code === "PAUSED_OR_UNREACHABLE") {
          setLoadStatus("paused_db");
          setErrorMessage(dashRes.error.userMessage);
          return;
        }
        setLoadStatus("error");
        setErrorMessage(dashRes.error.userMessage);
        return;
      }

      if (!studentsRes.ok) {
        if (studentsRes.error.code === "AUTH_REQUIRED") {
          reportAuthError(studentsRes.error.rawError);
          return;
        }
        if (studentsRes.error.code === "PAUSED_OR_UNREACHABLE") {
          setLoadStatus("paused_db");
          setErrorMessage(studentsRes.error.userMessage);
          return;
        }
      }

      setExams(dashRes.data.exams);
      setAnswerKeys(dashRes.data.answerKeys);
      setSubmissions(dashRes.data.submissions);
      if (studentsRes.ok) {
        setStudents(studentsRes.data);
        setStudentsError(null);
      } else {
        setStudents(EMPTY_STUDENTS);
        setStudentsError(studentsRes.error.userMessage);
      }
      setLoadStatus("ready");
      setErrorMessage(null);
    },
    [examsService, reportAuthError, studentsService],
  );

  useEffect(() => {
    isMountedRef.current = true;
    void loadDashboardData();
    return () => {
      isMountedRef.current = false;
    };
  }, [loadDashboardData]);

  const kpis = useMemo(
    () => computeDashboardKpis(exams, submissions),
    [exams, submissions],
  );

  useEffect(() => {
    onPendingReviewCountChange?.(kpis.needsReviewCount);
  }, [kpis.needsReviewCount, onPendingReviewCountChange]);

  const allExamRows = useMemo(
    () => buildExamRowSummaries(exams, answerKeys, submissions),
    [exams, answerKeys, submissions],
  );

  const filteredExamRows = useMemo(
    () => filterExamRowSummaries(allExamRows, searchQuery, activeFilter),
    [allExamRows, searchQuery, activeFilter],
  );

  const sectionProgress = useMemo(
    () => computeSectionProgress(students, exams, submissions),
    [students, exams, submissions],
  );

  const queueStats = useMemo(
    () => computeQueueStorageStats(exams, submissions),
    [exams, submissions],
  );

  if (loadStatus === "paused_db") {
    return (
      <section className="glass-card exams-card" aria-label="Exams Dashboard">
        <PausedDbBanner
          isRetrying={isRetrying}
          onRetry={() => void loadDashboardData({ isRetry: true })}
        />
      </section>
    );
  }

  return (
    <div className="exams-stack">
      {/* 4-KPI Strip */}
      <section className="kpi-strip" aria-label="Exams summary KPIs">
        <article className="glass-card kpi-card">
          <span className="kpi-card__label">Total Exams</span>
          <span className="kpi-card__value">
            {loadStatus === "loading" ? "…" : kpis.totalExams}
          </span>
          <span className="kpi-card__sub">60-item ZipGrade layout</span>
        </article>

        <article className="glass-card kpi-card">
          <span className="kpi-card__label">Graded Sheets</span>
          <span className="kpi-card__value">
            {loadStatus === "loading" ? "…" : kpis.gradedSheets}
          </span>
          <span className="kpi-card__sub">Non-rejected submissions</span>
        </article>

        <article className="glass-card kpi-card">
          <span className="kpi-card__label">Average Score</span>
          <span className="kpi-card__value">
            {loadStatus === "loading"
              ? "…"
              : formatScorePct(kpis.averageScorePct)}
          </span>
          <span className="kpi-card__sub">Across graded sheets</span>
        </article>

        <article className="glass-card kpi-card">
          <span className="kpi-card__label">Needs Review</span>
          <span className="kpi-card__value">
            {loadStatus === "loading" ? "…" : kpis.needsReviewCount}
          </span>
          <span className="kpi-card__sub">Flagged sheets pending review</span>
        </article>
      </section>

      {/* Quick-Start Scan Banner (Phase 4 enabled on desktop) */}
      {isDesktop && (
        <section
          className="glass-card workspace-quickstart"
          aria-label="Quick-Start Batch Scan"
        >
          <div className="workspace-quickstart__top">
            <div className="workspace-quickstart__lead">
              <div className="workspace-quickstart__icon" aria-hidden="true">
                <ScanFrameIcon size={21} />
              </div>
              <div>
                <h2 className="workspace-quickstart__title">
                  Quick-Start Batch Scan
                </h2>
                <p className="workspace-quickstart__sub">
                  {exams.length > 0
                    ? "Select an exam and drop up to 50 answer-sheet photos to scan locally in your browser."
                    : PHASE_HINTS.SCAN_NO_EXAMS}
                </p>
              </div>
            </div>

            <div className="workspace-quickstart__actions">
              {exams.length > 0 && (
                <select
                  aria-label="Select exam for Quick-Start scan"
                  className="input workspace-quickstart__select"
                  value={effectiveScanExamId}
                  onChange={(e) => setSelectedScanExamId(e.target.value)}
                >
                  {exams.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.title} ({ex.item_count} items)
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={exams.length === 0}
                aria-disabled={exams.length === 0}
                title={
                  exams.length === 0
                    ? PHASE_HINTS.SCAN_NO_EXAMS
                    : "Open Scan & Upload tab"
                }
                onClick={() => {
                  if (effectiveScanExamId) {
                    navigateTo(`/exams/${effectiveScanExamId}?tab=scan`);
                  }
                }}
              >
                Scan / Upload Sheets
              </button>
            </div>
          </div>

          <div
            className={`workspace-drop-strip${exams.length === 0 ? " workspace-drop-strip--disabled" : ""}${isQuickDropOver ? " workspace-drop-strip--active" : ""}`}
            aria-disabled={exams.length === 0}
            onDragOver={(e) => {
              if (exams.length === 0) return;
              e.preventDefault();
              if (!isQuickDropOver) setIsQuickDropOver(true);
            }}
            onDragLeave={() => setIsQuickDropOver(false)}
            onDrop={handleQuickStartDrop}
          >
            <span>
              Drop up to <strong>50 sheet photos</strong> here to scan locally
              in your desktop browser
            </span>
            <span className="workspace-drop-strip__formats">
              {exams.length > 0
                ? "JPEG · PNG · WebP · HEIC"
                : PHASE_HINTS.SCAN_NO_EXAMS}
            </span>
          </div>
        </section>
      )}

      {loadStatus === "error" && errorMessage && (
        <div className="alert-banner alert-danger" role="alert">
          <span>{errorMessage}</span>
          <button
            type="button"
            className="btn btn-white btn-sm"
            disabled={isRetrying}
            onClick={() => void loadDashboardData({ isRetry: true })}
          >
            {isRetrying ? "Retrying…" : "Retry"}
          </button>
        </div>
      )}

      {/* Main 2-column grid: Recent Exams table + Section Progress & Queue/Storage */}
      <div className="exams-main-grid">
        <section className="glass-card exams-card" aria-label="Recent Exams">
          <div className="exams-card__header">
            <div>
              <h2 className="exams-card__title">Recent Exams</h2>
              <p className="exams-card__sub">
                Search by title or subject, inspect results, or edit Sets A–D
                answer keys.
              </p>
            </div>
            {isDesktop && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => navigateTo("/exams/new")}
              >
                <PlusIcon size={14} />
                New Exam
              </button>
            )}
          </div>

          <div className="exams-toolbar">
            <div className="exams-search-wrap">
              <SearchIcon size={15} className="exams-search-icon" />
              <input
                type="search"
                className="input exams-search-input"
                placeholder="Search exams by title or subject…"
                aria-label="Search exams"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <div className="exams-filter-pills" role="group" aria-label="Filter exams">
              {DASHBOARD_FILTERS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`exams-filter-pill${activeFilter === value ? " exams-filter-pill--active" : ""}`}
                  aria-pressed={activeFilter === value}
                  onClick={() => setActiveFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {loadStatus === "loading" ? (
            <div className="exams-empty" role="status">
              Loading exams…
            </div>
          ) : allExamRows.length === 0 ? (
            <div className="exams-empty">
              <span>No exams yet. Create your first exam to configure answer keys.</span>
              {isDesktop && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => navigateTo("/exams/new")}
                >
                  + New Exam
                </button>
              )}
            </div>
          ) : filteredExamRows.length === 0 ? (
            <div className="exams-empty">
              <span>No exams match your current search or filter.</span>
              <button
                type="button"
                className="btn btn-white btn-sm"
                onClick={() => {
                  setSearchQuery("");
                  setActiveFilter("all");
                }}
              >
                Clear filters
              </button>
            </div>
          ) : (
            <div className="exams-table-wrap">
              <table className="exams-table" aria-label="Recent exams table">
                <thead>
                  <tr>
                    <th scope="col">Exam</th>
                    <th scope="col">Items</th>
                    <th scope="col">Sets</th>
                    <th scope="col">Sheets</th>
                    <th scope="col">Avg Score</th>
                    <th scope="col">Flagged</th>
                    <th scope="col">Created (UTC)</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredExamRows.map((row) => (
                    <tr key={row.exam.id}>
                      <td>
                        <button
                          type="button"
                          className="exams-table__title-btn"
                          onClick={() => navigateTo(`/exams/${row.exam.id}`)}
                        >
                          {row.exam.title}
                        </button>
                        <div className="exams-card__sub">{row.exam.subject}</div>
                      </td>
                      <td>{row.exam.item_count}</td>
                      <td>
                        <div className="exams-sets-row">
                          {row.configuredSets.length > 0 ? (
                            row.configuredSets.map((s) => (
                              <span key={s} className="pill pill-olive">
                                {s}
                              </span>
                            ))
                          ) : (
                            <span className="pill pill-slate">None</span>
                          )}
                        </div>
                      </td>
                      <td>{row.submissionCount}</td>
                      <td>{formatScorePct(row.averageScorePct)}</td>
                      <td>
                        {row.flaggedCount > 0 ? (
                          <span className="pill pill-amber">
                            {row.flaggedCount}
                          </span>
                        ) : (
                          <span>0</span>
                        )}
                      </td>
                      <td>{row.utcDateLabel}</td>
                      <td>
                        <div className="exams-table__actions">
                          <button
                            type="button"
                            className="btn btn-white btn-sm"
                            onClick={() => navigateTo(`/exams/${row.exam.id}`)}
                          >
                            View
                          </button>
                          {isDesktop && (
                            <button
                              type="button"
                              className="btn btn-amber btn-sm"
                              onClick={() =>
                                navigateTo(`/exams/${row.exam.id}/keys`)
                              }
                            >
                              Edit Keys
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="exams-side-stack">
          {/* Section Progress */}
          <section
            className="glass-card exams-card"
            aria-label="Section Progress"
          >
            <div>
              <h2 className="exams-card__title">Section Progress</h2>
              <p className="exams-card__sub">
                {sectionProgress.scopedExamTitle
                  ? `Latest graded exam: ${sectionProgress.scopedExamTitle}`
                  : "Graded roster coverage by section"}
              </p>
            </div>

            {studentsError !== null ? (
              <div className="alert-banner alert-danger" role="alert">
                <span>{studentsError}</span>
                <button
                  type="button"
                  className="btn btn-white btn-sm"
                  disabled={isRetrying}
                  onClick={() => void loadDashboardData({ isRetry: true })}
                >
                  {isRetrying ? "Retrying…" : "Retry"}
                </button>
              </div>
            ) : students.length === 0 ? (
              <div className="exams-empty">
                <span>No students in roster yet.</span>
              </div>
            ) : (
              <div className="section-progress-list">
                {sectionProgress.sections.map((sec) => (
                  <div key={sec.section} className="section-progress-item">
                    <div className="section-progress-item__head">
                      <strong>{sec.section}</strong>
                      <span>
                        {sec.gradedStudents} / {sec.totalStudents} graded
                      </span>
                    </div>
                    <div
                      className="section-progress-bar"
                      role="progressbar"
                      aria-label={`${sec.section} graded progress`}
                      aria-valuenow={sec.progressPct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div
                        className="section-progress-bar__fill"
                        style={{ width: `${sec.progressPct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Queue & Storage */}
          <section
            className="glass-card exams-card"
            aria-label="Queue and Storage"
          >
            <div>
              <h2 className="exams-card__title">Queue &amp; Storage</h2>
              <p className="exams-card__sub">
                Live counts from persisted submissions and warped sheet paths.
              </p>
            </div>

            <div className="queue-stat-list">
              <div className="queue-stat-row">
                <span>Flagged submissions</span>
                <span className="pill pill-amber">
                  {queueStats.flaggedCount}
                </span>
              </div>
              <div className="queue-stat-row">
                <span>Rejected submissions</span>
                <span className="pill pill-danger">
                  {queueStats.rejectedCount}
                </span>
              </div>
              <div className="queue-stat-row">
                <span>Uncleared stored photos</span>
                <span className="pill pill-slate">
                  {queueStats.unclearedPhotosCount}
                </span>
              </div>
            </div>

            <div className="disabled-action-row">
              <button
                type="button"
                className="btn btn-white btn-sm"
                disabled={!isDesktop}
                aria-disabled={!isDesktop}
                title={
                  isDesktop
                    ? "Open cross-exam Review Queue"
                    : PHASE_HINTS.REVIEW_DESKTOP_ONLY
                }
                onClick={() => {
                  if (isDesktop) {
                    navigateTo("/review");
                  }
                }}
              >
                Open Review Queue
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
                className="btn btn-danger-soft btn-sm"
                disabled
                aria-disabled="true"
                title={PHASE_HINTS.PHOTO_CLEANUP}
              >
                Clear Exam Photos
              </button>
              <p className="phase-hint-text">{PHASE_HINTS.PHOTO_CLEANUP}</p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
