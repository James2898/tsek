import {
  MAX_ITEM_COUNT,
  MIN_ITEM_COUNT,
  RAW_SUBMISSION_ANSWER_COUNT,
  type AnswerChoice,
  type ExamLayout,
  type ExamSet,
  type Json,
  type SubmissionRow,
  type SubmissionStatus,
} from "@/services/database.types";
import {
  isAnswerChoice,
  isExamLayout,
  isExamSet,
} from "@/services/schemaValidators";
import {
  compareUtcTimestamps,
  isValidUtcTimestamp,
} from "@/services/timestamps";

export const ITEM_FLAG_CODES = {
  BLANK_ITEM: "BLANK_ITEM",
  MULTI_FILL: "MULTI_FILL",
  LOW_CONFIDENCE: "LOW_CONFIDENCE",
} as const;

export const SHEET_FLAG_CODES = {
  INVALID_SET: "INVALID_SET",
  DUPLICATE_STUDENT: "DUPLICATE_STUDENT",
  QR_UNREADABLE: "QR_UNREADABLE",
  QR_NO_MATCH: "QR_NO_MATCH",
  MARKS_NOT_FOUND: "MARKS_NOT_FOUND",
  UNREADABLE_FILE: "UNREADABLE_FILE",
  WORKER_ERROR: "WORKER_ERROR",
} as const;

export const SUBMISSION_FLAG_CODES = {
  ...ITEM_FLAG_CODES,
  ...SHEET_FLAG_CODES,
} as const;

export type ItemFlagCode =
  (typeof ITEM_FLAG_CODES)[keyof typeof ITEM_FLAG_CODES];
export type SheetFlagCode =
  (typeof SHEET_FLAG_CODES)[keyof typeof SHEET_FLAG_CODES];
export type SubmissionFlagCode =
  (typeof SUBMISSION_FLAG_CODES)[keyof typeof SUBMISSION_FLAG_CODES];

export interface ItemFlag {
  readonly itemNumber: number;
  readonly code: ItemFlagCode;
}

export type ScoringErrorCode =
  | "INVALID_ITEM_COUNT"
  | "INVALID_ANSWERS_LENGTH"
  | "INVALID_ANSWER_KEY_LENGTH"
  | "INVALID_ANSWER_KEY_CHOICE"
  | "INVALID_SET"
  | "INVALID_EXAM_TITLE"
  | "INVALID_EXAM_SUBJECT"
  | "INVALID_LAYOUT";

export interface ScoringError {
  readonly code: ScoringErrorCode;
  readonly message: string;
}

export type ScoringResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: ScoringError };

export interface AnswerKeySlice {
  readonly set: ExamSet;
  readonly answers: readonly AnswerChoice[];
}

export interface ScoreSubmissionInput {
  readonly itemCount: number;
  readonly answers: readonly string[];
  readonly set: ExamSet | string | null;
  readonly answerKeys: readonly AnswerKeySlice[];
  readonly status?: SubmissionStatus;
  readonly existingFlags?: readonly string[];
  readonly perBubbleConfidence?: Json;
  readonly lowConfidenceItems?: readonly number[];
  readonly lowConfidenceThreshold?: number;
}

export interface ScoredSubmission {
  readonly resolvedSet: ExamSet | null;
  readonly answers: readonly string[];
  readonly score_raw: number;
  readonly score_pct: number;
  readonly status: SubmissionStatus;
  readonly flags: readonly string[];
  readonly itemFlags: readonly ItemFlag[];
  readonly setAutoAssigned: boolean;
}

export interface DuplicateCandidate {
  readonly id: string;
  readonly exam_id: string;
  readonly student_id: string | null;
  readonly status: SubmissionStatus;
  readonly flags: readonly string[];
  readonly exif_captured_at: string | null;
  readonly created_at: string;
}

export interface DuplicateGroup {
  readonly exam_id: string;
  readonly student_id: string;
  readonly submissionIds: readonly string[];
  readonly preferredSubmissionId: string;
}

