import {
  ITEM_FLAG_CODES,
  SHEET_FLAG_CODES,
  detectDuplicates,
  parseItemFlag,
  scoreSubmission,
  type AnswerKeySlice,
  type DuplicateCandidate,
  type ScoringResult,
} from "@/domain/scoring";
import type { Zg60Layout } from "@/domain/zg60Layout";
import {
  MAX_ITEM_COUNT,
  MIN_ITEM_COUNT,
  type AnswerChoice,
  type ExamSet,
  type StudentRow,
  type SubmissionRow,
  type SubmissionStatus,
} from "@/services/database.types";
import { isAnswerChoice, isExamSet } from "@/services/schemaValidators";

export const MARKED_SHEET_CHOICES: readonly AnswerChoice[] = [
  "A",
  "B",
  "C",
  "D",
];

export interface OverlayColorSpec {
  readonly hex: string;
  readonly rgb01: readonly [number, number, number];
}

/**
 * Shared zero-DOM visual style constants consumed by BOTH `MarkedSheetView.tsx`
 * and `src/workers/pdf.worker.ts` so screen overlays and exported PDFs stay identical.
 */
export const MARKED_SHEET_OVERLAY_STYLES = Object.freeze({
  minRadiusPx: 8,
  watermarkText: "NEEDS REVIEW",
  watermarkAngleDeg: 32,
  watermarkFontSizePx: 112,
  watermarkColor: Object.freeze<OverlayColorSpec>({
    hex: "#b85e00",
    rgb01: [184 / 255, 94 / 255, 0],
  }),
  watermarkOpacity: 0.16,
  correctFill: Object.freeze({
    fillColor: Object.freeze<OverlayColorSpec>({
      hex: "#58771e",
      rgb01: [88 / 255, 119 / 255, 30 / 255],
    }),
    fillOpacity: 0.34,
    strokeColor: Object.freeze<OverlayColorSpec>({
      hex: "#476117",
      rgb01: [71 / 255, 97 / 255, 23 / 255],
    }),
    strokeWidthPx: 3.5,
  }),
  wrongMark: Object.freeze({
    fillColor: Object.freeze<OverlayColorSpec>({
      hex: "#c0392b",
      rgb01: [192 / 255, 57 / 255, 43 / 255],
    }),
    fillOpacity: 0.28,
    strokeColor: Object.freeze<OverlayColorSpec>({
      hex: "#c0392b",
      rgb01: [192 / 255, 57 / 255, 43 / 255],
    }),
    strokeWidthPx: 3.5,
    crossFactor: 0.55,
    crossStrokeWidthPx: 3.2,
  }),
  keyOutline: Object.freeze({
    strokeColor: Object.freeze<OverlayColorSpec>({
      hex: "#476117",
      rgb01: [71 / 255, 97 / 255, 23 / 255],
    }),
    strokeWidthPx: 3.5,
    radiusOffsetPx: 2,
  }),
  blankKeyRing: Object.freeze({
    strokeColor: Object.freeze<OverlayColorSpec>({
      hex: "#c0392b",
      rgb01: [192 / 255, 57 / 255, 43 / 255],
    }),
    strokeWidthPx: 3.5,
    radiusOffsetPx: 2,
  }),
  multiAmber: Object.freeze({
    fillColor: Object.freeze<OverlayColorSpec>({
      hex: "#b85e00",
      rgb01: [184 / 255, 94 / 255, 0],
    }),
    fillOpacity: 0.24,
    strokeColor: Object.freeze<OverlayColorSpec>({
      hex: "#b85e00",
      rgb01: [184 / 255, 94 / 255, 0],
    }),
    strokeWidthPx: 3.5,
    keyRingStrokeColor: Object.freeze<OverlayColorSpec>({
      hex: "#476117",
      rgb01: [71 / 255, 97 / 255, 23 / 255],
    }),
    keyRingStrokeWidthPx: 2.5,
    keyRingRadiusOffsetPx: 4,
  }),
  detectedUngraded: Object.freeze({
    fillColor: Object.freeze<OverlayColorSpec>({
      hex: "#1b3644",
      rgb01: [27 / 255, 54 / 255, 68 / 255],
    }),
    fillOpacity: 0.22,
    strokeColor: Object.freeze<OverlayColorSpec>({
      hex: "#1b3644",
      rgb01: [27 / 255, 54 / 255, 68 / 255],
    }),
    strokeWidthPx: 3,
  }),
  lowConfidenceBorder: Object.freeze({
    strokeColor: Object.freeze<OverlayColorSpec>({
      hex: "#b85e00",
      rgb01: [184 / 255, 94 / 255, 0],
    }),
    strokeWidthPx: 3.5,
    dashArrayPx: Object.freeze([6, 4] as const),
    radiusOffsetPx: 5,
  }),
  blankLabel: Object.freeze({
    text: "BLANK",
    color: Object.freeze<OverlayColorSpec>({
      hex: "#c0392b",
      rgb01: [192 / 255, 57 / 255, 43 / 255],
    }),
    fontSizePx: 13,
    offsetLeftPx: 46,
    offsetDownPx: 4,
    minLeftPx: 4,
  }),
});

