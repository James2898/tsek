import {
  MAX_ITEM_COUNT,
  type AnswerChoice,
  type AnswerKeyRow,
  type ExamRow,
  type ExamSet,
  type StudentRow,
  type SubmissionRow,
} from "@/services/database.types";
import type { SubmissionSummaryRow } from "@/services/examsService";
import {
  isValidUtcTimestamp,
  parseUtcTimestamp,
  toUtcDateKey,
} from "@/services/timestamps";

export { EMPTY_STUDENTS } from "@/domain/rosterHelpers";

// SEED-003: Hoisted empty fallback literals
export const EMPTY_EXAMS: readonly ExamRow[] = [];
export const EMPTY_ANSWER_KEYS: readonly AnswerKeyRow[] = [];
export const EMPTY_SUBMISSION_SUMMARIES: readonly SubmissionSummaryRow[] = [];
export const EMPTY_SUBMISSIONS: readonly SubmissionRow[] = [];

export const EXAM_SETS: readonly ExamSet[] = ["A", "B", "C", "D"];
export const ANSWER_CHOICES: readonly AnswerChoice[] = ["A", "B", "C", "D"];

// Fallback hints for Phase 5.3 disabled controls & capability gates
export const PHASE_HINTS = {
  SCAN_UPLOAD: "Sheet scanning & upload available in Phase 4.",
  RESULTS_VIEW: "Results & sheet overlays available in Phase 5.",
  REVIEW_QUEUE: "Review Queue available in Phase 5.",
  CSV_EXPORT: "Available in Phase 5.3",
  PDF_EXPORT: "Available in Phase 5.3",
  PHOTO_CLEANUP: "Available in Phase 5.3",
  SCAN_DESKTOP_ONLY:
    "Switch to a desktop browser to scan sheets or export PDFs.",
  REVIEW_DESKTOP_ONLY:
    "Review Queue is available on desktop browsers only.",
  SCAN_SUPABASE_UNCONFIGURED:
    "Configure Supabase environment variables to enable sheet scanning and uploads.",
  SCAN_NO_EXAMS: "Create an exam first to scan sheets.",
} as const;

export type ExamDashboardFilter = "all" | "needs_review" | "no_keys";

export interface ExamDashboardRowSummary {
  readonly exam: ExamRow;
  readonly configuredSets: readonly ExamSet[];
  readonly submissionCount: number;
  readonly gradedCount: number;
  readonly flaggedCount: number;
  readonly averageScorePct: number | null;
  readonly utcDateLabel: string;
}

export interface DashboardKpis {
  readonly totalExams: number;
  readonly gradedSheets: number;
  readonly averageScorePct: number | null;
  readonly needsReviewCount: number;
}

export interface SectionProgressItem {
  readonly section: string;
  readonly totalStudents: number;
  readonly gradedStudents: number;
  readonly progressPct: number;
}

export interface QueueStorageStats {
  readonly flaggedCount: number;
  readonly rejectedCount: number;
  readonly unclearedPhotosCount: number;
}

export interface ExamDetailStats {
  readonly totalSubmissions: number;
  readonly gradedCount: number;
  readonly flaggedCount: number;
  readonly rejectedCount: number;
  readonly averageScoreRaw: number | null;
  readonly averageScorePct: number | null;
}

export interface SetBreakdownItem {
  readonly set: ExamSet;
  readonly isConfigured: boolean;
  readonly submissionCount: number;
  readonly updatedAt: string | null;
}

export type DraftAnswerSlot = AnswerChoice | "";
export type AnswerKeyDraftMap = ReadonlyMap<ExamSet, readonly DraftAnswerSlot[]>;

export function formatUtcDateLabel(timestamp: string | null | undefined): string {
  if (!timestamp || !isValidUtcTimestamp(timestamp)) {
    return "—";
  }
  return toUtcDateKey(timestamp);
}

export function formatUtcTimestampLabel(
  timestamp: string | null | undefined,
): string {
  if (!timestamp || !isValidUtcTimestamp(timestamp)) {
    return "—";
  }
  const ms = parseUtcTimestamp(timestamp);
  if (ms === null) {
    return "—";
  }
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

export function formatScorePct(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) {
    return "—";
  }
  return `${pct.toFixed(1)}%`;
}

export function computeDashboardKpis(
  exams: readonly ExamRow[],
  submissions: readonly SubmissionSummaryRow[],
): DashboardKpis {
  let gradedSheets = 0;
  let scorePctSum = 0;
  let needsReviewCount = 0;

  for (const sub of submissions) {
    if (sub.status === "flagged") {
      needsReviewCount += 1;
    }
    if (sub.status !== "rejected") {
      gradedSheets += 1;
      scorePctSum += Number.isFinite(sub.score_pct) ? sub.score_pct : 0;
    }
  }

  return {
    totalExams: exams.length,
    gradedSheets,
    averageScorePct:
      gradedSheets > 0
        ? Math.round((scorePctSum / gradedSheets) * 100) / 100
        : null,
    needsReviewCount,
  };
}