export interface DuplicateReconciliationChange {
  readonly id: string;
  readonly flags: readonly string[];
  readonly status: SubmissionStatus;
  readonly addedDuplicateFlag: boolean;
  readonly removedDuplicateFlag: boolean;
  readonly changed: boolean;
}

export interface DuplicateDetectionResult {
  readonly groups: readonly DuplicateGroup[];
  readonly updates: readonly DuplicateReconciliationChange[];
  readonly all: readonly DuplicateReconciliationChange[];
}

export interface SubmissionRescorePatch {
  readonly id: string;
  readonly exam_id: string;
  readonly score_raw: number;
  readonly score_pct: number;
  readonly flags: readonly string[];
  readonly status: SubmissionStatus;
  readonly changed: boolean;
  readonly previousScoreRaw: number;
  readonly previousScorePct: number;
}

export interface RescoreBatchPlan {
  readonly all: readonly SubmissionRescorePatch[];
  readonly changed: readonly SubmissionRescorePatch[];
  readonly skippedRejectedCount: number;
  readonly unchangedCount: number;
}

export interface AnswerKeyEditRescoreInput {
  readonly examId: string;
  readonly itemCount: number;
  readonly editedKey: AnswerKeySlice;
  readonly submissions: readonly SubmissionRow[];
}

export interface ItemCountChangeRescoreInput {
  readonly examId: string;
  readonly newItemCount: number;
  readonly answerKeys: readonly AnswerKeySlice[];
  readonly submissions: readonly SubmissionRow[];
  readonly lowConfidenceThreshold?: number;
}

const ITEM_FLAG_REGEX =
  /^(BLANK_ITEM|MULTI_FILL|LOW_CONFIDENCE):([1-9]|[1-5][0-9]|60)$/;

const SHEET_FLAG_SET: ReadonlySet<string> = new Set<string>(
  Object.values(SHEET_FLAG_CODES),
);

const ITEM_FLAG_PRIORITY: ReadonlyMap<ItemFlagCode, number> = new Map([
  [ITEM_FLAG_CODES.BLANK_ITEM, 0],
  [ITEM_FLAG_CODES.MULTI_FILL, 1],
  [ITEM_FLAG_CODES.LOW_CONFIDENCE, 2],
]);

const VALID_CHOICE_SET: ReadonlySet<string> = new Set<AnswerChoice>([
  "A",
  "B",
  "C",
  "D",
]);

function compareCodePoint(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function isValidItemCount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_ITEM_COUNT &&
    value <= MAX_ITEM_COUNT
  );
}

export function formatItemFlag(code: ItemFlagCode, itemNumber: number): string {
  return `${code}:${itemNumber}`;
}

export function parseItemFlag(flag: string): ItemFlag | null {
  if (typeof flag !== "string") {
    return null;
  }
  const match = ITEM_FLAG_REGEX.exec(flag);
  if (!match) {
    return null;
  }
  const code = match[1] as ItemFlagCode;
  const itemNumber = Number(match[2]);
  return { code, itemNumber };
}

export function computeScorePct(scoreRaw: number, itemCount: number): number {
  if (
    typeof scoreRaw !== "number" ||
    !Number.isFinite(scoreRaw) ||
    !isValidItemCount(itemCount) ||
    scoreRaw <= 0
  ) {
    return 0;
  }
  const clampedRaw = Math.min(scoreRaw, itemCount);
  const rounded = Math.round((clampedRaw / itemCount) * 10000) / 100;
  if (!Number.isFinite(rounded) || rounded <= 0) {
    return 0;
  }
  return Math.min(100, rounded);
}

