import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { AnswerKeyImportModal } from "@/components/AnswerKeyImportModal";
import { ArrowLeftIcon, PlusIcon, UploadIcon } from "@/components/Icons";
import { PausedDbBanner } from "@/components/PausedDbBanner";
import type { ParsedAnswerKeyEntry } from "@/domain/answerKeyImport";
import {
  ANSWER_CHOICES,
  EMPTY_ANSWER_KEYS,
  EMPTY_SUBMISSIONS,
  EXAM_SETS,
  GRID_COLUMNS,
  buildDraftMapFromKeys,
  createEmptyDraftSlots,
  findMissingItemsInDraft,
  type DraftAnswerSlot,
} from "@/domain/examViewHelpers";
import {
  rescoreForAnswerKeyEdit,
  rescoreForItemCountChange,
  validateExamDomainFields,
  type AnswerKeySlice,
  type SubmissionRescorePatch,
} from "@/domain/scoring";
import { useAuth } from "@/hooks/useAuth";
import { useModalKeyboardGuard } from "@/hooks/useModalKeyboardGuard";
import type { DeviceMode } from "@/lib/deviceMode";
import { navigateTo } from "@/lib/router";
import {
  MAX_ITEM_COUNT,
  MIN_ITEM_COUNT,
  type AnswerChoice,
  type AnswerKeyRow,
  type ExamRow,
  type ExamSet,
  type SubmissionRow,
} from "@/services/database.types";
import type {
  ExamsService,
  RescoreBatchResult,
} from "@/services/examsService";
import "@/components/ExamsScreens.css";

export interface AnswerKeyEditorScreenProps {
  readonly examId: string;
  readonly mode: DeviceMode;
  readonly examsService: ExamsService;
  readonly modalContainer?: HTMLElement | null;
  readonly onConfirmModalOpenChange?: (open: boolean) => void;
  readonly onImportModalOpenChange?: (open: boolean) => void;
}

type EditorLoadStatus =
  | "loading"
  | "ready"
  | "not_found"
  | "paused_db"
  | "error";

interface PendingRescoreContext {
  readonly mode: "key_edit" | "item_count_change";
  readonly patches: readonly SubmissionRescorePatch[];
}

const EMPTY_NUMBERS: readonly number[] = [];

function applyRescorePatchesToSubmissions(
  prev: readonly SubmissionRow[],
  mode: "key_edit" | "item_count_change",
  patches: readonly SubmissionRescorePatch[],
): readonly SubmissionRow[] {
  const patchById = new Map<string, SubmissionRescorePatch>();
  for (const patch of patches) {
    if (patch.changed) {
      patchById.set(patch.id, patch);
    }
  }
  if (patchById.size === 0) {
    return prev;
  }
  return prev.map((sub) => {
    const patch = patchById.get(sub.id);
    if (!patch) {
      return sub;
    }
    return mode === "key_edit"
      ? { ...sub, score_raw: patch.score_raw, score_pct: patch.score_pct }
      : {
          ...sub,
          score_raw: patch.score_raw,
          score_pct: patch.score_pct,
          flags: [...patch.flags],
          status: patch.status,
        };
  });
}

interface AnswerKeyGridProps {
  readonly activeSet: ExamSet;
  readonly slots: readonly DraftAnswerSlot[];
  readonly itemCount: number;
  readonly readOnly: boolean;
  readonly missingSet: ReadonlySet<number>;
  readonly onSelectChoice: (itemNumber: number, choice: AnswerChoice) => void;
}

