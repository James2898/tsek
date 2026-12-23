import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { MarkedSheetView } from "@/components/MarkedSheetView";
import { PausedDbBanner } from "@/components/PausedDbBanner";
import {
  EMPTY_STUDENTS,
  PHASE_HINTS,
  formatScorePct,
  formatUtcTimestampLabel,
} from "@/domain/examViewHelpers";
import {
  computeMarkedSheetOverlayModel,
  computeReviewFilterCounts,
  getSubmissionDisplayFilename,
  matchesReviewFilter,
  planBubbleOverride,
  planSetOverride,
  planStudentAssignment,
  type ReviewQueueFilter,
} from "@/domain/markedSheetOverlay";
import {
  ALL_SECTIONS_VALUE,
  filterStudents,
  mergeStudentsIntoRoster,
} from "@/domain/rosterHelpers";
import {
  SHEET_FLAG_CODES,
  pickPreferredDuplicate,
} from "@/domain/scoring";
import { DEFAULT_ZG60_LAYOUT } from "@/domain/zg60Layout";
import { useAuth } from "@/hooks/useAuth";
import { useWarpedSheetImage } from "@/hooks/useWarpedSheetImage";
import type { DeviceMode } from "@/lib/deviceMode";
import { navigateTo } from "@/lib/router";
import type {
  AnswerChoice,
  AnswerKeyRow,
  ExamRow,
  ExamSet,
  StudentRow,
  SubmissionRow,
} from "@/services/database.types";
import { validateStudentInput } from "@/services/schemaValidators";
import type { StudentsService } from "@/services/studentsService";
import type {
  StorageCleanupWarning,
  SubmissionsService,
  SubmissionsServiceError,
} from "@/services/submissionsService";

export interface ExamReviewTabProps {
  readonly exam: ExamRow;
  readonly answerKeys: readonly AnswerKeyRow[];
  readonly submissions: readonly SubmissionRow[];
  readonly mode: DeviceMode;
  readonly studentsService: StudentsService;
  readonly submissionsService: SubmissionsService;
  readonly onSubmissionsChange: (
    updater: (prev: readonly SubmissionRow[]) => readonly SubmissionRow[],
  ) => void;
}

const REVIEW_FILTERS: readonly (readonly [ReviewQueueFilter, string])[] = [
  ["all", "All"],
  ["unmatched_qr", "Unmatched QR"],
  ["duplicate", "Duplicate"],
  ["bubble_issue", "Bubble Issue"],
  ["ambiguous_set", "Ambiguous Set"],
  ["rejected", "Rejected"],
];

interface DuplicateCompareCardProps {
  readonly exam: ExamRow;
  readonly answerKeys: readonly AnswerKeyRow[];
  readonly submission: SubmissionRow;
  readonly student: StudentRow | null;
  readonly isRecommended: boolean;
  readonly isMutating: boolean;
  readonly isPendingConfirm: boolean;
  readonly otherScanCount: number;
  readonly submissionsService: SubmissionsService;
  readonly onRequestKeep: (candidateId: string) => void;
  readonly onConfirmKeep: (winner: SubmissionRow) => void;
  readonly onCancelKeep: () => void;
}

function DuplicateCompareCard({
  exam,
  answerKeys,
  submission,
  student,
  isRecommended,
  isMutating,
  isPendingConfirm,
  otherScanCount,
  submissionsService,
  onRequestKeep,
  onConfirmKeep,
  onCancelKeep,
}: DuplicateCompareCardProps) {
  const { imageUrl, imageState, imageError, retry } = useWarpedSheetImage({
    submissionId: submission.id,
    warpedImagePath: submission.warped_image_path,
    submissionsService,
    enabled: true,
  });

  const overlay = useMemo(
    () =>
      computeMarkedSheetOverlayModel({
        layout: DEFAULT_ZG60_LAYOUT,
        itemCount: exam.item_count,
        answers: submission.answers,
        set: submission.set,
        answerKeys,
        status: submission.status,
        flags: submission.flags,
      }),
    [answerKeys, exam.item_count, submission],
  );

  const displayFilename = getSubmissionDisplayFilename(submission);

  return (
    <article
      className={`duplicate-compare-card${isRecommended ? " duplicate-compare-card--recommended" : ""}`}
    >
      <div className="duplicate-compare-card__head">
        <div>
          <strong>{student ? student.name : "Unmatched Student"}</strong>
          {displayFilename && (
            <p className="review-queue-item__file" title={displayFilename}>
              {displayFilename}
            </p>
          )}
          <p className="exams-card__sub">
            Set {submission.set ?? "—"} · {submission.score_raw} /{" "}
            {exam.item_count} ({formatScorePct(submission.score_pct)})
          </p>
          <p className="kpi-card__sub">
            {formatUtcTimestampLabel(
              submission.exif_captured_at ?? submission.created_at,
            )}
          </p>
        </div>
        {isRecommended && (
          <span className="pill pill-olive">Recommended</span>
        )}
      </div>

      {submission.flags.length > 0 && (
        <div className="review-queue-item__flags" aria-label="Candidate flags">
          {submission.flags.map((flag) => (
            <span key={flag} className="pill pill-slate">
              {flag}
            </span>
          ))}
        </div>
      )}

      <MarkedSheetView
        overlay={overlay}
        imageUrl={imageUrl}
        imageState={imageState}
        imageError={imageError}
        onRetryImage={retry}
        interactive={false}
        title={`Duplicate candidate ${submission.id}`}
      />

      {isPendingConfirm ? (
        <div
          className="alert-banner alert-amber review-inline-confirm"
          role="status"
        >
          <span>
            Keep this scan and permanently delete {otherScanCount} other{" "}
            {otherScanCount === 1 ? "scan" : "scans"}?
          </span>
          <div className="review-inline-confirm__actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={isMutating}
              onClick={() => onConfirmKeep(submission)}
            >
              Confirm Keep
            </button>
            <button
              type="button"
              className="btn btn-white btn-sm"
              disabled={isMutating}
              onClick={onCancelKeep}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className={`btn ${isRecommended ? "btn-primary" : "btn-white"} btn-sm`}
          disabled={isMutating}
          onClick={() => onRequestKeep(submission.id)}
        >
          Keep This Scan
        </button>
      )}
    </article>
  );
}