function canonicalizeFlags(rawFlags: readonly string[]): string[] {
  const seen = new Set<string>();
  const sheetFlags: string[] = [];
  const itemFlags: { readonly raw: string; readonly parsed: ItemFlag }[] = [];
  const unknownFlags: string[] = [];

  for (const flag of rawFlags) {
    if (typeof flag !== "string" || flag.length === 0 || seen.has(flag)) {
      continue;
    }
    seen.add(flag);

    if (SHEET_FLAG_SET.has(flag)) {
      sheetFlags.push(flag);
      continue;
    }
    const parsed = parseItemFlag(flag);
    if (parsed !== null) {
      itemFlags.push({ raw: flag, parsed });
      continue;
    }
    unknownFlags.push(flag);
  }

  sheetFlags.sort(compareCodePoint);
  itemFlags.sort((a, b) => {
    if (a.parsed.itemNumber !== b.parsed.itemNumber) {
      return a.parsed.itemNumber - b.parsed.itemNumber;
    }
    const priA = ITEM_FLAG_PRIORITY.get(a.parsed.code) ?? 99;
    const priB = ITEM_FLAG_PRIORITY.get(b.parsed.code) ?? 99;
    return priA - priB;
  });
  unknownFlags.sort(compareCodePoint);

  return [
    ...sheetFlags,
    ...itemFlags.map((entry) => entry.raw),
    ...unknownFlags,
  ];
}

function flagsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

export function validateExamDomainFields(input: {
  readonly title: string;
  readonly subject: string;
  readonly layout: string;
  readonly item_count: number;
}): ScoringResult<{
  readonly title: string;
  readonly subject: string;
  readonly layout: ExamLayout;
  readonly item_count: number;
}> {
  if (typeof input.title !== "string" || input.title.trim().length === 0) {
    return {
      ok: false,
      error: {
        code: "INVALID_EXAM_TITLE",
        message: "Exam title must not be blank.",
      },
    };
  }
  if (typeof input.subject !== "string" || input.subject.trim().length === 0) {
    return {
      ok: false,
      error: {
        code: "INVALID_EXAM_SUBJECT",
        message: "Subject must not be blank.",
      },
    };
  }
  if (!isExamLayout(input.layout)) {
    return {
      ok: false,
      error: {
        code: "INVALID_LAYOUT",
        message: 'Exam layout must be "zg60".',
      },
    };
  }
  if (!isValidItemCount(input.item_count)) {
    return {
      ok: false,
      error: {
        code: "INVALID_ITEM_COUNT",
        message: `item_count must be an integer between ${MIN_ITEM_COUNT} and ${MAX_ITEM_COUNT}.`,
      },
    };
  }

  return {
    ok: true,
    data: {
      title: input.title.trim(),
      subject: input.subject.trim(),
      layout: input.layout,
      item_count: input.item_count,
    },
  };
}

export function validateAnswerKeyDomain(
  answers: readonly string[],
  itemCount: number,
): ScoringResult<readonly AnswerChoice[]> {
  if (!isValidItemCount(itemCount)) {
    return {
      ok: false,
      error: {
        code: "INVALID_ITEM_COUNT",
        message: `item_count must be an integer between ${MIN_ITEM_COUNT} and ${MAX_ITEM_COUNT}.`,
      },
    };
  }
  if (!Array.isArray(answers) || answers.length !== itemCount) {
    return {
      ok: false,
      error: {
        code: "INVALID_ANSWER_KEY_LENGTH",
        message: `Answer key must contain exactly ${itemCount} answers.`,
      },
    };
  }

  const normalized: AnswerChoice[] = [];
  for (let i = 0; i < answers.length; i += 1) {
    const val = answers[i];
    if (!isAnswerChoice(val)) {
      return {
        ok: false,
        error: {
          code: "INVALID_ANSWER_KEY_CHOICE",
          message: `Question ${i + 1} must be one of A, B, C, or D.`,
        },
      };
    }
    normalized.push(val);
  }

  return { ok: true, data: normalized };
}

type ParsedAnswerReading =
  | { readonly kind: "blank" }
  | { readonly kind: "single"; readonly choice: AnswerChoice }
  | { readonly kind: "multi" }
  | { readonly kind: "invalid" };

function parseAnswerReading(raw: unknown): ParsedAnswerReading {
  if (typeof raw !== "string") {
    return { kind: "invalid" };
  }
  const trimmed = raw.trim().toUpperCase();
  if (trimmed.length === 0) {
    return { kind: "blank" };
  }

  const uniqueChoices = new Set<AnswerChoice>();
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (!VALID_CHOICE_SET.has(ch)) {
      return { kind: "invalid" };
    }
    uniqueChoices.add(ch as AnswerChoice);
  }

  if (uniqueChoices.size === 1) {
    const [only] = uniqueChoices;
    return { kind: "single", choice: only! };
  }
  return { kind: "multi" };
}