function AnswerKeyGrid({
  activeSet,
  slots,
  itemCount,
  readOnly,
  missingSet,
  onSelectChoice,
}: AnswerKeyGridProps) {
  return (
    <div
      className="answer-key-grid"
      role="region"
      aria-label={`Set ${activeSet} answer key 60-item grid`}
    >
      {GRID_COLUMNS.map((blocks, colIdx) => (
        <div key={colIdx} className="answer-key-column">
          {blocks.map((block, blockIdx) => (
            <div key={blockIdx} className="answer-key-block">
              {block.map((itemNumber) => {
                const isInactive = itemNumber > itemCount;
                const isDisabled = readOnly || isInactive;
                const selected = slots[itemNumber - 1] ?? "";
                const isMissing = !isInactive && missingSet.has(itemNumber);

                return (
                  <div
                    key={itemNumber}
                    className={`answer-key-row${isInactive ? " answer-key-row--inactive" : ""}${isMissing ? " answer-key-row--missing" : ""}`}
                    data-question-number={itemNumber}
                    data-inactive={isInactive ? "true" : "false"}
                  >
                    <span className="answer-key-row__num">{itemNumber}</span>
                    <div className="answer-key-bubbles">
                      {ANSWER_CHOICES.map((choice) => {
                        const isSelected = selected === choice;
                        return (
                          <button
                            key={choice}
                            type="button"
                            className={`bubble-btn${isSelected ? " bubble-btn--selected" : ""}`}
                            aria-label={`Question ${itemNumber} choice ${choice}`}
                            aria-pressed={isSelected}
                            disabled={isDisabled}
                            aria-disabled={isDisabled ? "true" : undefined}
                            onClick={() => onSelectChoice(itemNumber, choice)}
                          >
                            {choice}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

interface ItemCountConfirmModalProps {
  readonly open: boolean;
  readonly oldItemCount: number;
  readonly newItemCount: number;
  readonly submissionCount: number;
  readonly isSaving: boolean;
  readonly isSessionPaused: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

function ItemCountConfirmModal({
  open,
  oldItemCount,
  newItemCount,
  submissionCount,
  isSaving,
  isSessionPaused,
  onCancel,
  onConfirm,
}: ItemCountConfirmModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open) {
      cancelBtnRef.current?.focus();
    }
  }, [open]);

  // BUG-007: Gate both useModalKeyboardGuard and idle capture-phase keydown on !isSessionPaused
  useModalKeyboardGuard(open && isSaving && !isSessionPaused, dialogRef);

  useEffect(() => {
    if (!open || isSaving || isSessionPaused || typeof window === "undefined") {
      return;
    }

    const handleIdleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onCancel();
        return;
      }

      const targetNode = event.target;
      const isInsideDialog =
        dialogRef.current !== null &&
        targetNode instanceof Node &&
        dialogRef.current.contains(targetNode);

      if (!isInsideDialog) {
        event.stopImmediatePropagation();
        if (event.ctrlKey || event.metaKey || event.altKey) {
          event.preventDefault();
        }
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey) {
        event.stopImmediatePropagation();
      }
    };

    window.addEventListener("keydown", handleIdleKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", handleIdleKeyDown, {
        capture: true,
      });
    };
  }, [open, isSaving, isSessionPaused, onCancel]);

  if (!open) {
    return null;
  }

  const isDecrease = newItemCount < oldItemCount;
  const handleBackdropClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && !isSaving) {
      onCancel();
    }
  };

  return (
    <div className="overlay-backdrop center" onClick={handleBackdropClick}>
      <div
        ref={dialogRef}
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="item-count-confirm-title"
        tabIndex={-1}
      >
        <h2 id="item-count-confirm-title" className="modal-panel__title">
          Confirm Item Count Change &amp; Rescore
        </h2>

        <p className="modal-panel__desc">
          You are changing this exam from{" "}
          <strong>
            {oldItemCount} → {newItemCount} items
          </strong>
          . This will rescore{" "}
          <strong>
            {submissionCount} existing{" "}
            {submissionCount === 1 ? "submission" : "submissions"}
          </strong>{" "}
          across all configured sets from their stored 60 raw readings.
        </p>

        <div className="alert-banner alert-amber">
          <span>
            {isDecrease
              ? `Decreasing to ${newItemCount} items will ignore bubbles above Q${newItemCount} and remove item flags above Q${newItemCount}. Stored 60 raw readings remain preserved.`
              : `Increasing to ${newItemCount} items will activate Q${oldItemCount + 1}–Q${newItemCount} and evaluate them from each submission's stored 60 raw readings.`}
          </span>
        </div>

        <div className="modal-panel__actions-row">
          <button
            ref={cancelBtnRef}
            type="button"
            className="btn btn-white"
            disabled={isSaving}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={isSaving || isSessionPaused}
            onClick={onConfirm}
          >
            {isSaving ? "Rescoring…" : "Confirm & Rescore"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function AnswerKeyEditorScreen({
  examId,
  mode,
  examsService,
  modalContainer,
  onConfirmModalOpenChange,
  onImportModalOpenChange,
}: AnswerKeyEditorScreenProps) {
  const isDesktop = mode === "desktop";
  const { isSessionPaused, reportAuthError } = useAuth();

  const [exam, setExam] = useState<ExamRow | null>(null);
  const [persistedKeys, setPersistedKeys] =
    useState<readonly AnswerKeyRow[]>(EMPTY_ANSWER_KEYS);
  const [submissions, setSubmissions] =
    useState<readonly SubmissionRow[]>(EMPTY_SUBMISSIONS);
  const [loadStatus, setLoadStatus] = useState<EditorLoadStatus>("loading");
  const [isRetryingLoad, setIsRetryingLoad] = useState(false);
  const [loadErrorMessage, setLoadErrorMessage] = useState<string | null>(null);

  // Local draft state
  const [draftTitle, setDraftTitle] = useState("");
  const [draftSubject, setDraftSubject] = useState("");
  const [draftItemCountRaw, setDraftItemCountRaw] = useState("60");
  const [activeSet, setActiveSet] = useState<ExamSet>("A");
  const [draftKeys, setDraftKeys] = useState<Map<ExamSet, DraftAnswerSlot[]>>(
    () => new Map(),
  );

  const [validationError, setValidationError] = useState<string | null>(null);
  const [missingBySet, setMissingBySet] = useState<
    ReadonlyMap<ExamSet, readonly number[]>
  >(() => new Map());
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savePausedDb, setSavePausedDb] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Partial rescore recovery state (AC-22)
  const [rescoreWarning, setRescoreWarning] = useState<string | null>(null);
  const [pendingRescore, setPendingRescore] =
    useState<PendingRescoreContext | null>(null);
  const [isRetryingRescore, setIsRetryingRescore] = useState(false);

  // Item-count confirmation modal state (BUG-006 / BUG-008)
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const wasConfirmModalOpenRef = useRef(false);
  const saveButtonRef = useRef<HTMLButtonElement | null>(null);

  // Strict-template Answer Key Import modal state (AC-25..AC-28, BUG-006 / BUG-008)
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const wasImportModalOpenRef = useRef(false);
  const importKeyButtonRef = useRef<HTMLButtonElement | null>(null);

  const loadAttemptIdRef = useRef(0);
  const saveAttemptIdRef = useRef(0);
  const saveInFlightRef = useRef(false);
  const isMountedRef = useRef(true);

  const hydrateFromSnapshot = useCallback(
    (
      nextExam: ExamRow,
      nextKeys: readonly AnswerKeyRow[],
      nextSubs: readonly SubmissionRow[],
    ) => {
      setExam(nextExam);
      setPersistedKeys(nextKeys);
      setSubmissions(nextSubs);
      setDraftTitle(nextExam.title);
      setDraftSubject(nextExam.subject);
      setDraftItemCountRaw(String(nextExam.item_count));

      const nextDraftMap = buildDraftMapFromKeys(nextKeys);
      // On desktop, if exam has 0 keys, activate Set A immediately for authoring
      if (isDesktop && nextDraftMap.size === 0) {
        nextDraftMap.set("A", createEmptyDraftSlots());
      }
      setDraftKeys(nextDraftMap);
      const firstConfigured = nextKeys[0]?.set ?? "A";
      setActiveSet(firstConfigured);
      setValidationError(null);
      setMissingBySet(new Map());
    },
    [isDesktop],
  );

  const loadEditorData = useCallback(
    async (options?: { readonly isRetry?: boolean }) => {
      const attemptId = ++loadAttemptIdRef.current;
      if (options?.isRetry) {
        setIsRetryingLoad(true);
      } else {
        setLoadStatus("loading");
        setLoadErrorMessage(null);
      }

      const res = await examsService.getExamDetail(examId);

      if (!isMountedRef.current || attemptId !== loadAttemptIdRef.current) {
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
          setLoadErrorMessage(res.error.userMessage);
          return;
        }
        if (res.error.code === "NOT_FOUND") {
          setLoadStatus("not_found");
          setLoadErrorMessage(res.error.userMessage);
          return;
        }
        setLoadStatus("error");
        setLoadErrorMessage(res.error.userMessage);
        return;
      }

      hydrateFromSnapshot(
        res.data.exam,
        res.data.answerKeys,
        res.data.submissions,
      );
      setLoadStatus("ready");
      setLoadErrorMessage(null);
    },
    [examId, examsService, hydrateFromSnapshot, reportAuthError],
  );

  useEffect(() => {
    isMountedRef.current = true;
    void loadEditorData();
    return () => {
      isMountedRef.current = false;
      saveInFlightRef.current = false;
      onConfirmModalOpenChange?.(false);
      onImportModalOpenChange?.(false);
    };
  }, [loadEditorData, onConfirmModalOpenChange, onImportModalOpenChange]);

  // BUG-008: Restore trigger focus AFTER inert attribute clears on parent wrapper
  useEffect(() => {
    if (wasConfirmModalOpenRef.current && !isConfirmModalOpen) {
      saveButtonRef.current?.focus();
    }
    wasConfirmModalOpenRef.current = isConfirmModalOpen;
  }, [isConfirmModalOpen]);

  // BUG-008: Restore Import Key trigger focus AFTER inert attribute clears on parent wrapper
  useEffect(() => {
    if (wasImportModalOpenRef.current && !isImportModalOpen) {
      importKeyButtonRef.current?.focus();
    }
    wasImportModalOpenRef.current = isImportModalOpen;
  }, [isImportModalOpen]);

  const closeConfirmModal = useCallback(() => {
    onConfirmModalOpenChange?.(false);
    setIsConfirmModalOpen(false);
  }, [onConfirmModalOpenChange]);

  const openConfirmModal = useCallback(() => {
    onConfirmModalOpenChange?.(true);
    setIsConfirmModalOpen(true);
  }, [onConfirmModalOpenChange]);

  const closeImportModal = useCallback(() => {
    onImportModalOpenChange?.(false);
    setIsImportModalOpen(false);
  }, [onImportModalOpenChange]);

  const openImportModal = useCallback(() => {
    if (!isDesktop || isSaving || isSessionPaused) {
      return;
    }
    onImportModalOpenChange?.(true);
    setIsImportModalOpen(true);
  }, [isDesktop, isSaving, isSessionPaused, onImportModalOpenChange]);

  const handleApplyImport = useCallback(
    (targetSet: ExamSet, entries: readonly ParsedAnswerKeyEntry[]) => {
      if (!isDesktop || isSaving || isSessionPaused) {
        return;
      }
      setDraftKeys((prev) => {
        const next = new Map(prev);
        const existing = next.get(targetSet) ?? createEmptyDraftSlots();
        const copy = [...existing];
        for (const entry of entries) {
          copy[entry.itemNumber - 1] = entry.choice;
        }
        next.set(targetSet, copy);
        return next;
      });
      setActiveSet(targetSet);
      setValidationError(null);
      setMissingBySet((prev) => {
        if (!prev.has(targetSet)) return prev;
        const next = new Map(prev);
        next.delete(targetSet);
        return next;
      });
      setStatusNotice(
        `Imported ${entries.length} ${entries.length === 1 ? "answer" : "answers"} into Set ${targetSet} draft. Click Save Changes to persist.`,
      );
      closeImportModal();
    },
    [closeImportModal, isDesktop, isSaving, isSessionPaused],
  );

  const parsedItemCount = useMemo(() => {
    const n = Number(draftItemCountRaw);
    if (
      Number.isInteger(n) &&
      n >= MIN_ITEM_COUNT &&
      n <= MAX_ITEM_COUNT
    ) {
      return n;
    }
    return exam?.item_count ?? MAX_ITEM_COUNT;
  }, [draftItemCountRaw, exam?.item_count]);

  const isItemCountValidInput = useMemo(() => {
    const n = Number(draftItemCountRaw);
    return (
      draftItemCountRaw.trim().length > 0 &&
      Number.isInteger(n) &&
      n >= MIN_ITEM_COUNT &&
      n <= MAX_ITEM_COUNT
    );
  }, [draftItemCountRaw]);

  const submissionCountBySet = useMemo(() => {
    const counts = new Map<ExamSet, number>();
    for (const sub of submissions) {
      if (sub.set && sub.status !== "rejected") {
        counts.set(sub.set, (counts.get(sub.set) ?? 0) + 1);
      }
    }
    return counts;
  }, [submissions]);

  const hasUnsavedChanges = useMemo(() => {
    if (!exam) return false;
    if (draftTitle.trim() !== exam.title) return true;
    if (draftSubject.trim() !== exam.subject) return true;
    if (!isItemCountValidInput || parsedItemCount !== exam.item_count) {
      return true;
    }

    const persistedMap = new Map<ExamSet, readonly AnswerChoice[]>();
    for (const k of persistedKeys) {
      persistedMap.set(k.set, k.answers);
    }

    if (draftKeys.size !== persistedMap.size) return true;

    for (const [set, slots] of draftKeys.entries()) {
      const persisted = persistedMap.get(set);
      if (!persisted) return true;
      for (let i = 0; i < parsedItemCount; i += 1) {
        if (slots[i] !== persisted[i]) {
          return true;
        }
      }
    }

    return false;
  }, [
    draftKeys,
    draftSubject,
    draftTitle,
    exam,
    isItemCountValidInput,
    parsedItemCount,
    persistedKeys,
  ]);

  const handleSelectChoice = useCallback(
    (itemNumber: number, choice: AnswerChoice) => {
      if (!isDesktop || isSaving || isSessionPaused) {
        return;
      }
      setDraftKeys((prev) => {
        const next = new Map(prev);
        const existing = next.get(activeSet) ?? createEmptyDraftSlots();
        const copy = [...existing];
        copy[itemNumber - 1] = choice;
        next.set(activeSet, copy);
        return next;
      });
      setValidationError(null);
      setStatusNotice(null);
    },
    [activeSet, isDesktop, isSaving, isSessionPaused],
  );

  const handleActivateSet = useCallback(
    (set: ExamSet) => {
      if (!isDesktop || isSaving || isSessionPaused) {
        return;
      }
      setDraftKeys((prev) => {
        if (prev.has(set)) return prev;
        const next = new Map(prev);
        next.set(set, createEmptyDraftSlots());
        return next;
      });
      setActiveSet(set);
      setValidationError(null);
    },
    [isDesktop, isSaving, isSessionPaused],
  );

  const validateAllBeforeSave = useCallback(():
    | {
        readonly ok: true;
        readonly title: string;
        readonly subject: string;
        readonly itemCount: number;
        readonly keySlices: readonly AnswerKeySlice[];
      }
    | { readonly ok: false } => {
    if (!isItemCountValidInput) {
      setValidationError(
        `Item count must be an integer between ${MIN_ITEM_COUNT} and ${MAX_ITEM_COUNT}.`,
      );
      return { ok: false };
    }

    const domainCheck = validateExamDomainFields({
      title: draftTitle,
      subject: draftSubject,
      layout: "zg60",
      item_count: parsedItemCount,
    });
    if (!domainCheck.ok) {
      setValidationError(domainCheck.error.message);
      return { ok: false };
    }

    const missingMap = new Map<ExamSet, number[]>();
    const keySlices: AnswerKeySlice[] = [];

    for (const set of EXAM_SETS) {
      const slots = draftKeys.get(set);
      if (!slots) continue;
      const missing = findMissingItemsInDraft(slots, parsedItemCount);
      if (missing.length > 0) {
        missingMap.set(set, missing);
      } else {
        keySlices.push({
          set,
          answers: slots.slice(0, parsedItemCount) as AnswerChoice[],
        });
      }
    }

    setMissingBySet(missingMap);

    if (missingMap.size > 0) {
      const details = Array.from(missingMap.entries())
        .map(([s, nums]) => `Set ${s}: Q${nums.join(", Q")}`)
        .join(" · ");
      setValidationError(
        `Complete all active items (1–${parsedItemCount}) before saving. Missing — ${details}`,
      );
      return { ok: false };
    }

    setValidationError(null);
    return {
      ok: true,
      title: domainCheck.data.title,
      subject: domainCheck.data.subject,
      itemCount: domainCheck.data.item_count,
      keySlices,
    };
  }, [
    draftKeys,
    draftSubject,
    draftTitle,
    isItemCountValidInput,
    parsedItemCount,
  ]);

  const handleRescoreBatchOutcome = useCallback(
    (
      batchResult: RescoreBatchResult,
      context: PendingRescoreContext,
    ) => {
      if (batchResult.abortedReason === "AUTH_REQUIRED" && batchResult.error) {
        reportAuthError(batchResult.error.rawError);
      }

      if (batchResult.status === "success") {
        setRescoreWarning(null);
        setPendingRescore(null);
        const count = batchResult.updatedCount;
        setStatusNotice(
          count > 0
            ? `Saved changes. ${count} ${count === 1 ? "submission" : "submissions"} rescored.`
            : "Saved changes.",
        );
        return;
      }

      setPendingRescore(context);
      setRescoreWarning(
        `Exam/keys saved, but rescoring did not complete (${batchResult.updatedCount} updated, ${batchResult.failed.length} failed, ${batchResult.notAttemptedCount} not attempted). Stored scores may be out of date — click Retry Rescore.`,
      );
    },
    [reportAuthError],
  );

  const executeSave = useCallback(async () => {
    if (!exam || saveInFlightRef.current || isSessionPaused) {
      return;
    }

    const validated = validateAllBeforeSave();
    if (!validated.ok) {
      closeConfirmModal();
      return;
    }

    saveInFlightRef.current = true;
    setIsSaving(true);
    setSaveError(null);
    setStatusNotice(null);
    const attemptId = ++saveAttemptIdRef.current;

    const itemCountChanged = validated.itemCount !== exam.item_count;
    const metaChanged =
      validated.title !== exam.title ||
      validated.subject !== exam.subject ||
      itemCountChanged;

    let updatedExam: ExamRow = exam;

    if (metaChanged) {
      const updateRes = await examsService.updateExam(exam.id, {
        title: validated.title,
        subject: validated.subject,
        item_count: validated.itemCount,
      });

      if (!isMountedRef.current || attemptId !== saveAttemptIdRef.current) {
        return;
      }

      if (!updateRes.ok) {
        saveInFlightRef.current = false;
        setIsSaving(false);
        closeConfirmModal();
        if (updateRes.error.code === "AUTH_REQUIRED") {
          setSavePausedDb(false);
          reportAuthError(updateRes.error.rawError);
          return;
        }
        if (updateRes.error.code === "PAUSED_OR_UNREACHABLE") {
          setSavePausedDb(true);
          return;
        }
        setSavePausedDb(false);
        setSaveError(updateRes.error.userMessage);
        return;
      }
      updatedExam = updateRes.data;
    }

    // Determine which answer keys changed (or all if item_count changed)
    const persistedBySet = new Map<ExamSet, readonly AnswerChoice[]>();
    for (const k of persistedKeys) {
      persistedBySet.set(k.set, k.answers);
    }

    const keysToUpsert: AnswerKeySlice[] = [];
    for (const slice of validated.keySlices) {
      const prev = persistedBySet.get(slice.set);
      const isDifferent =
        itemCountChanged ||
        !prev ||
        prev.length !== slice.answers.length ||
        slice.answers.some((ans, idx) => prev[idx] !== ans);
      if (isDifferent) {
        keysToUpsert.push(slice);
      }
    }

    let nextPersistedKeys: readonly AnswerKeyRow[] = persistedKeys;

    if (keysToUpsert.length > 0) {
      const upsertRes = await examsService.upsertAnswerKeys(
        exam.id,
        validated.itemCount,
        keysToUpsert,
      );

      if (!isMountedRef.current || attemptId !== saveAttemptIdRef.current) {
        return;
      }

      if (!upsertRes.ok) {
        saveInFlightRef.current = false;
        setIsSaving(false);
        closeConfirmModal();
        const prefixedMessage = metaChanged
          ? `Exam details were saved, but saving answer keys failed: ${upsertRes.error.userMessage}`
          : upsertRes.error.userMessage;
        if (upsertRes.error.code === "AUTH_REQUIRED") {
          setSavePausedDb(false);
          if (metaChanged) {
            setSaveError(prefixedMessage);
          }
          reportAuthError(upsertRes.error.rawError);
          return;
        }
        if (upsertRes.error.code === "PAUSED_OR_UNREACHABLE") {
          setSavePausedDb(true);
          if (metaChanged) {
            setSaveError(prefixedMessage);
          }
          return;
        }
        setSavePausedDb(false);
        setSaveError(prefixedMessage);
        return;
      }

      const mergedMap = new Map<ExamSet, AnswerKeyRow>(
        persistedKeys.map((k) => [k.set, k]),
      );
      for (const savedRow of upsertRes.data) {
        mergedMap.set(savedRow.set, savedRow);
      }
      nextPersistedKeys = EXAM_SETS.map((s) => mergedMap.get(s)).filter(
        (r): r is AnswerKeyRow => r !== undefined,
      );
    }

    // Commit exam + key state locally before rescoring
    setSavePausedDb(false);
    setExam(updatedExam);
    setPersistedKeys(nextPersistedKeys);
    closeConfirmModal();

    // Auto-rescore existing submissions if applicable
    if (submissions.length > 0 && (itemCountChanged || keysToUpsert.length > 0)) {
      let patches: SubmissionRescorePatch[] = [];
      const rescoreMode: "key_edit" | "item_count_change" = itemCountChanged
        ? "item_count_change"
        : "key_edit";
      let planErrorMessage: string | null = null;

      if (itemCountChanged) {
        const plan = rescoreForItemCountChange({
          examId: exam.id,
          newItemCount: validated.itemCount,
          answerKeys: validated.keySlices,
          submissions,
        });
        if (!plan.ok) {
          planErrorMessage = plan.error.message;
        } else {
          patches = [...plan.data.all];
        }
      } else {
        for (const editedKey of keysToUpsert) {
          const plan = rescoreForAnswerKeyEdit({
            examId: exam.id,
            itemCount: validated.itemCount,
            editedKey,
            submissions,
          });
          if (!plan.ok) {
            planErrorMessage = plan.error.message;
            break;
          }
          patches.push(...plan.data.all);
        }
      }

      if (planErrorMessage !== null) {
        saveInFlightRef.current = false;
        setIsSaving(false);
        setPendingRescore(null);
        setStatusNotice(null);
        setRescoreWarning(
          `Exam/keys saved, but scores could not be recalculated: ${planErrorMessage}`,
        );
        return;
      }

      const batchResult = await examsService.rescoreSubmissions(
        exam.id,
        rescoreMode,
        patches,
      );

      if (!isMountedRef.current || attemptId !== saveAttemptIdRef.current) {
        return;
      }

      saveInFlightRef.current = false;
      setIsSaving(false);

      handleRescoreBatchOutcome(batchResult, {
        mode: rescoreMode,
        patches,
      });

      // Apply committed patches optimistically, then refresh from DB
      if (batchResult.status === "success") {
        setSubmissions((prev) =>
          applyRescorePatchesToSubmissions(prev, rescoreMode, patches),
        );
        const refreshed = await examsService.getExamDetail(exam.id);
        if (!isMountedRef.current || attemptId !== saveAttemptIdRef.current) {
          return;
        }
        if (refreshed.ok) {
          setSubmissions(refreshed.data.submissions);
        } else if (refreshed.error.code === "AUTH_REQUIRED") {
          reportAuthError(refreshed.error.rawError);
        } else {
          setSaveError(
            `Changes were saved and rescored, but refreshing the latest submissions failed: ${refreshed.error.userMessage}`,
          );
        }
      }
      return;
    }

    saveInFlightRef.current = false;
    setIsSaving(false);
    setRescoreWarning(null);
    setPendingRescore(null);
    setStatusNotice("Saved changes.");
  }, [
    closeConfirmModal,
    exam,
    examsService,
    handleRescoreBatchOutcome,
    isSessionPaused,
    persistedKeys,
    reportAuthError,
    submissions,
    validateAllBeforeSave,
  ]);

  const handleSaveClick = useCallback(() => {
    if (!exam || saveInFlightRef.current || isSaving || isSessionPaused) {
      return;
    }
    const validated = validateAllBeforeSave();
    if (!validated.ok) {
      return;
    }
    if (validated.itemCount !== exam.item_count && submissions.length > 0) {
      openConfirmModal();
      return;
    }
    void executeSave();
  }, [
    exam,
    executeSave,
    isSaving,
    isSessionPaused,
    openConfirmModal,
    submissions.length,
    validateAllBeforeSave,
  ]);

  const handleRetryRescore = useCallback(async () => {
    if (
      !exam ||
      !pendingRescore ||
      saveInFlightRef.current ||
      isRetryingRescore ||
      isSessionPaused
    ) {
      return;
    }
    saveInFlightRef.current = true;
    setIsRetryingRescore(true);
    setSaveError(null);
    const attemptId = ++saveAttemptIdRef.current;

    const batchResult = await examsService.rescoreSubmissions(
      exam.id,
      pendingRescore.mode,
      pendingRescore.patches,
    );

    if (!isMountedRef.current || attemptId !== saveAttemptIdRef.current) {
      return;
    }

    saveInFlightRef.current = false;
    setIsRetryingRescore(false);
    handleRescoreBatchOutcome(batchResult, pendingRescore);

    if (batchResult.status === "success") {
      setSubmissions((prev) =>
        applyRescorePatchesToSubmissions(
          prev,
          pendingRescore.mode,
          pendingRescore.patches,
        ),
      );
      const refreshed = await examsService.getExamDetail(exam.id);
      if (!isMountedRef.current || attemptId !== saveAttemptIdRef.current) {
        return;
      }
      if (refreshed.ok) {
        setSubmissions(refreshed.data.submissions);
      } else if (refreshed.error.code === "AUTH_REQUIRED") {
        reportAuthError(refreshed.error.rawError);
      } else {
        setSaveError(
          `Rescore succeeded, but refreshing the latest submissions failed: ${refreshed.error.userMessage}`,
        );
      }
    }
  }, [
    exam,
    examsService,
    handleRescoreBatchOutcome,
    isRetryingRescore,
    isSessionPaused,
    pendingRescore,
    reportAuthError,
  ]);

  const activeSlots = useMemo(
    () => draftKeys.get(activeSet) ?? createEmptyDraftSlots(),
    [activeSet, draftKeys],
  );
  const isActiveSetConfigured = draftKeys.has(activeSet);
  const activeMissingSet = useMemo(
    () => new Set<number>(missingBySet.get(activeSet) ?? EMPTY_NUMBERS),
    [activeSet, missingBySet],
  );

  // Early render returns ONLY after all hooks are unconditionally declared (SEED-002)
  if (loadStatus === "loading") {
    return (
      <section className="glass-card exams-card" role="status">
        Loading answer key editor…
      </section>
    );
  }

  if (loadStatus === "paused_db") {
    return (
      <section className="glass-card exams-card">
        <PausedDbBanner
          isRetrying={isRetryingLoad}
          onRetry={() => void loadEditorData({ isRetry: true })}
        />
      </section>
    );
  }

  if (loadStatus === "not_found" || exam === null) {
    return (
      <section className="glass-card exams-card">
        <h2 className="exams-card__title">Exam Not Found</h2>
        <p className="exams-card__sub">
          {loadErrorMessage ?? "The requested exam could not be found."}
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
          <span>{loadErrorMessage ?? "Unable to load answer keys."}</span>
          <button
            type="button"
            className="btn btn-white btn-sm"
            disabled={isRetryingLoad}
            onClick={() => void loadEditorData({ isRetry: true })}
          >
            {isRetryingLoad ? "Retrying…" : "Retry"}
          </button>
        </div>
      </section>
    );
  }

  const modalNode = (
    <>
      <ItemCountConfirmModal
        open={isConfirmModalOpen}
        oldItemCount={exam.item_count}
        newItemCount={parsedItemCount}
        submissionCount={submissions.length}
        isSaving={isSaving}
        isSessionPaused={isSessionPaused}
        onCancel={closeConfirmModal}
        onConfirm={() => void executeSave()}
      />
      <AnswerKeyImportModal
        open={isImportModalOpen}
        activeSet={activeSet}
        itemCount={parsedItemCount}
        draftKeys={draftKeys}
        isSessionPaused={isSessionPaused}
        onClose={closeImportModal}
        onApplyImport={handleApplyImport}
      />
    </>
  );

  return (
    <div className="exams-stack">
      <div className="exams-card__header">
        <button
          type="button"
          className="btn btn-white btn-sm"
          onClick={() => navigateTo(`/exams/${exam.id}`)}
        >
          <ArrowLeftIcon size={15} />
          Back to Exam
        </button>

        {isDesktop && hasUnsavedChanges && (
          <span className="pill pill-amber" role="status">
            Unsaved changes
          </span>
        )}
      </div>

      {!isDesktop && (
        <div className="alert-banner alert-amber" role="status">
          <span>
            Editing answer keys is available on desktop browsers. Showing
            read-only answer keys below.
          </span>
        </div>
      )}

      {savePausedDb && (
        <PausedDbBanner
          isRetrying={isSaving}
          onRetry={() => {
            void executeSave();
          }}
        />
      )}

      {rescoreWarning && (
        <div className="alert-banner alert-danger" role="alert">
          <span>{rescoreWarning}</span>
          {pendingRescore !== null && (
            <button
              type="button"
              className="btn btn-white btn-sm"
              disabled={isRetryingRescore || isSessionPaused}
              onClick={() => void handleRetryRescore()}
            >
              {isRetryingRescore ? "Retrying…" : "Retry Rescore"}
            </button>
          )}
        </div>
      )}

      {saveError && (
        <div className="alert-banner alert-danger" role="alert">
          <span>{saveError}</span>
        </div>
      )}

      {validationError && (
        <div className="alert-banner alert-danger" role="alert">
          <span>{validationError}</span>
        </div>
      )}

      {statusNotice && (
        <div className="alert-banner alert-olive" role="status">
          <span>{statusNotice}</span>
        </div>
      )}

      {/* Exam Metadata Section */}
      <section className="glass-card exams-card">
        <div className="exams-card__header">
          <div>
            <h2 className="exams-card__title">
              {isDesktop ? "Exam & Answer Key Editor" : exam.title}
            </h2>
            <p className="exams-card__sub">
              Active items: <strong>1–{parsedItemCount}</strong> of 60 · Layout{" "}
              <strong>{exam.layout}</strong>
            </p>
          </div>
        </div>

        <div className="key-editor-meta-grid">
          <div className="field">
            <label htmlFor="key-editor-title">Exam Title</label>
            <input
              id="key-editor-title"
              type="text"
              className="input"
              value={draftTitle}
              readOnly={!isDesktop}
              disabled={!isDesktop || isSaving || isSessionPaused}
              onChange={(e) => setDraftTitle(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="key-editor-subject">Subject</label>
            <input
              id="key-editor-subject"
              type="text"
              className="input"
              value={draftSubject}
              readOnly={!isDesktop}
              disabled={!isDesktop || isSaving || isSessionPaused}
              onChange={(e) => setDraftSubject(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="key-editor-item-count">Item Count (1–60)</label>
            <input
              id="key-editor-item-count"
              type="number"
              min={MIN_ITEM_COUNT}
              max={MAX_ITEM_COUNT}
              step={1}
              className="input"
              value={draftItemCountRaw}
              readOnly={!isDesktop}
              disabled={!isDesktop || isSaving || isSessionPaused}
              onChange={(e) => {
                setDraftItemCountRaw(e.target.value);
                setValidationError(null);
              }}
            />
          </div>

          <div className="field">
            <label htmlFor="key-editor-layout">Layout</label>
            <input
              id="key-editor-layout"
              type="text"
              className="input"
              value={exam.layout}
              readOnly
              aria-readonly="true"
            />
          </div>
        </div>
      </section>

      {/* Sets A-D Tabs + Shared 60-Item Grid */}
      <section className="glass-card exams-card">
        <div className="set-tabs-bar">
          <div className="set-tabs" role="tablist" aria-label="Answer key sets">
            {EXAM_SETS.map((set) => {
              const isConfigured = draftKeys.has(set);
              const subCount = submissionCountBySet.get(set) ?? 0;
              const isSelected = activeSet === set;
              return (
                <button
                  key={set}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`set-tab-btn${isSelected ? " set-tab-btn--active" : ""}`}
                  onClick={() => setActiveSet(set)}
                >
                  <span>Set {set}</span>
                  <span className="pill pill-slate">
                    {isConfigured ? `${subCount} sheets` : "Unconfigured"}
                  </span>
                </button>
              );
            })}
          </div>

          {isDesktop && (
            <div className="set-tabs-bar__actions">
              <button
                ref={importKeyButtonRef}
                type="button"
                className="btn btn-white btn-sm"
                disabled={isSaving || isSessionPaused}
                onClick={openImportModal}
              >
                <UploadIcon size={14} />
                Import Key
              </button>
              {!isActiveSetConfigured && (
                <button
                  type="button"
                  className="btn btn-amber btn-sm"
                  disabled={isSaving || isSessionPaused}
                  onClick={() => handleActivateSet(activeSet)}
                >
                  <PlusIcon size={14} />
                  Add Set {activeSet} Key
                </button>
              )}
            </div>
          )}
        </div>

        {!isActiveSetConfigured ? (
          <div className="exams-empty">
            <span>
              Set {activeSet} is not configured for this exam.
              {isDesktop
                ? ` Click "Add Set ${activeSet} Key" to author its answers.`
                : ""}
            </span>
          </div>
        ) : (
          <AnswerKeyGrid
            activeSet={activeSet}
            slots={activeSlots}
            itemCount={parsedItemCount}
            readOnly={!isDesktop || isSaving || isSessionPaused}
            missingSet={activeMissingSet}
            onSelectChoice={handleSelectChoice}
          />
        )}

        {isDesktop && (
          <div className="key-editor-footer">
            <span className="exams-card__sub">
              Questions {parsedItemCount + 1 <= 60 ? `${parsedItemCount + 1}–60 are dimmed and ignored during scoring.` : "1–60 are all active."}
            </span>
            <button
              ref={saveButtonRef}
              type="button"
              className="btn btn-primary"
              disabled={isSaving || isSessionPaused}
              onClick={handleSaveClick}
            >
              {isSaving ? "Saving…" : "Save Changes"}
            </button>
          </div>
        )}
      </section>

      {modalContainer ? createPortal(modalNode, modalContainer) : modalNode}
    </div>
  );
}
