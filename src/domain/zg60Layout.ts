import rawZg60Layout from "../../layouts/zg60.json";
import type { AnswerChoice, ExamSet } from "@/services/database.types";

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface NormalizedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type CornerMarkSpec = NormalizedRect;

export interface BubbleSpec {
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
}

export interface BlockBubbleSpec {
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
}

export interface Zg60QuestionSpec {
  readonly itemNumber: number;
  readonly bubbles: Readonly<Record<AnswerChoice, BlockBubbleSpec>>;
}

export interface Zg60BlockSpec {
  readonly blockId: string;
  readonly column: 0 | 1 | 2;
  readonly row: 0 | 1 | 2 | 3;
  readonly questionStart: number;
  readonly questionEnd: number;
  readonly cornerMarks: {
    readonly topLeft: Point2D;
    readonly topRight: Point2D;
    readonly bottomRight: Point2D;
    readonly bottomLeft: Point2D;
  };
  readonly canonicalSize: {
    readonly widthPx: number;
    readonly heightPx: number;
  };
  readonly questions: readonly Zg60QuestionSpec[];
}

export interface Zg60Thresholds {
  readonly blankFillMaxRatio: number;
  readonly shadedFillMinRatio: number;
  readonly multiFillSecondMinRatio: number;
  readonly lowConfidenceMarginMin: number;
  readonly minMarkContrast: number;
  readonly jpegTargetMinBytes: number;
  readonly jpegTargetMaxBytes: number;
  readonly jpegQualitySteps: readonly number[];
}

export interface Zg60Layout {
  readonly schemaVersion: 1;
  readonly layoutId: "zg60";
  readonly displayName: string;
  readonly calibrated: boolean;
  readonly calibrationStatus: "placeholder_pending_p4" | "calibrated";
  readonly calibrationNotes: string;
  readonly choices: readonly ["A", "B", "C", "D"];
  readonly sets: readonly ["A", "B", "C", "D"];
  readonly itemCountMax: 60;
  readonly canonicalSize: {
    readonly widthPx: number;
    readonly heightPx: number;
  };
  readonly pageCornerMarks: {
    readonly topLeft: CornerMarkSpec;
    readonly topRight: CornerMarkSpec;
    readonly bottomRight: CornerMarkSpec;
    readonly bottomLeft: CornerMarkSpec;
  };
  readonly headerRegion: NormalizedRect;
  readonly setBoxes: Readonly<Record<ExamSet, BubbleSpec>>;
  readonly qrRegion: NormalizedRect;
  readonly grid: {
    readonly columns: 3;
    readonly blocksPerColumn: 4;
    readonly questionsPerBlock: 5;
    readonly totalBlocks: 12;
    readonly totalQuestions: 60;
  };
  readonly blocks: readonly Zg60BlockSpec[];
  readonly thresholds: Zg60Thresholds;
}

export interface LayoutValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

export const DEFAULT_ZG60_LAYOUT: Zg60Layout =
  rawZg60Layout as unknown as Zg60Layout;