function readItemConfidence(
  perBubbleConfidence: Json | undefined,
  itemNumber: number,
): number | null {
  if (
    typeof perBubbleConfidence !== "object" ||
    perBubbleConfidence === null ||
    Array.isArray(perBubbleConfidence)
  ) {
    return null;
  }

  const key = String(itemNumber);
  if (!Object.hasOwn(perBubbleConfidence, key)) {
    return null;
  }
  const entry = perBubbleConfidence[key];
  if (typeof entry === "number" && Number.isFinite(entry)) {
    return entry;
  }
  if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
    let maxVal: number | null = null;
    for (const choice of ["A", "B", "C", "D"] as const) {
      if (!Object.hasOwn(entry, choice)) {
        continue;
      }
      const val = entry[choice];
      if (typeof val === "number" && Number.isFinite(val)) {
        if (maxVal === null || val > maxVal) {
          maxVal = val;
        }
      }
    }
    return maxVal;
  }
  return null;
}

function buildKeyMap(
  answerKeys: readonly AnswerKeySlice[],
  itemCount: number,
): ScoringResult<ReadonlyMap<ExamSet, readonly AnswerChoice[]>> {
  const keyMap = new Map<ExamSet, readonly AnswerChoice[]>();
  for (const slice of answerKeys) {
    if (!isExamSet(slice.set)) {
      return {
        ok: false,
        error: {
          code: "INVALID_SET",
          message: `Invalid answer key set "${String(slice.set)}".`,
        },
      };
    }
    const validated = validateAnswerKeyDomain(slice.answers, itemCount);
    if (!validated.ok) {
      return validated;
    }
    keyMap.set(slice.set, validated.data);
  }
  return { ok: true, data: keyMap };
}

function normalizeRawSet(
  rawSet: ExamSet | string | null,
): { readonly kind: "blank" } | { readonly kind: "valid"; readonly set: ExamSet } | { readonly kind: "invalid" } {
  if (rawSet === null || rawSet === undefined) {
    return { kind: "blank" };
  }
  if (typeof rawSet !== "string") {
    return { kind: "invalid" };
  }
  const trimmed = rawSet.trim().toUpperCase();
  if (trimmed.length === 0) {
    return { kind: "blank" };
  }
  if (isExamSet(trimmed)) {
    return { kind: "valid", set: trimmed };
  }
  return { kind: "invalid" };
}