export type MarkedItemState =
  | "correct"
  | "wrong"
  | "blank"
  | "multi"
  | "ungraded";

export type BubbleVisualRole =
  | "correct_fill"
  | "wrong_mark"
  | "key_outline"
  | "blank_key_ring"
  | "multi_amber"
  | "detected_ungraded"
  | "neutral";

export interface ProjectedBubbleGeometry {
  readonly choice: AnswerChoice;
  readonly pageCx: number;
  readonly pageCy: number;
  readonly pageRx: number;
  readonly pageRy: number;
  readonly cxPx: number;
  readonly cyPx: number;
  readonly rxPx: number;
  readonly ryPx: number;
}

export interface ProjectedQuestionGeometry {
  readonly itemNumber: number;
  readonly bubbles: Readonly<Record<AnswerChoice, ProjectedBubbleGeometry>>;
}

export interface MarkedBubbleOverlay extends ProjectedBubbleGeometry {
  readonly visualRole: BubbleVisualRole;
  readonly isStudentFilled: boolean;
  readonly isKeyChoice: boolean;
  readonly isLowConfidenceBorder: boolean;
}

export interface MarkedItemOverlay {
  readonly itemNumber: number;
  readonly state: MarkedItemState;
  readonly studentChoices: readonly AnswerChoice[];
  readonly correctChoice: AnswerChoice | null;
  readonly isLowConfidence: boolean;
  readonly bubbles: readonly MarkedBubbleOverlay[];
}

export interface MarkedSheetOverlayModel {
  readonly canonicalSize: {
    readonly widthPx: number;
    readonly heightPx: number;
  };
  readonly itemCount: number;
  readonly hasValidKey: boolean;
  readonly showNeedsReviewWatermark: boolean;
  readonly items: readonly MarkedItemOverlay[];
}

export interface MarkedSheetOverlayInput {
  readonly layout: Zg60Layout;
  readonly itemCount: number;
  readonly answers: readonly string[];
  readonly set: ExamSet | string | null;
  readonly answerKeys: readonly AnswerKeySlice[];
  readonly status: SubmissionStatus;
  readonly flags: readonly string[];
}

/**
 * Pure zero-DOM projector mapping block-local [0..1] bubble coords in `zg60.json`
 * through `block.cornerMarks` into page-normalized [0..1] and canonical pixel coordinates.
 * Reusable by both `MarkedSheetView` (P5.1/P5.2) and `pdf.worker.ts` (P5.3).
 */
