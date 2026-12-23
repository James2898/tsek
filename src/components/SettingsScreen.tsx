import { useCallback, useEffect, useRef, useState } from "react";
import { PausedDbBanner } from "@/components/PausedDbBanner";
import {
  PHASE_HINTS,
  formatUtcDateLabel,
} from "@/domain/examViewHelpers";
import { useAuth } from "@/hooks/useAuth";
import type { DeviceMode } from "@/lib/deviceMode";
import {
  STORAGE_QUOTA_BYTES,
  formatStorageBytes,
  type ClearExamPhotosResult,
  type StorageTtlService,
  type StorageUsageExamSummary,
  type StorageUsageSnapshot,
} from "@/services/storageTtlService";
import "@/components/ExamsScreens.css";

export interface SettingsScreenProps {
  readonly mode: DeviceMode;
  readonly storageTtlService: StorageTtlService;
  readonly onExamPhotosCleared?: (
    examId: string,
    photosClearedAt: string,
  ) => void;
}

type SettingsLoadStatus = "loading" | "ready" | "paused_db" | "error";

interface PendingClearFailure {
  readonly examId: string;
  readonly examTitle: string;
  readonly userMessage: string;
  readonly isPausedDb: boolean;
  readonly deletedPathsCount: number;
  readonly remainingFailedCount: number;
}

function formatExamSizeLabel(row: StorageUsageExamSummary): string {
  if (row.sizeUnavailableCount > 0) {
    if (row.knownBytes <= 0) {
      return "Size unavailable";
    }
    return `${formatStorageBytes(row.knownBytes)}+ (Size unavailable)`;
  }
  return formatStorageBytes(row.knownBytes);
}

function recomputeSnapshotTotals(
  exams: readonly StorageUsageExamSummary[],
): StorageUsageSnapshot {
  let totalKnownBytes = 0;
  let totalPhotoCount = 0;
  let sizeUnavailableCount = 0;

  for (const row of exams) {
    totalKnownBytes += row.knownBytes;
    totalPhotoCount += row.photoCount;
    sizeUnavailableCount += row.sizeUnavailableCount;
  }

  const usedPct = Math.min(
    100,
    Math.max(0, (totalKnownBytes / STORAGE_QUOTA_BYTES) * 100),
  );

  return {
    quotaBytes: STORAGE_QUOTA_BYTES,
    totalKnownBytes,
    totalPhotoCount,
    sizeUnavailableCount,
    usedPct,
    exams,
  };
}