export function scoreSubmission(
  input: ScoreSubmissionInput,
): ScoringResult<ScoredSubmission> {
  if (!isValidItemCount(input.itemCount)) {
    return {
      ok: false,
      error: {
        code: "INVALID_ITEM_COUNT",
        message: `itemCount must be an integer between ${MIN_ITEM_COUNT} and ${MAX_ITEM_COUNT}.`,
      },
    };
  }
  if (
    !Array.isArray(input.answers) ||
    input.answers.length !== RAW_SUBMISSION_ANSWER_COUNT
  ) {
    return {
      ok: false,
      error: {
        code: "INVALID_ANSWERS_LENGTH",
        message: `answers must have length ${RAW_SUBMISSION_ANSWER_COUNT}.`,
      },
    };
  }

  const copiedAnswers = [...input.answers];
  const existingFlags = input.existingFlags ?? [];

  if (input.status === "rejected") {
    const normalizedSet = normalizeRawSet(input.set);
    return {
      ok: true,
      data: {
        resolvedSet: normalizedSet.kind === "valid" ? normalizedSet.set : null,
        answers: copiedAnswers,
        score_raw: 0,
        score_pct: 0,
        status: "rejected",
        flags: canonicalizeFlags(existingFlags),
        itemFlags: [],
        setAutoAssigned: false,
      },
    };
  }

  const keyMapResult = buildKeyMap(input.answerKeys, input.itemCount);
  if (!keyMapResult.ok) {
    return keyMapResult;
  }
  const keyMap = keyMapResult.data;

  // Preserve non-item flags (excluding stale INVALID_SET which we recompute)
  const preservedSheetOrUnknownFlags: string[] = [];
  for (const flag of existingFlags) {
    if (flag === SHEET_FLAG_CODES.INVALID_SET) {
      continue;
    }
    if (parseItemFlag(flag) !== null) {
      continue;
    }
    preservedSheetOrUnknownFlags.push(flag);
  }

  const rawSetInfo = normalizeRawSet(input.set);
  let resolvedSet: ExamSet | null = null;
  let activeKey: readonly AnswerChoice[] | null = null;
  let setAutoAssigned = false;
  let hasInvalidSet = false;

  if (keyMap.size === 0) {
    resolvedSet = rawSetInfo.kind === "valid" ? rawSetInfo.set : null;
    hasInvalidSet = true;
  } else if (keyMap.size === 1) {
    const [soleSet, soleKey] = Array.from(keyMap.entries())[0]!;
    if (rawSetInfo.kind === "blank") {
      resolvedSet = soleSet;
      activeKey = soleKey;
      setAutoAssigned = true;
    } else if (rawSetInfo.kind === "valid" && rawSetInfo.set === soleSet) {
      resolvedSet = soleSet;
      activeKey = soleKey;
    } else {
      resolvedSet = rawSetInfo.kind === "valid" ? rawSetInfo.set : null;
      hasInvalidSet = true;
    }
  } else {
    if (rawSetInfo.kind === "valid") {
      const matched = keyMap.get(rawSetInfo.set);
      if (matched !== undefined) {
        resolvedSet = rawSetInfo.set;
        activeKey = matched;
      } else {
        resolvedSet = rawSetInfo.set;
        hasInvalidSet = true;
      }
    } else {
      resolvedSet = null;
      hasInvalidSet = true;
    }
  }

  if (hasInvalidSet || activeKey === null) {
    const nextFlags = canonicalizeFlags([
      ...preservedSheetOrUnknownFlags,
      SHEET_FLAG_CODES.INVALID_SET,
    ]);
    return {
      ok: true,
      data: {
        resolvedSet,
        answers: copiedAnswers,
        score_raw: 0,
        score_pct: 0,
        status: "flagged",
        flags: nextFlags,
        itemFlags: [],
        setAutoAssigned: false,
      },
    };
  }

  const lowConfItemSet = new Set<number>();
  if (input.lowConfidenceItems) {
    for (const itemNum of input.lowConfidenceItems) {
      if (
        typeof itemNum === "number" &&
        Number.isInteger(itemNum) &&
        itemNum >= 1 &&
        itemNum <= input.itemCount
      ) {
        lowConfItemSet.add(itemNum);
      }
    }
  }

  const hasValidThreshold =
    typeof input.lowConfidenceThreshold === "number" &&
    Number.isFinite(input.lowConfidenceThreshold) &&
    input.lowConfidenceThreshold > 0 &&
    input.lowConfidenceThreshold <= 1;

  let scoreRaw = 0;
  const itemFlags: ItemFlag[] = [];
  const rawItemFlagStrings: string[] = [];

  for (let i = 0; i < input.itemCount; i += 1) {
    const itemNumber = i + 1;
    const expectedChoice = activeKey[i]!;
    const reading = parseAnswerReading(copiedAnswers[i]);

    let isLowConf = lowConfItemSet.has(itemNumber);
    if (!isLowConf && hasValidThreshold) {
      const conf = readItemConfidence(input.perBubbleConfidence, itemNumber);
      if (conf !== null && conf < input.lowConfidenceThreshold!) {
        isLowConf = true;
      }
    }

    if (reading.kind === "blank") {
      itemFlags.push({ itemNumber, code: ITEM_FLAG_CODES.BLANK_ITEM });
      rawItemFlagStrings.push(
        formatItemFlag(ITEM_FLAG_CODES.BLANK_ITEM, itemNumber),
      );
      if (isLowConf) {
        itemFlags.push({ itemNumber, code: ITEM_FLAG_CODES.LOW_CONFIDENCE });
        rawItemFlagStrings.push(
          formatItemFlag(ITEM_FLAG_CODES.LOW_CONFIDENCE, itemNumber),
        );
      }
    } else if (reading.kind === "multi") {
      itemFlags.push({ itemNumber, code: ITEM_FLAG_CODES.MULTI_FILL });
      rawItemFlagStrings.push(
        formatItemFlag(ITEM_FLAG_CODES.MULTI_FILL, itemNumber),
      );
      if (isLowConf) {
        itemFlags.push({ itemNumber, code: ITEM_FLAG_CODES.LOW_CONFIDENCE });
        rawItemFlagStrings.push(
          formatItemFlag(ITEM_FLAG_CODES.LOW_CONFIDENCE, itemNumber),
        );
      }
    } else if (reading.kind === "invalid") {
      itemFlags.push({ itemNumber, code: ITEM_FLAG_CODES.LOW_CONFIDENCE });
      rawItemFlagStrings.push(
        formatItemFlag(ITEM_FLAG_CODES.LOW_CONFIDENCE, itemNumber),
      );
    } else {
      if (reading.choice === expectedChoice) {
        scoreRaw += 1;
      }
      if (isLowConf) {
        itemFlags.push({ itemNumber, code: ITEM_FLAG_CODES.LOW_CONFIDENCE });
        rawItemFlagStrings.push(
          formatItemFlag(ITEM_FLAG_CODES.LOW_CONFIDENCE, itemNumber),
        );
      }
    }
  }

  const nextFlags = canonicalizeFlags([
    ...preservedSheetOrUnknownFlags,
    ...rawItemFlagStrings,
  ]);
  const nextStatus: SubmissionStatus =
    nextFlags.length > 0
      ? "flagged"
      : input.status === "resolved"
        ? "resolved"
        : "ok";

  return {
    ok: true,
    data: {
      resolvedSet,
      answers: copiedAnswers,
      score_raw: scoreRaw,
      score_pct: computeScorePct(scoreRaw, input.itemCount),
      status: nextStatus,
      flags: nextFlags,
      itemFlags,
      setAutoAssigned,
    },
  };
}