export function projectZg60BubbleGeometry(
  layout: Zg60Layout,
  itemCount: number,
): readonly ProjectedQuestionGeometry[] {
  const clampedCount = Math.max(
    0,
    Math.min(MAX_ITEM_COUNT, Math.floor(itemCount)),
  );
  if (clampedCount === 0) {
    return [];
  }

  const { widthPx, heightPx } = layout.canonicalSize;
  const projected: ProjectedQuestionGeometry[] = [];

  for (const block of layout.blocks) {
    const bx0 = block.cornerMarks.topLeft.x;
    const by0 = block.cornerMarks.topLeft.y;
    const bw = block.cornerMarks.topRight.x - bx0;
    const bh = block.cornerMarks.bottomLeft.y - by0;

    for (const q of block.questions) {
      if (q.itemNumber < MIN_ITEM_COUNT || q.itemNumber > clampedCount) {
        continue;
      }

      const projectChoice = (choice: AnswerChoice): ProjectedBubbleGeometry => {
        const bubble = q.bubbles[choice];
        const pageCx = bx0 + bubble.cx * bw;
        const pageCy = by0 + bubble.cy * bh;
        const pageRx = bubble.r * bw;
        const pageRy = bubble.r * bh;
        return {
          choice,
          pageCx,
          pageCy,
          pageRx,
          pageRy,
          cxPx: pageCx * widthPx,
          cyPx: pageCy * heightPx,
          rxPx: pageRx * widthPx,
          ryPx: pageRy * heightPx,
        };
      };

      projected.push({
        itemNumber: q.itemNumber,
        bubbles: {
          A: projectChoice("A"),
          B: projectChoice("B"),
          C: projectChoice("C"),
          D: projectChoice("D"),
        },
      });
    }
  }

  projected.sort((a, b) => a.itemNumber - b.itemNumber);
  return projected;
}

function parseFilledChoices(rawAnswer: string | undefined): AnswerChoice[] {
  if (typeof rawAnswer !== "string") {
    return [];
  }
  const trimmed = rawAnswer.trim().toUpperCase();
  if (trimmed.length === 0) {
    return [];
  }
  const found = new Set<AnswerChoice>();
  for (const ch of trimmed) {
    if (isAnswerChoice(ch)) {
      found.add(ch);
    }
  }
  return MARKED_SHEET_CHOICES.filter((c) => found.has(c));
}

/**
 * Pure zero-DOM overlay state computer shared across Results Drawer, Review Queue,
 * Duplicate Side-by-Side Resolver, and future P5.3 PDF export.
 */
export function computeMarkedSheetOverlayModel(
  input: MarkedSheetOverlayInput,
): MarkedSheetOverlayModel {
  const clampedCount = Math.max(
    0,
    Math.min(MAX_ITEM_COUNT, Math.floor(input.itemCount)),
  );
  const geometry = projectZg60BubbleGeometry(input.layout, clampedCount);

  const keyBySet = new Map<ExamSet, AnswerKeySlice>();
  for (const key of input.answerKeys) {
    keyBySet.set(key.set, key);
  }

  const hasInvalidSetFlag = input.flags.includes(SHEET_FLAG_CODES.INVALID_SET);
  const activeKey =
    !hasInvalidSetFlag && isExamSet(input.set)
      ? (keyBySet.get(input.set) ?? null)
      : null;
  const hasValidKey =
    activeKey !== null && activeKey.answers.length >= clampedCount;

  const lowConfItems = new Set<number>();
  for (const flag of input.flags) {
    const parsed = parseItemFlag(flag);
    if (parsed && parsed.code === ITEM_FLAG_CODES.LOW_CONFIDENCE) {
      lowConfItems.add(parsed.itemNumber);
    }
  }

  const items: MarkedItemOverlay[] = geometry.map((q) => {
    const rawAnswer = input.answers[q.itemNumber - 1];
    const studentChoices = parseFilledChoices(rawAnswer);
    const studentSet = new Set<AnswerChoice>(studentChoices);
    const isLowConfidence = lowConfItems.has(q.itemNumber);

    const rawKeyChoice =
      hasValidKey && activeKey ? activeKey.answers[q.itemNumber - 1] : null;
    const correctChoice: AnswerChoice | null = isAnswerChoice(rawKeyChoice)
      ? rawKeyChoice
      : null;

    let state: MarkedItemState;
    if (!hasValidKey || correctChoice === null) {
      state = "ungraded";
    } else if (studentChoices.length === 0) {
      state = "blank";
    } else if (studentChoices.length >= 2) {
      state = "multi";
    } else if (studentChoices[0] === correctChoice) {
      state = "correct";
    } else {
      state = "wrong";
    }

    const bubbles: MarkedBubbleOverlay[] = MARKED_SHEET_CHOICES.map(
      (choice) => {
        const geom = q.bubbles[choice];
        const isStudentFilled = studentSet.has(choice);
        const isKeyChoice = correctChoice === choice;

        let visualRole: BubbleVisualRole = "neutral";
        if (state === "ungraded") {
          visualRole = isStudentFilled ? "detected_ungraded" : "neutral";
        } else if (state === "correct") {
          visualRole = isStudentFilled ? "correct_fill" : "neutral";
        } else if (state === "wrong") {
          if (isStudentFilled) {
            visualRole = "wrong_mark";
          } else if (isKeyChoice) {
            visualRole = "key_outline";
          }
        } else if (state === "blank") {
          visualRole = isKeyChoice ? "blank_key_ring" : "neutral";
        } else if (state === "multi") {
          if (isStudentFilled) {
            visualRole = "multi_amber";
          } else if (isKeyChoice) {
            visualRole = "key_outline";
          }
        }

        const isLowConfidenceBorder =
          isLowConfidence &&
          (isStudentFilled || (studentChoices.length === 0 && isKeyChoice));

        return {
          ...geom,
          visualRole,
          isStudentFilled,
          isKeyChoice,
          isLowConfidenceBorder,
        };
      },
    );

    return {
      itemNumber: q.itemNumber,
      state,
      studentChoices,
      correctChoice,
      isLowConfidence,
      bubbles,
    };
  });

  return {
    canonicalSize: {
      widthPx: input.layout.canonicalSize.widthPx,
      heightPx: input.layout.canonicalSize.heightPx,
    },
    itemCount: clampedCount,
    hasValidKey,
    showNeedsReviewWatermark: input.status === "flagged",
    items,
  };
}