export function SettingsScreen({
  mode,
  storageTtlService,
  onExamPhotosCleared,
}: SettingsScreenProps) {
  const isDesktop = mode === "desktop";
  const { reportAuthError } = useAuth();

  const [loadStatus, setLoadStatus] = useState<SettingsLoadStatus>("loading");
  const [snapshot, setSnapshot] = useState<StorageUsageSnapshot | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isRetryingLoad, setIsRetryingLoad] = useState(false);

  const [pendingConfirmExamId, setPendingConfirmExamId] = useState<
    string | null
  >(null);
  const [clearingExamId, setClearingExamId] = useState<string | null>(null);
  const [clearSuccessMessage, setClearSuccessMessage] = useState<string | null>(
    null,
  );
  const [clearFailure, setClearFailure] = useState<PendingClearFailure | null>(
    null,
  );
  const [isRetryingClear, setIsRetryingClear] = useState(false);

  const isMountedRef = useRef(true);
  const loadAttemptRef = useRef(0);
  const clearInFlightRef = useRef(false);

  const loadUsage = useCallback(
    async (options?: { readonly isRetry?: boolean }) => {
      const attemptId = ++loadAttemptRef.current;
      if (options?.isRetry) {
        setIsRetryingLoad(true);
      } else {
        setLoadStatus("loading");
        setErrorMessage(null);
      }

      const res = await storageTtlService.loadStorageUsage();
      if (!isMountedRef.current || attemptId !== loadAttemptRef.current) {
        return;
      }

      setIsRetryingLoad(false);

      if (!res.ok) {
        if (res.error.code === "AUTH_REQUIRED") {
          reportAuthError(res.error.rawError);
          return;
        }
        if (res.error.code === "PAUSED_OR_UNREACHABLE") {
          setLoadStatus("paused_db");
          setErrorMessage(res.error.userMessage);
          return;
        }
        setLoadStatus("error");
        setErrorMessage(res.error.userMessage);
        return;
      }

      setSnapshot(res.data);
      setLoadStatus("ready");
      setErrorMessage(null);
    },
    [reportAuthError, storageTtlService],
  );

  useEffect(() => {
    isMountedRef.current = true;
    void loadUsage();
    return () => {
      isMountedRef.current = false;
      setPendingConfirmExamId(null);
    };
  }, [loadUsage]);

  const reconcileClearedExamLocally = useCallback(
    (examId: string, photosClearedAt: string) => {
      setSnapshot((prev) => {
        if (!prev) return prev;
        const nextExams = prev.exams.map((row) =>
          row.exam.id === examId
            ? {
                ...row,
                exam: { ...row.exam, photos_cleared_at: photosClearedAt },
                photoCount: 0,
                knownBytes: 0,
                sizeUnavailableCount: 0,
                status: "cleared" as const,
              }
            : row,
        );
        return recomputeSnapshotTotals(nextExams);
      });
    },
    [],
  );

  const reconcilePartialStorageCleared = useCallback(
    (examId: string, deletedPathsCount: number, storageCleared: boolean) => {
      if (!storageCleared && deletedPathsCount <= 0) {
        return;
      }
      setSnapshot((prev) => {
        if (!prev) return prev;
        const nextExams = prev.exams.map((row) => {
          if (row.exam.id !== examId) return row;
          if (storageCleared) {
            return {
              ...row,
              photoCount: 0,
              knownBytes: 0,
              sizeUnavailableCount: 0,
            };
          }
          return {
            ...row,
            photoCount: Math.max(0, row.photoCount - deletedPathsCount),
          };
        });
        return recomputeSnapshotTotals(nextExams);
      });
    },
    [],
  );

  // Shared recursive result handler for both initial Clear Photos and Retry Clear
  const handleClearExamResult = useCallback(
    (examId: string, examTitle: string, res: ClearExamPhotosResult) => {
      if (!res.ok) {
        reconcilePartialStorageCleared(
          examId,
          res.partialResult.deletedPathsCount,
          res.partialResult.storageCleared,
        );

        if (res.error.code === "AUTH_REQUIRED") {
          reportAuthError(res.error.rawError);
          return;
        }

        setClearFailure({
          examId,
          examTitle,
          userMessage: res.error.userMessage,
          isPausedDb: res.error.code === "PAUSED_OR_UNREACHABLE",
          deletedPathsCount: res.partialResult.deletedPathsCount,
          remainingFailedCount: res.partialResult.failedPaths.length,
        });
        return;
      }

      setClearFailure(null);
      setPendingConfirmExamId(null);
      reconcileClearedExamLocally(examId, res.data.photosClearedAt);
      onExamPhotosCleared?.(examId, res.data.photosClearedAt);
      setClearSuccessMessage(
        `Cleared ${res.data.deletedPathsCount} stored photo(s) for "${examTitle}". Scores, answers, and CSV export remain preserved.`,
      );
    },
    [
      onExamPhotosCleared,
      reconcileClearedExamLocally,
      reconcilePartialStorageCleared,
      reportAuthError,
    ],
  );

  const executeClearExam = useCallback(
    async (
      examId: string,
      examTitle: string,
      options?: { readonly isRetry?: boolean },
    ) => {
      if (!isDesktop || clearInFlightRef.current) {
        return;
      }
      clearInFlightRef.current = true;
      setClearingExamId(examId);
      setClearSuccessMessage(null);
      if (options?.isRetry) {
        setIsRetryingClear(true);
      }

      try {
        const res = await storageTtlService.clearExamPhotos(examId);
        if (!isMountedRef.current) {
          return;
        }
        handleClearExamResult(examId, examTitle, res);
      } finally {
        clearInFlightRef.current = false;
        if (isMountedRef.current) {
          setClearingExamId(null);
          setIsRetryingClear(false);
        }
      }
    },
    [handleClearExamResult, isDesktop, storageTtlService],
  );

  const pendingConfirmRow =
    pendingConfirmExamId && snapshot
      ? (snapshot.exams.find((e) => e.exam.id === pendingConfirmExamId) ?? null)
      : null;

  const usedPctRounded = snapshot
    ? Math.min(100, Math.max(0, Number(snapshot.usedPct.toFixed(1))))
    : 0;

  const meterFillClass =
    usedPctRounded >= 95
      ? "storage-meter-bar__fill storage-meter-bar__fill--danger"
      : usedPctRounded >= 80
        ? "storage-meter-bar__fill storage-meter-bar__fill--amber"
        : "storage-meter-bar__fill";

  return (
    <div className="exams-stack">
      <section
        className="glass-card exams-card"
        aria-label="Storage Usage and 30-Day Photo TTL"
      >
        <div className="exams-card__header">
          <div>
            <h2 className="exams-card__title">Settings &amp; Storage</h2>
            <p className="exams-card__sub">
              Warped sheet JPEGs are automatically purged after 30 days (UTC).
              Scores, answers, and CSV export remain permanently available.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-white btn-sm"
            disabled={loadStatus === "loading" || isRetryingLoad}
            onClick={() => void loadUsage({ isRetry: true })}
          >
            {isRetryingLoad ? "Refreshing…" : "Refresh"}
          </button>
        </div>

        {loadStatus === "loading" && !snapshot && (
          <div className="exams-empty" role="status">
            <span>Loading storage usage…</span>
          </div>
        )}

        {loadStatus === "paused_db" && (
          <PausedDbBanner
            isRetrying={isRetryingLoad}
            onRetry={() => void loadUsage({ isRetry: true })}
          />
        )}

        {loadStatus === "error" && errorMessage && (
          <div className="alert-banner alert-danger" role="alert">
            <span>{errorMessage}</span>
            <button
              type="button"
              className="btn btn-white btn-sm"
              disabled={isRetryingLoad}
              onClick={() => void loadUsage({ isRetry: true })}
            >
              {isRetryingLoad ? "Retrying…" : "Retry"}
            </button>
          </div>
        )}

        {snapshot && (
          <>
            <div className="storage-meter-header">
              <span>
                <strong>
                  {snapshot.sizeUnavailableCount > 0 &&
                  snapshot.totalKnownBytes === 0
                    ? "Size unavailable"
                    : `${formatStorageBytes(snapshot.totalKnownBytes)}${snapshot.sizeUnavailableCount > 0 ? "+" : ""}`}
                </strong>{" "}
                of {formatStorageBytes(snapshot.quotaBytes)} Supabase Free quota
                used ({usedPctRounded}%)
              </span>
              <span className="pill pill-slate">
                {snapshot.totalPhotoCount} stored photo
                {snapshot.totalPhotoCount === 1 ? "" : "s"}
              </span>
            </div>

            <div
              className="storage-meter-bar"
              role="progressbar"
              aria-label="Supabase storage quota usage"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={usedPctRounded}
            >
              <div
                className={meterFillClass}
                style={{ width: `${usedPctRounded}%` }}
              />
            </div>

            {usedPctRounded >= 95 ? (
              <div className="alert-banner alert-danger" role="status">
                <span>
                  Storage is critically full ({usedPctRounded}%). Clear older
                  exam photos to keep scanning smoothly.
                </span>
              </div>
            ) : usedPctRounded >= 80 ? (
              <div className="alert-banner alert-amber" role="status">
                <span>
                  Storage usage is above 80% ({usedPctRounded}%). Consider
                  finalizing and clearing photos for completed exams.
                </span>
              </div>
            ) : null}
          </>
        )}
      </section>

      {clearSuccessMessage && (
        <div className="alert-banner alert-olive" role="status">
          <span>{clearSuccessMessage}</span>
          <button
            type="button"
            className="btn btn-white btn-sm"
            onClick={() => setClearSuccessMessage(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {clearFailure &&
        (clearFailure.isPausedDb ? (
          <PausedDbBanner
            isRetrying={isRetryingClear}
            onRetry={() =>
              void executeClearExam(
                clearFailure.examId,
                clearFailure.examTitle,
                { isRetry: true },
              )
            }
          />
        ) : (
          <div className="alert-banner alert-danger" role="alert">
            <span>
              {clearFailure.userMessage}
              {clearFailure.remainingFailedCount > 0
                ? ` (${clearFailure.remainingFailedCount} file(s) remaining)`
                : ""}
            </span>
            <div className="review-inline-confirm__actions">
              <button
                type="button"
                className="btn btn-white btn-sm"
                disabled={isRetryingClear}
                onClick={() =>
                  void executeClearExam(
                    clearFailure.examId,
                    clearFailure.examTitle,
                    { isRetry: true },
                  )
                }
              >
                {isRetryingClear ? "Retrying…" : "Retry Clear"}
              </button>
              <button
                type="button"
                className="btn btn-white btn-sm"
                onClick={() => setClearFailure(null)}
              >
                Dismiss
              </button>
            </div>
          </div>
        ))}

      {pendingConfirmRow && isDesktop && (
        <div
          className="alert-banner alert-amber review-inline-confirm"
          role="region"
          aria-label="Confirm clear exam photos"
        >
          <span>
            Clear <strong>{pendingConfirmRow.photoCount}</strong> stored
            photo(s) ({formatExamSizeLabel(pendingConfirmRow)}) for{" "}
            <strong>{pendingConfirmRow.exam.title}</strong>? Scores, answers,
            and CSV export remain preserved, while Marked PDF export will be
            disabled for this exam.
          </span>
          <div className="review-inline-confirm__actions">
            <button
              type="button"
              className="btn btn-danger-soft btn-sm"
              disabled={clearingExamId !== null}
              onClick={() =>
                void executeClearExam(
                  pendingConfirmRow.exam.id,
                  pendingConfirmRow.exam.title,
                )
              }
            >
              {clearingExamId === pendingConfirmRow.exam.id
                ? "Clearing…"
                : "Confirm Clear Photos"}
            </button>
            <button
              type="button"
              className="btn btn-white btn-sm"
              disabled={clearingExamId !== null}
              onClick={() => setPendingConfirmExamId(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {loadStatus === "ready" && snapshot && (
        <section
          className="glass-card exams-card"
          aria-label="Per-exam photo breakdown"
        >
          <div className="exams-card__header">
            <div>
              <h3 className="exams-card__title">Per-Exam Photo Storage</h3>
              <p className="exams-card__sub">
                Finalize completed exams to reclaim storage without losing
                grades or CSV export.
              </p>
            </div>
          </div>

          {!isDesktop && (
            <p className="phase-hint-text">{PHASE_HINTS.SCAN_DESKTOP_ONLY}</p>
          )}

          {snapshot.exams.length === 0 ? (
            <div className="exams-empty">
              <span>No exams yet.</span>
            </div>
          ) : (
            <div className="exams-table-wrap">
              <table className="exams-table">
                <thead>
                  <tr>
                    <th>Exam</th>
                    <th>Created (UTC)</th>
                    <th>Photos</th>
                    <th>Storage</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.exams.map((row) => {
                    const isCleared = row.exam.photos_cleared_at !== null;
                    const statusPill =
                      row.status === "cleared" && row.exam.photos_cleared_at
                        ? {
                            cls: "pill-slate",
                            label: `Cleared ${formatUtcDateLabel(row.exam.photos_cleared_at)}`,
                          }
                        : row.status === "eligible_auto_purge"
                          ? {
                              cls: "pill-amber",
                              label: "Eligible for auto-purge",
                            }
                          : {
                              cls: "pill-olive",
                              label: "Active",
                            };

                    return (
                      <tr key={row.exam.id}>
                        <td>{row.exam.title}</td>
                        <td>{formatUtcDateLabel(row.exam.created_at)}</td>
                        <td>{row.photoCount}</td>
                        <td>{formatExamSizeLabel(row)}</td>
                        <td>
                          <span className={`pill ${statusPill.cls}`}>
                            {statusPill.label}
                          </span>
                        </td>
                        <td>
                          {isCleared ? (
                            <span className="phase-hint-text">
                              Photos cleared
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-danger-soft btn-sm"
                              disabled={!isDesktop || clearingExamId !== null}
                              aria-disabled={
                                !isDesktop || clearingExamId !== null
                              }
                              title={
                                isDesktop
                                  ? `Finalize and clear photos for ${row.exam.title}`
                                  : PHASE_HINTS.SCAN_DESKTOP_ONLY
                              }
                              onClick={() => {
                                if (!isDesktop) return;
                                setClearFailure(null);
                                setClearSuccessMessage(null);
                                setPendingConfirmExamId(row.exam.id);
                              }}
                            >
                              Finalize &amp; Clear Photos
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