function compareCreatedAtDesc(
  a: DuplicateCandidate,
  b: DuplicateCandidate,
): number {
  const aValid = isValidUtcTimestamp(a.created_at);
  const bValid = isValidUtcTimestamp(b.created_at);
  if (aValid && bValid) {
    const cmp = compareUtcTimestamps(b.created_at, a.created_at);
    if (cmp !== 0) {
      return cmp;
    }
  } else if (aValid !== bValid) {
    return aValid ? -1 : 1;
  }
  return compareCodePoint(a.id, b.id);
}

function sortDuplicateGroup(
  candidates: readonly DuplicateCandidate[],
): DuplicateCandidate[] {
  const copy = [...candidates];
  const allHaveValidExif = copy.every(
    (c) => c.exif_captured_at !== null && isValidUtcTimestamp(c.exif_captured_at),
  );

  copy.sort((a, b) => {
    if (allHaveValidExif) {
      const exifCmp = compareUtcTimestamps(
        b.exif_captured_at!,
        a.exif_captured_at!,
      );
      if (exifCmp !== 0) {
        return exifCmp;
      }
    }
    return compareCreatedAtDesc(a, b);
  });

  return copy;
}

export function pickPreferredDuplicate(
  candidates: readonly DuplicateCandidate[],
): DuplicateCandidate | null {
  if (candidates.length === 0) {
    return null;
  }
  const sorted = sortDuplicateGroup(candidates);
  return sorted[0] ?? null;
}