export function buildExamRowSummaries(
  exams: readonly ExamRow[],
  answerKeys: readonly AnswerKeyRow[],
  submissions: readonly SubmissionSummaryRow[],
): readonly ExamDashboardRowSummary[] {
  const keysByExam = new Map<string, Set<ExamSet>>();
  for (const key of answerKeys) {
    let setBucket = keysByExam.get(key.exam_id);
    if (!setBucket) {
      setBucket = new Set<ExamSet>();
      keysByExam.set(key.exam_id, setBucket);
    }
    setBucket.add(key.set);
  }

  const subsByExam = new Map<string, SubmissionSummaryRow[]>();
  for (const sub of submissions) {
    let list = subsByExam.get(sub.exam_id);
    if (!list) {
      list = [];
      subsByExam.set(sub.exam_id, list);
    }
    list.push(sub);
  }

  return exams.map((exam) => {
    const setBucket = keysByExam.get(exam.id);
    const configuredSets = EXAM_SETS.filter((s) => setBucket?.has(s) ?? false);
    const examSubs = subsByExam.get(exam.id) ?? EMPTY_SUBMISSION_SUMMARIES;

    let gradedCount = 0;
    let flaggedCount = 0;
    let pctSum = 0;

    for (const sub of examSubs) {
      if (sub.status === "flagged") {
        flaggedCount += 1;
      }
      if (sub.status !== "rejected") {
        gradedCount += 1;
        pctSum += Number.isFinite(sub.score_pct) ? sub.score_pct : 0;
      }
    }

    return {
      exam,
      configuredSets,
      submissionCount: examSubs.length,
      gradedCount,
      flaggedCount,
      averageScorePct:
        gradedCount > 0 ? Math.round((pctSum / gradedCount) * 100) / 100 : null,
      utcDateLabel: formatUtcDateLabel(exam.created_at),
    };
  });
}

export function filterExamRowSummaries(
  rows: readonly ExamDashboardRowSummary[],
  searchQuery: string,
  filter: ExamDashboardFilter,
): readonly ExamDashboardRowSummary[] {
  const normalizedQuery = searchQuery.trim().toLowerCase();

  return rows.filter((row) => {
    if (filter === "needs_review" && row.flaggedCount === 0) {
      return false;
    }
    if (filter === "no_keys" && row.configuredSets.length > 0) {
      return false;
    }
    if (normalizedQuery.length > 0) {
      const hay =
        `${row.exam.title} ${row.exam.subject}`.toLowerCase();
      if (!hay.includes(normalizedQuery)) {
        return false;
      }
    }
    return true;
  });
}

export function computeSectionProgress(
  students: readonly StudentRow[],
  exams: readonly ExamRow[],
  submissions: readonly SubmissionSummaryRow[],
): {
  readonly scopedExamTitle: string | null;
  readonly sections: readonly SectionProgressItem[];
} {
  if (students.length === 0) {
    return { scopedExamTitle: null, sections: [] };
  }

  const studentSectionMap = new Map<string, string>();
  const totalsBySection = new Map<string, number>();

  for (const stu of students) {
    studentSectionMap.set(stu.id, stu.section);
    totalsBySection.set(stu.section, (totalsBySection.get(stu.section) ?? 0) + 1);
  }

  // Pick the most recent exam that has at least one non-rejected submission
  const examsWithSubs = new Set<string>();
  for (const sub of submissions) {
    if (sub.status !== "rejected") {
      examsWithSubs.add(sub.exam_id);
    }
  }
  const scopedExam = exams.find((e) => examsWithSubs.has(e.id)) ?? null;

  const gradedStudentsBySection = new Map<string, Set<string>>();
  if (scopedExam) {
    for (const sub of submissions) {
      if (
        sub.exam_id !== scopedExam.id ||
        sub.status === "rejected" ||
        !sub.student_id
      ) {
        continue;
      }
      const sec = studentSectionMap.get(sub.student_id);
      if (!sec) {
        continue;
      }
      let bucket = gradedStudentsBySection.get(sec);
      if (!bucket) {
        bucket = new Set<string>();
        gradedStudentsBySection.set(sec, bucket);
      }
      bucket.add(sub.student_id);
    }
  }

  const sortedSections = Array.from(totalsBySection.keys()).sort((a, b) =>
    a.localeCompare(b),
  );

  const sections: SectionProgressItem[] = sortedSections.map((section) => {
    const totalStudents = totalsBySection.get(section) ?? 0;
    const gradedStudents = gradedStudentsBySection.get(section)?.size ?? 0;
    const progressPct =
      totalStudents > 0
        ? Math.min(100, Math.round((gradedStudents / totalStudents) * 100))
        : 0;
    return {
      section,
      totalStudents,
      gradedStudents,
      progressPct,
    };
  });

  return {
    scopedExamTitle: scopedExam?.title ?? null,
    sections,
  };
}

