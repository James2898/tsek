import {
  useEffect,
  useMemo,
  useRef,
  type MouseEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { XIcon } from "@/components/Icons";
import { MarkedSheetView } from "@/components/MarkedSheetView";
import {
  formatScorePct,
  formatUtcTimestampLabel,
} from "@/domain/examViewHelpers";
import {
  computeMarkedSheetOverlayModel,
  getSubmissionDisplayFilename,
} from "@/domain/markedSheetOverlay";
import { DEFAULT_ZG60_LAYOUT } from "@/domain/zg60Layout";
import { useAuth } from "@/hooks/useAuth";
import { useModalKeyboardGuard } from "@/hooks/useModalKeyboardGuard";
import { useWarpedSheetImage } from "@/hooks/useWarpedSheetImage";
import type { DeviceMode } from "@/lib/deviceMode";
import type {
  AnswerKeyRow,
  ExamRow,
  StudentRow,
  SubmissionRow,
} from "@/services/database.types";
import type { SubmissionsService } from "@/services/submissionsService";

export interface MarkedSheetDrawerProps {
  readonly open: boolean;
  readonly mode: DeviceMode;
  readonly exam: ExamRow;
  readonly answerKeys: readonly AnswerKeyRow[];
  readonly submission: SubmissionRow | null;
  readonly student: StudentRow | null;
  readonly submissionsService: SubmissionsService;
  readonly modalContainer?: HTMLElement | null;
  readonly triggerRef?: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly onJumpToReview?: (submissionId: string) => void;
}

export function MarkedSheetDrawer({
  open,
  mode,
  exam,
  answerKeys,
  submission,
  student,
  submissionsService,
  modalContainer,
  triggerRef,
  onClose,
  onJumpToReview,
}: MarkedSheetDrawerProps) {
  const isDesktop = mode === "desktop";
  const { isSessionPaused } = useAuth();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);

  const isDrawerOpen = open && submission !== null;

  const { imageUrl, imageState, imageError, retry } = useWarpedSheetImage({
    submissionId: submission?.id ?? null,
    warpedImagePath: submission?.warped_image_path ?? null,
    submissionsService,
    enabled: isDrawerOpen,
  });

  const overlay = useMemo(() => {
    if (!submission) {
      return null;
    }
    return computeMarkedSheetOverlayModel({
      layout: DEFAULT_ZG60_LAYOUT,
      itemCount: exam.item_count,
      answers: submission.answers,
      set: submission.set,
      answerKeys,
      status: submission.status,
      flags: submission.flags,
    });
  }, [answerKeys, exam.item_count, submission]);

  // BUG-007: Gate both useModalKeyboardGuard and idle capture-phase keydown on !isSessionPaused
  useModalKeyboardGuard(
    isDrawerOpen && imageState === "loading" && !isSessionPaused,
    dialogRef,
  );

  useEffect(() => {
    if (
      !isDrawerOpen ||
      imageState === "loading" ||
      isSessionPaused ||
      typeof window === "undefined"
    ) {
      return;
    }

    const handleIdleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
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
  }, [imageState, isDrawerOpen, isSessionPaused, onClose]);

  // BUG-008: Move initial focus on open, and restore trigger focus AFTER inert clears on close
  useEffect(() => {
    if (isDrawerOpen && !wasOpenRef.current) {
      wasOpenRef.current = true;
      closeButtonRef.current?.focus();
    } else if (!isDrawerOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      triggerRef?.current?.focus();
    }
  }, [isDrawerOpen, triggerRef]);

  if (!isDrawerOpen || !submission || !overlay) {
    return null;
  }

  const handleBackdropClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) {
      onClose();
    }
  };

  const timestampSource = submission.exif_captured_at ?? submission.created_at;
  const displayFilename = getSubmissionDisplayFilename(submission);
  const statusPillClass =
    submission.status === "ok" || submission.status === "resolved"
      ? "pill-olive"
      : submission.status === "flagged"
        ? "pill-amber"
        : "pill-danger";

  const drawerNode = (
    <div
      className="overlay-backdrop"
      onClick={handleBackdropClick}
      data-marked-sheet-drawer-backdrop=""
    >
      <div
        ref={dialogRef}
        className="modal-panel marked-sheet-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="marked-sheet-drawer-title"
      >
        <div className="marked-sheet-drawer__head">
          <div>
            <h2 id="marked-sheet-drawer-title" className="modal-panel__title">
              {student ? student.name : "Unmatched Student"}
            </h2>
            <p className="modal-panel__desc">
              {student
                ? `${student.section} · QR: ${student.qr_value}`
                : "No student matched to this scan"}
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="btn btn-white btn-sm"
            aria-label="Close marked sheet inspector"
            onClick={onClose}
          >
            <XIcon size={15} />
            Close
          </button>
        </div>

        <div className="marked-sheet-drawer__meta">
          <span className={`pill ${statusPillClass}`}>{submission.status}</span>
          <span className="pill pill-sand">
            Set {submission.set ?? "Unassigned"}
          </span>
          <span className="pill pill-slate">
            {submission.status === "rejected"
              ? "—"
              : `${submission.score_raw} / ${exam.item_count} (${formatScorePct(submission.score_pct)})`}
          </span>
          <span className="pill pill-slate">
            {formatUtcTimestampLabel(timestampSource)}
          </span>
          {displayFilename && (
            <span className="pill pill-slate" title={displayFilename}>
              {displayFilename}
            </span>
          )}
        </div>

        {submission.flags.length > 0 && (
          <div className="marked-sheet-drawer__flags" aria-label="Active flags">
            {submission.flags.map((flag) => (
              <span key={flag} className="pill pill-amber">
                {flag}
              </span>
            ))}
          </div>
        )}

        {isDesktop &&
          submission.status === "flagged" &&
          onJumpToReview && (
            <div className="alert-banner alert-amber">
              <span>This sheet has flagged items pending review.</span>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onJumpToReview(submission.id)}
              >
                Open in Review Queue
              </button>
            </div>
          )}

        {!isDesktop && (
          <p className="phase-hint-text">
            Mobile read-only view. Editing and review queue actions require a
            desktop browser.
          </p>
        )}

        <MarkedSheetView
          overlay={overlay}
          imageUrl={imageUrl}
          imageState={imageState}
          imageError={imageError}
          onRetryImage={retry}
          interactive={false}
          title={`Marked sheet for ${student?.name ?? "unmatched student"}`}
        />

        <div className="marked-sheet-drawer__breakdown">
          <h3 className="exams-card__title">Item Breakdown</h3>
          <div className="marked-sheet-items-grid">
            {overlay.items.map((item) => {
              const badgeClass =
                item.state === "correct"
                  ? "pill-olive"
                  : item.state === "wrong" || item.state === "blank"
                    ? "pill-danger"
                    : item.state === "multi"
                      ? "pill-amber"
                      : "pill-slate";
              return (
                <div
                  key={item.itemNumber}
                  className="marked-sheet-item-chip"
                >
                  <span className="marked-sheet-item-chip__num">
                    #{item.itemNumber}
                  </span>
                  <span>
                    {item.studentChoices.length > 0
                      ? item.studentChoices.join("")
                      : "—"}
                    {item.correctChoice ? ` / ${item.correctChoice}` : ""}
                  </span>
                  <span className={`pill ${badgeClass}`}>{item.state}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(drawerNode, modalContainer ?? document.body);
}