export function detectDuplicates(
  submissions: readonly DuplicateCandidate[],
): DuplicateDetectionResult {
  const examBuckets = new Map<string, Map<string, DuplicateCandidate[]>>();

  for (const sub of submissions) {
    if (sub.status === "rejected") {
      continue;
    }
    if (typeof sub.student_id !== "string" || sub.student_id.trim().length === 0) {
      continue;
    }

    let studentMap = examBuckets.get(sub.exam_id);
    if (!studentMap) {
      studentMap = new Map<string, DuplicateCandidate[]>();
      examBuckets.set(sub.exam_id, studentMap);
    }

    let group = studentMap.get(sub.student_id);
    if (!group) {
      group = [];
      studentMap.set(sub.student_id, group);
    }
    group.push(sub);
  }

  const duplicateMemberIds = new Set<string>();
  const groups: DuplicateGroup[] = [];

  for (const [examId, studentMap] of examBuckets.entries()) {
    for (const [studentId, members] of studentMap.entries()) {
      if (members.length < 2) {
        continue;
      }
      const sorted = sortDuplicateGroup(members);
      for (const m of sorted) {
        duplicateMemberIds.add(m.id);
      }
      groups.push({
        exam_id: examId,
        student_id: studentId,
        submissionIds: sorted.map((m) => m.id),
        preferredSubmissionId: sorted[0]!.id,
      });
    }
  }

  const all: DuplicateReconciliationChange[] = [];
  const updates: DuplicateReconciliationChange[] = [];

  for (const sub of submissions) {
    if (sub.status === "rejected") {
      all.push({
        id: sub.id,
        flags: canonicalizeFlags(sub.flags),
        status: "rejected",
        addedDuplicateFlag: false,
        removedDuplicateFlag: false,
        changed: false,
      });
      continue;
    }

    const hadDuplicateFlag = sub.flags.includes(
      SHEET_FLAG_CODES.DUPLICATE_STUDENT,
    );
    const shouldHaveDuplicateFlag = duplicateMemberIds.has(sub.id);

    let nextFlags: string[];
    let nextStatus: SubmissionStatus = sub.status;
    let addedDuplicateFlag = false;
    let removedDuplicateFlag = false;

    if (shouldHaveDuplicateFlag) {
      nextFlags = canonicalizeFlags([
        ...sub.flags,
        SHEET_FLAG_CODES.DUPLICATE_STUDENT,
      ]);
      addedDuplicateFlag = !hadDuplicateFlag;
      nextStatus = "flagged";
    } else if (hadDuplicateFlag) {
      nextFlags = canonicalizeFlags(
        sub.flags.filter((f) => f !== SHEET_FLAG_CODES.DUPLICATE_STUDENT),
      );
      removedDuplicateFlag = true;
      if (sub.status === "flagged" && nextFlags.length === 0) {
        nextStatus = "ok";
      }
    } else {
      nextFlags = canonicalizeFlags(sub.flags);
    }

    const changed =
      addedDuplicateFlag ||
      removedDuplicateFlag ||
      nextStatus !== sub.status ||
      !flagsEqual(sub.flags, nextFlags);

    const entry: DuplicateReconciliationChange = {
      id: sub.id,
      flags: nextFlags,
      status: nextStatus,
      addedDuplicateFlag,
      removedDuplicateFlag,
      changed,
    };

    all.push(entry);
    if (changed) {
      updates.push(entry);
    }
  }

  return { groups, updates, all };
}