/**
 * AM-2: Phase 5 status promotion rule (keeps scoring.ts backwards-compatible with P3/P4).
 */
export function resolveP5SubmissionStatus(
  prevStatus: SubmissionStatus,
  nextFlags: readonly string[],
): SubmissionStatus {
  if (prevStatus === "rejected") {
    return "rejected";
  }
  if (nextFlags.length > 0) {
    return "flagged";
  }
  if (prevStatus === "flagged" || prevStatus === "resolved") {
    return "resolved";
  }
  return "ok";
}

export interface PlannedReviewPatch {
  readonly set: ExamSet | null;
  readonly answers: readonly string[];
  readonly score_raw: number;
  readonly score_pct: number;
  readonly flags: readonly string[];
  readonly status: SubmissionStatus;
}

/**
 * AC-13: Explicitly sets/confirms `nextAnswers[itemNumber - 1] = choice` (never toggles to blank),
 * clears that item's bubble flags, recalculates score/flags, and promotes flagged -> resolved.
 */
export function planBubbleOverride(input: {
  readonly submission: SubmissionRow;
  readonly itemCount: number;
  readonly answerKeys: readonly AnswerKeySlice[];
  readonly itemNumber: number;
  readonly choice: AnswerChoice;
}): ScoringResult<PlannedReviewPatch> {
  const { submission, itemCount, answerKeys, itemNumber, choice } = input;
  const nextAnswers = [...submission.answers];
  if (itemNumber >= 1 && itemNumber <= nextAnswers.length) {
    nextAnswers[itemNumber - 1] = choice;
  }

  // Strip all item-level flags for the overridden item, preserve remaining flags
  const remainingFlags: string[] = [];
  const remainingLowConfItems: number[] = [];
  for (const flag of submission.flags) {
    const parsed = parseItemFlag(flag);
    if (parsed && parsed.itemNumber === itemNumber) {
      continue;
    }
    remainingFlags.push(flag);
    if (
      parsed &&
      parsed.code === ITEM_FLAG_CODES.LOW_CONFIDENCE &&
      parsed.itemNumber <= itemCount
    ) {
      remainingLowConfItems.push(parsed.itemNumber);
    }
  }

  const scored = scoreSubmission({
    itemCount,
    answers: nextAnswers,
    set: submission.set,
    answerKeys,
    status: submission.status,
    existingFlags: remainingFlags,
    perBubbleConfidence: submission.per_bubble_confidence,
    lowConfidenceItems: remainingLowConfItems,
  });

  if (!scored.ok) {
    return scored;
  }

  return {
    ok: true,
    data: {
      set: scored.data.resolvedSet,
      answers: scored.data.answers,
      score_raw: scored.data.score_raw,
      score_pct: scored.data.score_pct,
      flags: scored.data.flags,
      status: resolveP5SubmissionStatus(submission.status, scored.data.flags),
    },
  };
}