export function ExamReviewTab({
  exam,
  answerKeys,
  submissions,
  mode,
  studentsService,
  submissionsService,
  onSubmissionsChange,
}: ExamReviewTabProps) {
  const isDesktop = mode === "desktop";
  const { reportAuthError, isSessionPaused } = useAuth();

  const [activeFilter, setActiveFilter] = useState<ReviewQueueFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Roster state
  const [students, setStudents] =
    useState<readonly StudentRow[]>(EMPTY_STUDENTS);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [isRetryingRoster, setIsRetryingRoster] = useState(false);

  // Student search & inline quick-add state
  const [studentSearch, setStudentSearch] = useState("");
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [quickAddName, setQuickAddName] = useState("");
  const [quickAddSection, setQuickAddSection] = useState("");
  const [quickAddQr, setQuickAddQr] = useState("");
  const [quickAddError, setQuickAddError] = useState<string | null>(null);

  // Two-step inline confirmation state (reset when activeSubmission changes)
  const [pendingStudentId, setPendingStudentId] = useState<string | null>(null);
  const [pendingKeepWinnerId, setPendingKeepWinnerId] = useState<string | null>(
    null,
  );
  const [pendingDismissRejectedId, setPendingDismissRejectedId] = useState<
    string | null
  >(null);

  // Mutation & error state
  const [isMutating, setIsMutating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pausedBannerError, setPausedBannerError] =
    useState<SubmissionsServiceError | null>(null);
  const [isRetryingPaused, setIsRetryingPaused] = useState(false);
  const [storageWarning, setStorageWarning] =
    useState<StorageCleanupWarning | null>(null);

  const isMutatingRef = useRef(false);
  const isSessionPausedRef = useRef(isSessionPaused);
  const mutationAttemptIdRef = useRef(0);
  const rosterAttemptIdRef = useRef(0);
  const isMountedRef = useRef(true);
  const retryOpRef = useRef<(() => Promise<void>) | null>(null);

  // BUG-018: Mirror isSessionPaused into guard ref inside useEffect, never in render body
  useEffect(() => {
    isSessionPausedRef.current = isSessionPaused;
  }, [isSessionPaused]);

  const isActionDisabled = isMutating || isSessionPaused;

  const loadRoster = useCallback(
    async (options?: { readonly isRetry?: boolean }) => {
      if (!isDesktop) {
        return;
      }
      const attemptId = ++rosterAttemptIdRef.current;
      if (options?.isRetry) {
        setIsRetryingRoster(true);
      }
      const res = await submissionsService.listStudentsPaginated();
      if (!isMountedRef.current || attemptId !== rosterAttemptIdRef.current) {
        return;
      }
      setIsRetryingRoster(false);
      if (!res.ok) {
        if (res.error.code === "AUTH_REQUIRED") {
          reportAuthError(res.error.rawError);
          return;
        }
        if (res.error.code === "PAUSED_OR_UNREACHABLE") {
          retryOpRef.current = () => loadRoster({ isRetry: true });
          setPausedBannerError(res.error);
          setRosterError(null);
          return;
        }
        setRosterError(res.error.userMessage);
        return;
      }
      setStudents(res.data);
      setRosterError(null);
      if (options?.isRetry) {
        setPausedBannerError(null);
        retryOpRef.current = null;
      }
    },
    [isDesktop, reportAuthError, submissionsService],
  );

  useEffect(() => {
    isMountedRef.current = true;
    if (isDesktop) {
      void loadRoster();
    }
    return () => {
      isMountedRef.current = false;
    };
  }, [isDesktop, loadRoster]);

  const filterCounts = useMemo(
    () => computeReviewFilterCounts(submissions),
    [submissions],
  );

  const filteredQueue = useMemo(
    () => submissions.filter((s) => matchesReviewFilter(s, activeFilter)),
    [activeFilter, submissions],
  );

  const activeSubmission = useMemo(() => {
    if (filteredQueue.length === 0) {
      return null;
    }
    if (selectedId) {
      const found = filteredQueue.find((s) => s.id === selectedId);
      if (found) {
        return found;
      }
    }
    return filteredQueue[0] ?? null;
  }, [filteredQueue, selectedId]);

  const activeSubmissionId = activeSubmission?.id ?? null;

  useEffect(() => {
    setPendingStudentId(null);
    setPendingKeepWinnerId(null);
    setPendingDismissRejectedId(null);
  }, [activeSubmissionId]);

  const studentById = useMemo(() => {
    const map = new Map<string, StudentRow>();
    for (const s of students) {
      map.set(s.id, s);
    }
    return map;
  }, [students]);

  const studentsWithExistingScan = useMemo(() => {
    const set = new Set<string>();
    for (const sub of submissions) {
      if (
        sub.student_id !== null &&
        sub.status !== "rejected" &&
        sub.id !== activeSubmissionId
      ) {
        set.add(sub.student_id);
      }
    }
    return set;
  }, [activeSubmissionId, submissions]);

  const pendingStudent = pendingStudentId
    ? (studentById.get(pendingStudentId) ?? null)
    : null;
  const pendingStudentHasExistingScan =
    pendingStudent !== null && studentsWithExistingScan.has(pendingStudent.id);

  const configuredKeyBySet = useMemo(() => {
    const map = new Map<ExamSet, AnswerKeyRow>();
    for (const key of answerKeys) {
      map.set(key.set, key);
    }
    return map;
  }, [answerKeys]);

  const filteredStudents = useMemo(
    () => filterStudents(students, studentSearch, ALL_SECTIONS_VALUE),
    [studentSearch, students],
  );

  const duplicateGroup = useMemo(() => {
    if (
      !activeSubmission ||
      activeSubmission.status === "rejected" ||
      !activeSubmission.student_id ||
      !activeSubmission.flags.includes(SHEET_FLAG_CODES.DUPLICATE_STUDENT)
    ) {
      return [];
    }
    const colliding = submissions.filter(
      (s) =>
        s.status !== "rejected" &&
        s.student_id === activeSubmission.student_id,
    );
    return colliding.length >= 2 ? colliding : [];
  }, [activeSubmission, submissions]);

  const preferredDuplicateId = useMemo(() => {
    if (duplicateGroup.length < 2) {
      return null;
    }
    return pickPreferredDuplicate(duplicateGroup)?.id ?? null;
  }, [duplicateGroup]);

  const shouldLoadSingleSheet =
    isDesktop && activeSubmission !== null && duplicateGroup.length < 2;

  const { imageUrl, imageState, imageError, retry: retryImage } =
    useWarpedSheetImage({
      submissionId: shouldLoadSingleSheet ? activeSubmission.id : null,
      warpedImagePath: shouldLoadSingleSheet
        ? activeSubmission.warped_image_path
        : null,
      submissionsService,
      enabled: shouldLoadSingleSheet,
    });

  const activeOverlay = useMemo(() => {
    if (!activeSubmission) {
      return null;
    }
    return computeMarkedSheetOverlayModel({
      layout: DEFAULT_ZG60_LAYOUT,
      itemCount: exam.item_count,
      answers: activeSubmission.answers,
      set: activeSubmission.set,
      answerKeys,
      status: activeSubmission.status,
      flags: activeSubmission.flags,
    });
  }, [activeSubmission, answerKeys, exam.item_count]);

  const handleServiceError = useCallback(
    (err: SubmissionsServiceError, retryFn?: () => Promise<void>) => {
      if (err.code === "AUTH_REQUIRED") {
        reportAuthError(err.rawError);
        return;
      }
      if (err.code === "PAUSED_OR_UNREACHABLE") {
        retryOpRef.current = retryFn ?? null;
        setPausedBannerError(err);
        setActionError(null);
        return;
      }
      setActionError(err.userMessage);
    },
    [reportAuthError],
  );

  // AC-20: Synchronous ref mutex wrapper for every mutating async handler
  const runGuardedMutation = useCallback(
    async (fn: () => Promise<void>) => {
      if (
        !isDesktop ||
        isMutatingRef.current ||
        isSessionPaused ||
        isSessionPausedRef.current
      ) {
        return;
      }
      isMutatingRef.current = true;
      setIsMutating(true);
      setActionError(null);
      const attemptId = ++mutationAttemptIdRef.current;

      try {
        await fn();
      } finally {
        if (isMountedRef.current && attemptId === mutationAttemptIdRef.current) {
          isMutatingRef.current = false;
          setIsMutating(false);
        }
      }
    },
    [isDesktop, isSessionPaused],
  );

  const handleBubbleOverride = useCallback(
    (itemNumber: number, choice: AnswerChoice) => {
      if (!activeSubmission || activeSubmission.status === "rejected") {
        return;
      }
      const targetSub = activeSubmission;
      const exec = async () => {
        const planned = planBubbleOverride({
          submission: targetSub,
          itemCount: exam.item_count,
          answerKeys,
          itemNumber,
          choice,
        });
        if (!planned.ok) {
          setActionError(planned.error.message);
          return;
        }
        const res = await submissionsService.updateSubmissionReview({
          examId: exam.id,
          submissionId: targetSub.id,
          set: planned.data.set,
          answers: planned.data.answers,
          score_raw: planned.data.score_raw,
          score_pct: planned.data.score_pct,
          flags: planned.data.flags,
          status: planned.data.status,
        });
        if (!isMountedRef.current) return;
        if (!res.ok) {
          handleServiceError(res.error, () => runGuardedMutation(exec));
          return;
        }
        setPausedBannerError(null);
        retryOpRef.current = null;
        onSubmissionsChange((prev) =>
          prev.map((s) => (s.id === res.data.id ? res.data : s)),
        );
      };
      void runGuardedMutation(exec);
    },
    [
      activeSubmission,
      answerKeys,
      exam.id,
      exam.item_count,
      handleServiceError,
      onSubmissionsChange,
      runGuardedMutation,
      submissionsService,
    ],
  );

  const handleSetOverride = useCallback(
    (nextSet: ExamSet) => {
      if (!activeSubmission || activeSubmission.status === "rejected") {
        return;
      }
      const targetSub = activeSubmission;
      const exec = async () => {
        const planned = planSetOverride({
          submission: targetSub,
          itemCount: exam.item_count,
          answerKeys,
          nextSet,
        });
        if (!planned.ok) {
          setActionError(planned.error.message);
          return;
        }
        const res = await submissionsService.updateSubmissionReview({
          examId: exam.id,
          submissionId: targetSub.id,
          set: planned.data.set,
          answers: planned.data.answers,
          score_raw: planned.data.score_raw,
          score_pct: planned.data.score_pct,
          flags: planned.data.flags,
          status: planned.data.status,
        });
        if (!isMountedRef.current) return;
        if (!res.ok) {
          handleServiceError(res.error, () => runGuardedMutation(exec));
          return;
        }
        setPausedBannerError(null);
        retryOpRef.current = null;
        onSubmissionsChange((prev) =>
          prev.map((s) => (s.id === res.data.id ? res.data : s)),
        );
      };
      void runGuardedMutation(exec);
    },
    [
      activeSubmission,
      answerKeys,
      exam.id,
      exam.item_count,
      handleServiceError,
      onSubmissionsChange,
      runGuardedMutation,
      submissionsService,
    ],
  );

  const handleDuplicateSyncResult = useCallback(
    (
      dupRes: Awaited<ReturnType<SubmissionsService["applyDuplicateFlags"]>>,
      applyUpdatedImmediately: boolean,
    ) => {
      const processResult = (
        res: Awaited<ReturnType<SubmissionsService["applyDuplicateFlags"]>>,
        applyNow: boolean,
      ) => {
        if (applyNow && res.updated.length > 0) {
          const updatedMap = new Map(res.updated.map((u) => [u.id, u]));
          onSubmissionsChange((prev) =>
            prev.map((s) => updatedMap.get(s.id) ?? s),
          );
        }

        if (res.failed.length === 0) {
          setPausedBannerError(null);
          retryOpRef.current = null;
          return;
        }

        const firstFailure = res.failed[0]!;
        if (res.abortedReason === "AUTH_REQUIRED") {
          setPausedBannerError(null);
          retryOpRef.current = null;
          reportAuthError(firstFailure.error.rawError);
          return;
        }

        if (res.abortedReason === "PAUSED_OR_UNREACHABLE") {
          const remainingCanonical = res.failed.map((f) => ({
            id: f.submissionId,
            flags: f.flags,
            status: f.status,
          }));
          retryOpRef.current = () =>
            runGuardedMutation(async () => {
              const retryRes = await submissionsService.applyDuplicateFlags(
                exam.id,
                remainingCanonical,
              );
              if (!isMountedRef.current) return;
              processResult(retryRes, true);
            });
          setPausedBannerError(firstFailure.error);
          setActionError(null);
          return;
        }

        setPausedBannerError(null);
        retryOpRef.current = null;
        setActionError(firstFailure.error.userMessage);
      };

      processResult(dupRes, applyUpdatedImmediately);
    },
    [
      exam.id,
      onSubmissionsChange,
      reportAuthError,
      runGuardedMutation,
      submissionsService,
    ],
  );

  const assignStudentToSubmission = useCallback(
    async (targetSub: SubmissionRow, nextStudentId: string) => {
      const plan = planStudentAssignment({
        targetSubmission: targetSub,
        nextStudentId,
        allExamSubmissions: submissions,
      });

      const res = await submissionsService.updateSubmissionReview({
        examId: exam.id,
        submissionId: targetSub.id,
        student_id: plan.targetPatch.student_id,
        flags: plan.targetPatch.flags,
        status: plan.targetPatch.status,
      });

      if (!isMountedRef.current) return;
      if (!res.ok) {
        handleServiceError(res.error, () =>
          runGuardedMutation(() =>
            assignStudentToSubmission(targetSub, nextStudentId),
          ),
        );
        return;
      }

      const updatedById = new Map<string, SubmissionRow>([
        [res.data.id, res.data],
      ]);

      if (plan.siblingUpdates.length === 0) {
        setPausedBannerError(null);
        retryOpRef.current = null;
      } else {
        const dupRes = await submissionsService.applyDuplicateFlags(
          exam.id,
          plan.siblingUpdates,
        );
        if (!isMountedRef.current) return;
        for (const u of dupRes.updated) {
          updatedById.set(u.id, u);
        }
        handleDuplicateSyncResult(dupRes, false);
      }

      if (updatedById.size > 0) {
        onSubmissionsChange((prev) =>
          prev.map((s) => updatedById.get(s.id) ?? s),
        );
      }
    },
    [
      exam.id,
      handleDuplicateSyncResult,
      handleServiceError,
      onSubmissionsChange,
      runGuardedMutation,
      submissions,
      submissionsService,
    ],
  );

  const handleAssignExistingStudent = useCallback(
    (studentId: string) => {
      if (!activeSubmission || activeSubmission.status === "rejected") {
        return;
      }
      const targetSub = activeSubmission;
      void runGuardedMutation(() =>
        assignStudentToSubmission(targetSub, studentId),
      );
    },
    [activeSubmission, assignStudentToSubmission, runGuardedMutation],
  );

  const handleQuickAddSubmit = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      if (!activeSubmission || activeSubmission.status === "rejected") {
        return;
      }
      setQuickAddError(null);
      const validated = validateStudentInput({
        name: quickAddName,
        section: quickAddSection,
        qr_value: quickAddQr,
      });
      if (!validated.ok) {
        setQuickAddError(
          validated.issues[0]?.message ?? "Please check student details.",
        );
        return;
      }

      const targetSub = activeSubmission;
      const execQuickAdd = async () => {
        const createRes = await studentsService.createStudent(validated.value);
        if (!isMountedRef.current) return;
        if (!createRes.ok) {
          if (createRes.error.code === "AUTH_REQUIRED") {
            reportAuthError(createRes.error.rawError);
            return;
          }
          if (createRes.error.code === "PAUSED_OR_UNREACHABLE") {
            handleServiceError(
              {
                ...createRes.error,
                stage: "db_insert",
                orphanStoragePath: null,
              },
              () => runGuardedMutation(execQuickAdd),
            );
            return;
          }
          if (createRes.error.code === "UNIQUE_VIOLATION") {
            setQuickAddError(
              createRes.error.userMessage ||
                "A student with this QR value already exists. Select them from the dropdown instead.",
            );
            return;
          }
          setQuickAddError(createRes.error.userMessage);
          return;
        }

        setPausedBannerError(null);
        retryOpRef.current = null;
        const created = createRes.data;
        setStudents((prev) => mergeStudentsIntoRoster(prev, [created]));
        setShowQuickAdd(false);
        setQuickAddName("");
        setQuickAddSection("");
        setQuickAddQr("");
        setQuickAddError(null);

        await assignStudentToSubmission(targetSub, created.id);
      };
      void runGuardedMutation(execQuickAdd);
    },
    [
      activeSubmission,
      assignStudentToSubmission,
      handleServiceError,
      quickAddName,
      quickAddQr,
      quickAddSection,
      reportAuthError,
      runGuardedMutation,
      studentsService,
    ],
  );

  const handleKeepThisScan = useCallback(
    (winner: SubmissionRow) => {
      let remainingLosers = duplicateGroup.filter((s) => s.id !== winner.id);
      const exec = async () => {
        const res = await submissionsService.resolveDuplicateGroup({
          examId: exam.id,
          winner,
          losers: remainingLosers,
        });
        if (!isMountedRef.current) return;
        if (!res.ok) {
          if (res.partialResult) {
            if (res.partialResult.deletedLoserIds.length > 0) {
              const deletedSet = new Set(res.partialResult.deletedLoserIds);
              remainingLosers = remainingLosers.filter(
                (l) => !deletedSet.has(l.id),
              );
              onSubmissionsChange((prev) =>
                prev.filter((s) => !deletedSet.has(s.id)),
              );
            }
            if (res.partialResult.storageWarning) {
              setStorageWarning(res.partialResult.storageWarning);
            }
          }
          handleServiceError(res.error, () => runGuardedMutation(exec));
          return;
        }
        setPausedBannerError(null);
        retryOpRef.current = null;
        const deletedSet = new Set(res.data.deletedLoserIds);
        onSubmissionsChange((prev) =>
          prev
            .filter((s) => !deletedSet.has(s.id))
            .map((s) => (s.id === res.data.winner.id ? res.data.winner : s)),
        );
        if (res.data.storageWarning) {
          setStorageWarning(res.data.storageWarning);
        }
      };
      void runGuardedMutation(exec);
    },
    [
      duplicateGroup,
      exam.id,
      handleServiceError,
      onSubmissionsChange,
      runGuardedMutation,
      submissionsService,
    ],
  );

  const handleDismissRejected = useCallback(() => {
    if (!activeSubmission || activeSubmission.status !== "rejected") {
      return;
    }
    const targetId = activeSubmission.id;
    const exec = async () => {
      const res = await submissionsService.dismissRejectedSubmission(
        exam.id,
        targetId,
      );
      if (!isMountedRef.current) return;
      if (!res.ok) {
        handleServiceError(res.error, () => runGuardedMutation(exec));
        return;
      }
      setPausedBannerError(null);
      retryOpRef.current = null;
      onSubmissionsChange((prev) =>
        prev.filter((s) => s.id !== res.data.deletedId),
      );
      if (res.data.storageWarning) {
        setStorageWarning(res.data.storageWarning);
      }
    };
    void runGuardedMutation(exec);
  }, [
    activeSubmission,
    exam.id,
    handleServiceError,
    onSubmissionsChange,
    runGuardedMutation,
    submissionsService,
  ]);

  const handleRetryStorageCleanup = useCallback(() => {
    if (!storageWarning) return;
    const paths = storageWarning.failedPaths;
    void runGuardedMutation(async () => {
      const res = await submissionsService.removeWarpedSheets(paths);
      if (!isMountedRef.current) return;
      if (!res.ok) {
        if (res.error.code === "AUTH_REQUIRED") {
          reportAuthError(res.error.rawError);
          return;
        }
        setStorageWarning({ failedPaths: paths, error: res.error });
        return;
      }
      setStorageWarning(null);
    });
  }, [reportAuthError, runGuardedMutation, storageWarning, submissionsService]);

  const handleRetryPaused = useCallback(async () => {
    const op = retryOpRef.current;
    if (!op) return;
    setIsRetryingPaused(true);
    try {
      await op();
    } finally {
      if (isMountedRef.current) {
        setIsRetryingPaused(false);
      }
    }
  }, []);

  // AC-11: Strict desktop-only capability gating
  if (!isDesktop) {
    return (
      <section className="glass-card exams-card" aria-label="Review Queue">
        <div className="alert-banner alert-amber" role="status">
          <span>{PHASE_HINTS.REVIEW_DESKTOP_ONLY}</span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => navigateTo(`/exams/${exam.id}?tab=results`)}
          >
            View Results
          </button>
        </div>
      </section>
    );
  }

  const activeDisplayFilename = activeSubmission
    ? getSubmissionDisplayFilename(activeSubmission)
    : null;

  return (
    <div className="exams-stack">
      {pausedBannerError && (
        <PausedDbBanner
          isRetrying={isRetryingPaused}
          onRetry={() => void handleRetryPaused()}
        />
      )}

      {actionError && (
        <div className="alert-banner alert-danger" role="alert">
          <span>{actionError}</span>
        </div>
      )}

      {storageWarning && (
        <div className="alert-banner alert-amber" role="alert">
          <span>
            Database updated, but old sheet photo cleanup failed:{" "}
            {storageWarning.error.userMessage}
          </span>
          <button
            type="button"
            className="btn btn-white btn-sm"
            disabled={isActionDisabled}
            onClick={handleRetryStorageCleanup}
          >
            Retry cleanup
          </button>
        </div>
      )}

      {rosterError && (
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

      {/* Filter Pills Bar (AC-12) */}
      <section className="glass-card exams-card" aria-label="Review Queue Filters">
        <div className="exams-filter-pills" role="group" aria-label="Filter review queue">
          {REVIEW_FILTERS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`exams-filter-pill${activeFilter === key ? " exams-filter-pill--active" : ""}`}
              aria-pressed={activeFilter === key}
              onClick={() => setActiveFilter(key)}
            >
              {label} ({filterCounts[key]})
            </button>
          ))}
        </div>
      </section>

      {filteredQueue.length === 0 ? (
        <section className="glass-card exams-card">
          <div className="exams-empty">
            <strong>
              {filterCounts.all === 0
                ? "All caught up!"
                : "No items match this filter."}
            </strong>
            <span>
              {filterCounts.all === 0
                ? "There are no flagged or rejected submissions remaining for this exam."
                : "Try selecting another category pill above."}
            </span>
          </div>
        </section>
      ) : (
        <div className="review-workspace-grid">
          {/* Left Queue List */}
          <aside className="glass-card exams-card" aria-label="Flagged queue list">
            <h3 className="exams-card__title">
              Queue ({filteredQueue.length})
            </h3>
            <div className="review-queue-list">
              {filteredQueue.map((sub) => {
                const stu = sub.student_id
                  ? (studentById.get(sub.student_id) ?? null)
                  : null;
                const isSelected = activeSubmission?.id === sub.id;
                const itemFilename = getSubmissionDisplayFilename(sub);
                return (
                  <button
                    key={sub.id}
                    type="button"
                    className={`review-queue-item${isSelected ? " review-queue-item--active" : ""}`}
                    aria-current={isSelected ? "true" : undefined}
                    onClick={() => setSelectedId(sub.id)}
                  >
                    <div className="review-queue-item__top">
                      <strong>{stu ? stu.name : "Unmatched Student"}</strong>
                      <span
                        className={`pill ${sub.status === "rejected" ? "pill-danger" : "pill-amber"}`}
                      >
                        {sub.status}
                      </span>
                    </div>
                    {itemFilename && (
                      <span
                        className="review-queue-item__file"
                        title={itemFilename}
                      >
                        {itemFilename}
                      </span>
                    )}
                    <div className="review-queue-item__flags">
                      {sub.flags.map((f) => (
                        <span key={f} className="pill pill-slate">
                          {f}
                        </span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right Active Inspector / Resolver */}
          {activeSubmission && (
            <section
              className="glass-card exams-card"
              aria-label="Review Inspector"
            >
                <div className="exams-card__header">
                  <div>
                    <h3 className="exams-card__title">
                      {activeSubmission.student_id
                        ? (studentById.get(activeSubmission.student_id)?.name ??
                          "Unmatched Student")
                        : "Unmatched Student"}
                    </h3>
                    {activeDisplayFilename && (
                      <p
                        className="review-queue-item__file"
                        title={activeDisplayFilename}
                      >
                        File: {activeDisplayFilename}
                      </p>
                    )}
                    <p className="exams-card__sub">
                      Set {activeSubmission.set ?? "Unassigned"} ·{" "}
                      {activeSubmission.status === "rejected"
                        ? "Rejected scan"
                        : `${activeSubmission.score_raw} / ${exam.item_count} (${formatScorePct(activeSubmission.score_pct)})`}{" "}
                      ·{" "}
                      {formatUtcTimestampLabel(
                        activeSubmission.exif_captured_at ??
                          activeSubmission.created_at,
                      )}
                    </p>
                  </div>
                  <span
                    className={`pill ${activeSubmission.status === "rejected" ? "pill-danger" : "pill-amber"}`}
                  >
                    {activeSubmission.status}
                  </span>
                </div>

                {activeSubmission.status === "rejected" ? (
                  <div className="exams-stack">
                    <div className="alert-banner alert-danger">
                      <span>
                        {activeDisplayFilename
                          ? `${activeDisplayFilename}: `
                          : ""}
                        This scan was rejected (
                        {activeSubmission.flags.join(", ")}) and excluded from
                        grading.
                      </span>
                      {pendingDismissRejectedId !== activeSubmission.id && (
                        <button
                          type="button"
                          className="btn btn-danger-soft btn-sm"
                          disabled={isActionDisabled}
                          onClick={() =>
                            setPendingDismissRejectedId(activeSubmission.id)
                          }
                        >
                          Dismiss Rejected Scan
                        </button>
                      )}
                    </div>
                    {pendingDismissRejectedId === activeSubmission.id && (
                      <div
                        className="alert-banner alert-danger review-inline-confirm"
                        role="status"
                      >
                        <span>Permanently delete this rejected scan?</span>
                        <div className="review-inline-confirm__actions">
                          <button
                            type="button"
                            className="btn btn-danger-soft btn-sm"
                            disabled={isActionDisabled}
                            onClick={() => {
                              setPendingDismissRejectedId(null);
                              handleDismissRejected();
                            }}
                          >
                            Confirm Dismiss
                          </button>
                          <button
                            type="button"
                            className="btn btn-white btn-sm"
                            disabled={isActionDisabled}
                            onClick={() => setPendingDismissRejectedId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : duplicateGroup.length >= 2 ? (
                <div className="exams-stack">
                  <p className="exams-card__sub">
                    Multiple scans matched the same student. Compare side-by-side
                    and choose which scan to keep.
                  </p>
                  <div className="duplicate-compare-grid">
                    {duplicateGroup.map((candidate) => (
                      <DuplicateCompareCard
                        key={candidate.id}
                        exam={exam}
                        answerKeys={answerKeys}
                        submission={candidate}
                        student={
                          candidate.student_id
                            ? (studentById.get(candidate.student_id) ?? null)
                            : null
                        }
                        isRecommended={candidate.id === preferredDuplicateId}
                        isMutating={isActionDisabled}
                        isPendingConfirm={pendingKeepWinnerId === candidate.id}
                        otherScanCount={duplicateGroup.length - 1}
                        submissionsService={submissionsService}
                        onRequestKeep={(candidateId) =>
                          setPendingKeepWinnerId(candidateId)
                        }
                        onConfirmKeep={(winner) => {
                          setPendingKeepWinnerId(null);
                          handleKeepThisScan(winner);
                        }}
                        onCancelKeep={() => setPendingKeepWinnerId(null)}
                      />
                    ))}
                  </div>
                </div>
              ) : (
                <div className="exams-stack">
                  {/* Set Picker (AC-16) */}
                  <div className="review-control-row">
                    <span className="kpi-card__label">Exam Set</span>
                    {answerKeys.length === 0 ? (
                      <span className="phase-hint-text">
                        No answer keys configured yet. Configure Sets A–D first.
                      </span>
                    ) : (
                      <div className="set-tabs" role="group" aria-label="Select set">
                        {(["A", "B", "C", "D"] as const).map((s) => {
                          const hasKey = configuredKeyBySet.has(s);
                          const isCurrent = activeSubmission.set === s;
                          return (
                            <button
                              key={s}
                              type="button"
                              className={`set-tab-btn${isCurrent ? " set-tab-btn--active" : ""}`}
                              disabled={!hasKey || isActionDisabled}
                              aria-pressed={isCurrent}
                              onClick={() => handleSetOverride(s)}
                            >
                              Set {s}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Student Assignment & Inline Quick-Add (AC-14, AC-15) */}
                  <div className="review-student-panel">
                    <div className="exams-card__header">
                      <span className="kpi-card__label">Assign Student</span>
                      <button
                        type="button"
                        className="btn btn-white btn-sm"
                        disabled={isActionDisabled}
                        onClick={() => {
                          setShowQuickAdd((prev) => !prev);
                          setQuickAddError(null);
                        }}
                      >
                        {showQuickAdd ? "Cancel Quick-Add" : "Quick-Add Student"}
                      </button>
                    </div>

                    {showQuickAdd && (
                      <form
                        className="review-quick-add-form"
                        onSubmit={handleQuickAddSubmit}
                      >
                        <div className="exam-form-grid">
                          <div className="field">
                            <label htmlFor="quick-add-name">Student Name</label>
                            <input
                              id="quick-add-name"
                              className="input"
                              value={quickAddName}
                              onChange={(e) => setQuickAddName(e.target.value)}
                              disabled={isActionDisabled}
                              required
                            />
                          </div>
                          <div className="field">
                            <label htmlFor="quick-add-section">Section</label>
                            <input
                              id="quick-add-section"
                              className="input"
                              value={quickAddSection}
                              onChange={(e) =>
                                setQuickAddSection(e.target.value)
                              }
                              disabled={isActionDisabled}
                              required
                            />
                          </div>
                        </div>
                        <div className="field">
                          <label htmlFor="quick-add-qr">QR Value</label>
                          <input
                            id="quick-add-qr"
                            className="input"
                            value={quickAddQr}
                            onChange={(e) => setQuickAddQr(e.target.value)}
                            disabled={isActionDisabled}
                            required
                          />
                        </div>
                        {quickAddError && (
                          <p className="field-error" role="alert">
                            {quickAddError}
                          </p>
                        )}
                        <button
                          type="submit"
                          className="btn btn-primary btn-sm"
                          disabled={isActionDisabled}
                        >
                          Save &amp; Assign
                        </button>
                      </form>
                    )}

                    <input
                      type="search"
                      className="input"
                      placeholder="Search roster by name, section, or QR…"
                      aria-label="Search students to assign"
                      value={studentSearch}
                      onChange={(e) => setStudentSearch(e.target.value)}
                    />

                    <div className="review-student-list">
                      {filteredStudents.slice(0, 8).map((stu) => {
                        const isSelected = pendingStudentId === stu.id;
                        const hasScan = studentsWithExistingScan.has(stu.id);
                        return (
                          <button
                            key={stu.id}
                            type="button"
                            className={`btn btn-white btn-sm review-student-option${isSelected ? " review-student-option--selected" : ""}`}
                            aria-label={`Assign ${stu.name}`}
                            aria-pressed={isSelected}
                            disabled={isActionDisabled}
                            onClick={() => setPendingStudentId(stu.id)}
                          >
                            <span>
                              <strong>{stu.name}</strong> ({stu.section})
                            </span>
                            <span className="review-student-option__meta">
                              {hasScan && (
                                <span className="pill pill-amber">
                                  Has scan
                                </span>
                              )}
                              <span className="kpi-card__sub">
                                {stu.qr_value}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {filteredStudents.length > 8 && (
                      <p className="kpi-card__sub">
                        Showing 8 of {filteredStudents.length} students — type to
                        narrow results.
                      </p>
                    )}
                    {pendingStudent && (
                      <div
                        className={`alert-banner ${pendingStudentHasExistingScan ? "alert-amber" : "alert-olive"} review-inline-confirm`}
                        role={pendingStudentHasExistingScan ? "alert" : "status"}
                      >
                        <span>
                          {pendingStudentHasExistingScan
                            ? `${pendingStudent.name} already has a submission in this exam. Assigning will mark both as DUPLICATE_STUDENT.`
                            : `Assign ${pendingStudent.name} (${pendingStudent.section}) to this sheet?`}
                        </span>
                        <div className="review-inline-confirm__actions">
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={isActionDisabled}
                            onClick={() => {
                              const idToAssign = pendingStudent.id;
                              setPendingStudentId(null);
                              handleAssignExistingStudent(idToAssign);
                            }}
                          >
                            Confirm Assign
                          </button>
                          <button
                            type="button"
                            className="btn btn-white btn-sm"
                            disabled={isActionDisabled}
                            onClick={() => setPendingStudentId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Interactive Marked Sheet View (AC-1, AC-13) */}
                  {activeOverlay && (
                    <MarkedSheetView
                      overlay={activeOverlay}
                      imageUrl={imageUrl}
                      imageState={imageState}
                      imageError={imageError}
                      onRetryImage={retryImage}
                      interactive={true}
                      disabled={isActionDisabled}
                      onSelectBubble={handleBubbleOverride}
                      title="Interactive review sheet"
                    />
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