export function computeQueueStorageStats(
  exams: readonly ExamRow[],
  submissions: readonly SubmissionSummaryRow[],
): QueueStorageStats {
  const clearedExamIds = new Set<string>();
  for (const exam of exams) {
    if (exam.photos_cleared_at !== null) {
      clearedExamIds.add(exam.id);
    }
  }

  let flaggedCount = 0;
  let rejectedCount = 0;
  let unclearedPhotosCount = 0;

  for (const sub of submissions) {
    if (sub.status === "flagged") {
      flaggedCount += 1;
    } else if (sub.status === "rejected") {
      rejectedCount += 1;
    }
    if (
      sub.warped_image_path !== null &&
      !clearedExamIds.has(sub.exam_id)
    ) {
      unclearedPhotosCount += 1;
    }
  }

  return { flaggedCount, rejectedCount, unclearedPhotosCount };
}

export function computeExamDetailStats(
  submissions: readonly SubmissionRow[],
): ExamDetailStats {
  let gradedCount = 0;
  let flaggedCount = 0;
  let rejectedCount = 0;
  let rawSum = 0;
  let pctSum = 0;

  for (const sub of submissions) {
    if (sub.status === "flagged") {
      flaggedCount += 1;
    }
    if (sub.status === "rejected") {
      rejectedCount += 1;
    } else {
      gradedCount += 1;
      rawSum += Number.isFinite(sub.score_raw) ? sub.score_raw : 0;
      pctSum += Number.isFinite(sub.score_pct) ? sub.score_pct : 0;
    }
  }

  return {
    totalSubmissions: submissions.length,
    gradedCount,
    flaggedCount,
    rejectedCount,
    averageScoreRaw:
      gradedCount > 0 ? Math.round((rawSum / gradedCount) * 100) / 100 : null,
    averageScorePct:
      gradedCount > 0 ? Math.round((pctSum / gradedCount) * 100) / 100 : null,
  };
}

export function computeSetBreakdown(
  answerKeys: readonly AnswerKeyRow[],
  submissions: readonly SubmissionRow[],
): readonly SetBreakdownItem[] {
  const keyBySet = new Map<ExamSet, AnswerKeyRow>();
  for (const key of answerKeys) {
    keyBySet.set(key.set, key);
  }

  const countBySet = new Map<ExamSet, number>();
  for (const sub of submissions) {
    if (sub.set && sub.status !== "rejected") {
      countBySet.set(sub.set, (countBySet.get(sub.set) ?? 0) + 1);
    }
  }

  return EXAM_SETS.map((set) => {
    const keyRow = keyBySet.get(set);
    return {
      set,
      isConfigured: keyRow !== undefined,
      submissionCount: countBySet.get(set) ?? 0,
      updatedAt: keyRow?.updated_at ?? null,
    };
  });
}

export function createEmptyDraftSlots(): DraftAnswerSlot[] {
  return Array.from({ length: MAX_ITEM_COUNT }, () => "");
}

export function buildDraftMapFromKeys(
  answerKeys: readonly AnswerKeyRow[],
): Map<ExamSet, DraftAnswerSlot[]> {
  const map = new Map<ExamSet, DraftAnswerSlot[]>();
  for (const key of answerKeys) {
    const slots = createEmptyDraftSlots();
    for (let i = 0; i < Math.min(key.answers.length, MAX_ITEM_COUNT); i += 1) {
      slots[i] = key.answers[i]!;
    }
    map.set(key.set, slots);
  }
  return map;
}

export function findMissingItemsInDraft(
  slots: readonly DraftAnswerSlot[],
  itemCount: number,
): number[] {
  const missing: number[] = [];
  for (let i = 0; i < itemCount; i += 1) {
    const val = slots[i];
    if (val !== "A" && val !== "B" && val !== "C" && val !== "D") {
      missing.push(i + 1);
    }
  }
  return missing;
}

// 3 columns: 1-20, 21-40, 41-60; each column has 4 blocks of 5 questions
export const GRID_COLUMNS: readonly (readonly (readonly number[])[])[] = [
  [
    [1, 2, 3, 4, 5],
    [6, 7, 8, 9, 10],
    [11, 12, 13, 14, 15],
    [16, 17, 18, 19, 20],
  ],
  [
    [21, 22, 23, 24, 25],
    [26, 27, 28, 29, 30],
    [31, 32, 33, 34, 35],
    [36, 37, 38, 39, 40],
  ],
  [
    [41, 42, 43, 44, 45],
    [46, 47, 48, 49, 50],
    [51, 52, 53, 54, 55],
    [56, 57, 58, 59, 60],
  ],
];