/**
 * AC-16: Assigns `nextSet`, clears `INVALID_SET`, recalculates score/flags preserving
 * manual answers, `LOW_CONFIDENCE:<N>` (N <= itemCount), and unrelated sheet-level flags.
 */
export function planSetOverride(input: {
  readonly submission: SubmissionRow;
  readonly itemCount: number;
  readonly answerKeys: readonly AnswerKeySlice[];
  readonly nextSet: ExamSet;
}): ScoringResult<PlannedReviewPatch> {
  const { submission, itemCount, answerKeys, nextSet } = input;
  const remainingFlags: string[] = [];
  const remainingLowConfItems: number[] = [];

  for (const flag of submission.flags) {
    if (flag === SHEET_FLAG_CODES.INVALID_SET) {
      continue;
    }
    remainingFlags.push(flag);
    const parsed = parseItemFlag(flag);
    if (
      parsed &&
      parsed.code === ITEM_FLAG_CODES.LOW_CONFIDENCE &&
      parsed.itemNumber <= itemCount
    ) {
      remainingLowConfItems.push(parsed.itemNumber);
    }
  }

  const scored = scoreSubmission({
    itemCount,
    answers: submission.answers,
    set: nextSet,
    answerKeys,
    status: submission.status,
    existingFlags: remainingFlags,
    perBubbleConfidence: submission.per_bubble_confidence,
    lowConfidenceItems: remainingLowConfItems,
  });

  if (!scored.ok) {
    return scored;
  }

  return {
    ok: true,
    data: {
      set: scored.data.resolvedSet,
      answers: scored.data.answers,
      score_raw: scored.data.score_raw,
      score_pct: scored.data.score_pct,
      flags: scored.data.flags,
      status: resolveP5SubmissionStatus(submission.status, scored.data.flags),
    },
  };
}

export interface StudentAssignmentPlan {
  readonly targetPatch: {
    readonly student_id: string;
    readonly flags: readonly string[];
    readonly status: SubmissionStatus;
  };
  readonly siblingUpdates: readonly {
    readonly id: string;
    readonly flags: readonly string[];
    readonly status: SubmissionStatus;
  }[];
}

/**
 * AC-14 / AC-15: Clears QR_UNREADABLE / QR_NO_MATCH on target submission, runs detectDuplicates()
 * across all non-rejected exam submissions, and plans canonical { flags, status } updates
 * for both target and affected siblings (applying AM-2 flagged -> resolved promotion).
 */
export function planStudentAssignment(input: {
  readonly targetSubmission: SubmissionRow;
  readonly nextStudentId: string;
  readonly allExamSubmissions: readonly DuplicateCandidate[];
}): StudentAssignmentPlan {
  const { targetSubmission, nextStudentId, allExamSubmissions } = input;

  const cleanedTargetFlags = targetSubmission.flags.filter(
    (f) =>
      f !== SHEET_FLAG_CODES.QR_UNREADABLE &&
      f !== SHEET_FLAG_CODES.QR_NO_MATCH,
  );

  const prevStatusById = new Map<string, SubmissionStatus>();
  for (const sub of allExamSubmissions) {
    prevStatusById.set(sub.id, sub.status);
  }
  prevStatusById.set(targetSubmission.id, targetSubmission.status);

  const simulated: DuplicateCandidate[] = allExamSubmissions.map((sub) => {
    if (sub.id === targetSubmission.id) {
      return {
        ...sub,
        student_id: nextStudentId,
        flags: cleanedTargetFlags,
      };
    }
    return sub;
  });

  if (!simulated.some((s) => s.id === targetSubmission.id)) {
    simulated.push({
      id: targetSubmission.id,
      exam_id: targetSubmission.exam_id,
      student_id: nextStudentId,
      status: targetSubmission.status,
      flags: cleanedTargetFlags,
      exif_captured_at: targetSubmission.exif_captured_at,
      created_at: targetSubmission.created_at,
    });
  }

  const dupResult = detectDuplicates(simulated);
  const dupUpdateById = new Map(dupResult.updates.map((u) => [u.id, u]));

  const targetDupUpdate = dupUpdateById.get(targetSubmission.id);
  const finalTargetFlags = targetDupUpdate
    ? targetDupUpdate.flags
    : cleanedTargetFlags;
  const finalTargetStatus = resolveP5SubmissionStatus(
    targetSubmission.status,
    finalTargetFlags,
  );

  const siblingUpdates: {
    readonly id: string;
    readonly flags: readonly string[];
    readonly status: SubmissionStatus;
  }[] = [];

  for (const upd of dupResult.updates) {
    if (upd.id === targetSubmission.id) {
      continue;
    }
    const prevStatus = prevStatusById.get(upd.id) ?? upd.status;
    siblingUpdates.push({
      id: upd.id,
      flags: [...upd.flags],
      status: resolveP5SubmissionStatus(prevStatus, upd.flags),
    });
  }

  return {
    targetPatch: {
      student_id: nextStudentId,
      flags: [...finalTargetFlags],
      status: finalTargetStatus,
    },
    siblingUpdates,
  };
}