export function validateZg60Layout(
  candidate: unknown,
): LayoutValidationResult {
  const errors: string[] = [];
  if (typeof candidate !== "object" || candidate === null) {
    return { ok: false, errors: ["Layout must be a non-null object."] };
  }
  const obj = candidate as Record<string, unknown>;
  if (obj.schemaVersion !== 1) {
    errors.push("schemaVersion must be 1.");
  }
  if (obj.layoutId !== "zg60") {
    errors.push('layoutId must be "zg60".');
  }
  if (obj.itemCountMax !== 60) {
    errors.push("itemCountMax must be 60.");
  }

  const isUnit = (n: unknown): n is number =>
    typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;
  const isPos = (n: unknown): n is number =>
    typeof n === "number" && Number.isFinite(n) && n > 0;

  const checkRect = (rect: unknown, label: string) => {
    if (typeof rect !== "object" || rect === null) {
      errors.push(`${label} must be an object.`);
      return;
    }
    const r = rect as Record<string, unknown>;
    if (!isUnit(r.x) || !isUnit(r.y) || !isPos(r.width) || !isPos(r.height)) {
      errors.push(`${label} has invalid normalized bounds.`);
      return;
    }
    if (r.x + r.width > 1.0001 || r.y + r.height > 1.0001) {
      errors.push(`${label} exceeds [0..1] page bounds.`);
    }
  };

  const checkPoint = (pt: unknown, label: string) => {
    if (typeof pt !== "object" || pt === null) {
      errors.push(`${label} must be an object.`);
      return;
    }
    const p = pt as Record<string, unknown>;
    if (!isUnit(p.x) || !isUnit(p.y)) {
      errors.push(`${label} must be in [0..1].`);
    }
  };

  const canonicalSize = obj.canonicalSize;
  if (typeof canonicalSize !== "object" || canonicalSize === null) {
    errors.push("canonicalSize is required.");
  } else {
    const cs = canonicalSize as Record<string, unknown>;
    if (!isPos(cs.widthPx) || !isPos(cs.heightPx)) {
      errors.push(
        "canonicalSize.widthPx and canonicalSize.heightPx must be positive finite numbers.",
      );
    }
  }

  const pcm = obj.pageCornerMarks as Record<string, unknown> | undefined;
  if (!pcm || typeof pcm !== "object") {
    errors.push("pageCornerMarks is required.");
  } else {
    for (const key of ["topLeft", "topRight", "bottomRight", "bottomLeft"]) {
      if (!Object.hasOwn(pcm, key)) {
        errors.push(`pageCornerMarks.${key} is missing.`);
      } else {
        checkRect(pcm[key], `pageCornerMarks.${key}`);
      }
    }
  }

  checkRect(obj.headerRegion, "headerRegion");
  checkRect(obj.qrRegion, "qrRegion");

  const setBoxes = obj.setBoxes as Record<string, unknown> | undefined;
  if (!setBoxes || typeof setBoxes !== "object") {
    errors.push("setBoxes is required.");
  } else {
    for (const s of ["A", "B", "C", "D"]) {
      if (!Object.hasOwn(setBoxes, s)) {
        errors.push(`setBoxes.${s} is missing.`);
      } else {
        const bRaw = setBoxes[s];
        if (typeof bRaw !== "object" || bRaw === null) {
          errors.push(`setBoxes.${s} must be a non-null object.`);
        } else {
          const b = bRaw as Record<string, unknown>;
          if (!isUnit(b.cx) || !isUnit(b.cy) || !isPos(b.rx) || !isPos(b.ry)) {
            errors.push(`setBoxes.${s} has invalid bubble geometry.`);
          }
        }
      }
    }
  }

  const blocks = obj.blocks;
  if (!Array.isArray(blocks) || blocks.length !== 12) {
    errors.push("blocks must contain exactly 12 block specs.");
  } else {
    const seenItems = new Set<number>();
    for (let i = 0; i < blocks.length; i += 1) {
      const blkRaw = blocks[i];
      if (typeof blkRaw !== "object" || blkRaw === null) {
        errors.push(`blocks[${i}] must be a non-null object.`);
        continue;
      }
      const blk = blkRaw as Record<string, unknown>;
      const blkCs = blk.canonicalSize;
      if (typeof blkCs !== "object" || blkCs === null) {
        errors.push(`blocks[${i}].canonicalSize is required.`);
      } else {
        const cs = blkCs as Record<string, unknown>;
        if (!isPos(cs.widthPx) || !isPos(cs.heightPx)) {
          errors.push(
            `blocks[${i}].canonicalSize must have positive finite dimensions.`,
          );
        }
      }
      const cm = blk.cornerMarks as Record<string, unknown> | undefined;
      if (!cm || typeof cm !== "object") {
        errors.push(`blocks[${i}].cornerMarks is required.`);
      } else {
        for (const k of ["topLeft", "topRight", "bottomRight", "bottomLeft"]) {
          checkPoint(
            Object.hasOwn(cm, k) ? cm[k] : null,
            `blocks[${i}].cornerMarks.${k}`,
          );
        }
      }
      const qs = blk.questions;
      if (!Array.isArray(qs) || qs.length !== 5) {
        errors.push(`blocks[${i}].questions must contain 5 items.`);
      } else {
        for (let qIdx = 0; qIdx < qs.length; qIdx += 1) {
          const qRaw = qs[qIdx];
          if (typeof qRaw !== "object" || qRaw === null) {
            errors.push(`blocks[${i}].questions[${qIdx}] must be a non-null object.`);
            continue;
          }
          const q = qRaw as Record<string, unknown>;
          const itemNum = q.itemNumber;
          if (
            typeof itemNum !== "number" ||
            !Number.isInteger(itemNum) ||
            itemNum < 1 ||
            itemNum > 60
          ) {
            errors.push(`Invalid itemNumber in blocks[${i}].`);
          } else if (seenItems.has(itemNum)) {
            errors.push(`Duplicate itemNumber ${itemNum}.`);
          } else {
            seenItems.add(itemNum);
          }
          const bubbles = q.bubbles as Record<string, unknown> | undefined;
          if (!bubbles || typeof bubbles !== "object") {
            errors.push(`Question ${String(itemNum)} missing bubbles.`);
          } else {
            for (const c of ["A", "B", "C", "D"]) {
              if (!Object.hasOwn(bubbles, c)) {
                errors.push(`Question ${String(itemNum)} missing choice ${c}.`);
              } else {
                const bbRaw = bubbles[c];
                if (typeof bbRaw !== "object" || bbRaw === null) {
                  errors.push(
                    `Question ${String(itemNum)} choice ${c} must be a non-null object.`,
                  );
                } else {
                  const bb = bbRaw as Record<string, unknown>;
                  if (!isUnit(bb.cx) || !isUnit(bb.cy) || !isPos(bb.r)) {
                    errors.push(
                      `Question ${String(itemNum)} choice ${c} has invalid bubble geometry.`,
                    );
                  }
                }
              }
            }
          }
        }
      }
    }
    if (seenItems.size !== 60) {
      errors.push(`Expected 60 unique questions, found ${seenItems.size}.`);
    }
  }

  const thresholds = obj.thresholds;
  if (typeof thresholds !== "object" || thresholds === null) {
    errors.push("thresholds is required.");
  } else {
    const th = thresholds as Record<string, unknown>;
    for (const key of [
      "blankFillMaxRatio",
      "shadedFillMinRatio",
      "multiFillSecondMinRatio",
      "lowConfidenceMarginMin",
      "minMarkContrast",
    ]) {
      if (!isUnit(Object.hasOwn(th, key) ? th[key] : undefined)) {
        errors.push(`thresholds.${key} must be a finite number in [0..1].`);
      }
    }
    if (!isPos(th.jpegTargetMinBytes) || !isPos(th.jpegTargetMaxBytes)) {
      errors.push(
        "thresholds.jpegTargetMinBytes and jpegTargetMaxBytes must be positive finite numbers.",
      );
    }
    if (
      !Array.isArray(th.jpegQualitySteps) ||
      th.jpegQualitySteps.length === 0 ||
      !th.jpegQualitySteps.every((step) => isUnit(step) && step > 0)
    ) {
      errors.push(
        "thresholds.jpegQualitySteps must be a non-empty array of numbers in (0..1].",
      );
    }
  }

  return { ok: errors.length === 0, errors };
}