export function rescoreForAnswerKeyEdit(
  input: AnswerKeyEditRescoreInput,
): ScoringResult<RescoreBatchPlan> {
  if (!isValidItemCount(input.itemCount)) {
    return {
      ok: false,
      error: {
        code: "INVALID_ITEM_COUNT",
        message: `itemCount must be an integer between ${MIN_ITEM_COUNT} and ${MAX_ITEM_COUNT}.`,
      },
    };
  }
  if (!isExamSet(input.editedKey.set)) {
    return {
      ok: false,
      error: {
        code: "INVALID_SET",
        message: `Invalid set "${String(input.editedKey.set)}".`,
      },
    };
  }
  const keyValidation = validateAnswerKeyDomain(
    input.editedKey.answers,
    input.itemCount,
  );
  if (!keyValidation.ok) {
    return keyValidation;
  }
  const keyAnswers = keyValidation.data;

  const all: SubmissionRescorePatch[] = [];
  const changed: SubmissionRescorePatch[] = [];
  let skippedRejectedCount = 0;
  let unchangedCount = 0;

  for (const sub of input.submissions) {
    if (sub.exam_id !== input.examId) {
      continue;
    }
    if (sub.status === "rejected") {
      skippedRejectedCount += 1;
      continue;
    }
    if (sub.set !== input.editedKey.set) {
      continue;
    }
    if (
      !Array.isArray(sub.answers) ||
      sub.answers.length !== RAW_SUBMISSION_ANSWER_COUNT
    ) {
      return {
        ok: false,
        error: {
          code: "INVALID_ANSWERS_LENGTH",
          message: `answers must have length ${RAW_SUBMISSION_ANSWER_COUNT}.`,
        },
      };
    }

    let scoreRaw = 0;
    for (let i = 0; i < input.itemCount; i += 1) {
      const reading = parseAnswerReading(sub.answers[i]);
      if (reading.kind === "single" && reading.choice === keyAnswers[i]) {
        scoreRaw += 1;
      }
    }
    const scorePct = computeScorePct(scoreRaw, input.itemCount);
    const didChange =
      scoreRaw !== sub.score_raw || scorePct !== sub.score_pct;

    const patch: SubmissionRescorePatch = {
      id: sub.id,
      exam_id: sub.exam_id,
      score_raw: scoreRaw,
      score_pct: scorePct,
      flags: [...sub.flags],
      status: sub.status,
      changed: didChange,
      previousScoreRaw: sub.score_raw,
      previousScorePct: sub.score_pct,
    };

    all.push(patch);
    if (didChange) {
      changed.push(patch);
    } else {
      unchangedCount += 1;
    }
  }

  return {
    ok: true,
    data: {
      all,
      changed,
      skippedRejectedCount,
      unchangedCount,
    },
  };
}

export function rescoreForItemCountChange(
  input: ItemCountChangeRescoreInput,
): ScoringResult<RescoreBatchPlan> {
  if (!isValidItemCount(input.newItemCount)) {
    return {
      ok: false,
      error: {
        code: "INVALID_ITEM_COUNT",
        message: `newItemCount must be an integer between ${MIN_ITEM_COUNT} and ${MAX_ITEM_COUNT}.`,
      },
    };
  }
  const keyMapResult = buildKeyMap(input.answerKeys, input.newItemCount);
  if (!keyMapResult.ok) {
    return keyMapResult;
  }

  const all: SubmissionRescorePatch[] = [];
  const changed: SubmissionRescorePatch[] = [];
  let skippedRejectedCount = 0;
  let unchangedCount = 0;

  for (const sub of input.submissions) {
    if (sub.exam_id !== input.examId) {
      continue;
    }
    if (sub.status === "rejected") {
      skippedRejectedCount += 1;
      continue;
    }

    const preservedLowConfItems: number[] = [];
    for (const flag of sub.flags) {
      const parsed = parseItemFlag(flag);
      if (
        parsed !== null &&
        parsed.code === ITEM_FLAG_CODES.LOW_CONFIDENCE &&
        parsed.itemNumber <= input.newItemCount
      ) {
        preservedLowConfItems.push(parsed.itemNumber);
      }
    }

    const scored = scoreSubmission({
      itemCount: input.newItemCount,
      answers: sub.answers,
      set: sub.set,
      answerKeys: input.answerKeys,
      status: sub.status,
      existingFlags: sub.flags,
      perBubbleConfidence: sub.per_bubble_confidence,
      lowConfidenceItems: preservedLowConfItems,
      lowConfidenceThreshold: input.lowConfidenceThreshold,
    });

    if (!scored.ok) {
      return scored;
    }

    const next = scored.data;
    const didChange =
      next.score_raw !== sub.score_raw ||
      next.score_pct !== sub.score_pct ||
      next.status !== sub.status ||
      !flagsEqual(sub.flags, next.flags);

    const patch: SubmissionRescorePatch = {
      id: sub.id,
      exam_id: sub.exam_id,
      score_raw: next.score_raw,
      score_pct: next.score_pct,
      flags: next.flags,
      status: next.status,
      changed: didChange,
      previousScoreRaw: sub.score_raw,
      previousScorePct: sub.score_pct,
    };

    all.push(patch);
    if (didChange) {
      changed.push(patch);
    } else {
      unchangedCount += 1;
    }
  }

  return {
    ok: true,
    data: {
      all,
      changed,
      skippedRejectedCount,
      unchangedCount,
    },
  };
}