export type ReviewQueueFilter =
  | "all"
  | "unmatched_qr"
  | "duplicate"
  | "bubble_issue"
  | "ambiguous_set"
  | "rejected";

export function matchesReviewFilter(
  sub: Pick<SubmissionRow, "status" | "flags">,
  filter: ReviewQueueFilter,
): boolean {
  if (filter === "all") {
    return sub.status === "flagged" || sub.status === "rejected";
  }
  if (filter === "rejected") {
    return sub.status === "rejected";
  }
  if (sub.status !== "flagged") {
    return false;
  }
  if (filter === "unmatched_qr") {
    return (
      sub.flags.includes(SHEET_FLAG_CODES.QR_UNREADABLE) ||
      sub.flags.includes(SHEET_FLAG_CODES.QR_NO_MATCH)
    );
  }
  if (filter === "duplicate") {
    return sub.flags.includes(SHEET_FLAG_CODES.DUPLICATE_STUDENT);
  }
  if (filter === "bubble_issue") {
    return sub.flags.some((f) => parseItemFlag(f) !== null);
  }
  if (filter === "ambiguous_set") {
    return sub.flags.includes(SHEET_FLAG_CODES.INVALID_SET);
  }
  return false;
}

export function computeReviewFilterCounts(
  submissions: readonly Pick<SubmissionRow, "status" | "flags">[],
): Readonly<Record<ReviewQueueFilter, number>> {
  const counts: Record<ReviewQueueFilter, number> = {
    all: 0,
    unmatched_qr: 0,
    duplicate: 0,
    bubble_issue: 0,
    ambiguous_set: 0,
    rejected: 0,
  };

  for (const sub of submissions) {
    if (matchesReviewFilter(sub, "all")) counts.all += 1;
    if (matchesReviewFilter(sub, "unmatched_qr")) counts.unmatched_qr += 1;
    if (matchesReviewFilter(sub, "duplicate")) counts.duplicate += 1;
    if (matchesReviewFilter(sub, "bubble_issue")) counts.bubble_issue += 1;
    if (matchesReviewFilter(sub, "ambiguous_set")) counts.ambiguous_set += 1;
    if (matchesReviewFilter(sub, "rejected")) counts.rejected += 1;
  }

  return counts;
}

/**
 * AC-7: Returns roster students with ZERO non-rejected submissions (status !== "rejected")
 * in the exam — including students whose only submission(s) are status === "rejected".
 */
export function computeAbsentStudents(
  students: readonly StudentRow[],
  submissions: readonly Pick<SubmissionRow, "student_id" | "status">[],
): readonly StudentRow[] {
  const presentStudentIds = new Set<string>();
  for (const sub of submissions) {
    if (sub.status !== "rejected" && sub.student_id) {
      presentStudentIds.add(sub.student_id);
    }
  }
  return students.filter((stu) => !presentStudentIds.has(stu.id));
}

/**
 * Returns the original uploaded filename when recorded, falling back to the
 * Storage object basename from `warped_image_path`, or `null` when neither exists.
 */
export function getSubmissionDisplayFilename(submission: {
  readonly source_filename?: string | null;
  readonly warped_image_path?: string | null;
}): string | null {
  const source = submission.source_filename?.trim();
  if (source) {
    return source;
  }
  const path = submission.warped_image_path?.trim();
  if (!path) {
    return null;
  }
  const lastSlash = path.lastIndexOf("/");
  const base = lastSlash >= 0 ? path.slice(lastSlash + 1).trim() : path;
  return base.length > 0 ? base : null;
}
