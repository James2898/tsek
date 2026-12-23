import { describe, expect, it } from "vitest";
import {
  ITEM_FLAG_CODES,
  SHEET_FLAG_CODES,
  SUBMISSION_FLAG_CODES,
  computeScorePct,
  detectDuplicates,
  formatItemFlag,
  parseItemFlag,
  pickPreferredDuplicate,
  rescoreForAnswerKeyEdit,
  rescoreForItemCountChange,
  scoreSubmission,
  validateAnswerKeyDomain,
  validateExamDomainFields,
  type AnswerKeySlice,
  type DuplicateCandidate,
} from "@/domain/scoring";
import type { AnswerChoice, SubmissionRow } from "@/services/database.types";

function make60Answers(
  fill: string,
  overrides: Readonly<Record<number, string>> = {},
): string[] {
  const arr = Array.from({ length: 60 }, () => fill);
  for (const [k, v] of Object.entries(overrides)) {
    arr[Number(k) - 1] = v;
  }
  return arr;
}

function makeKey(
  length: number,
  fill: AnswerChoice = "A",
  overrides: Readonly<Record<number, AnswerChoice>> = {},
): AnswerChoice[] {
  const arr = Array.from({ length }, () => fill);
  for (const [k, v] of Object.entries(overrides)) {
    arr[Number(k) - 1] = v;
  }
  return arr;
}

function makeSubmissionRow(
  overrides: Partial<SubmissionRow> & { id: string },
): SubmissionRow {
  return {
    exam_id: "11111111-1111-4111-8111-111111111111",
    student_id: "22222222-2222-4222-8222-222222222222",
    set: "A",
    answers: make60Answers("A"),
    per_bubble_confidence: {},
    score_raw: 0,
    score_pct: 0,
    status: "ok",
    flags: [],
    warped_image_path: null,
    source_filename: null,
    exif_captured_at: null,
    created_at: "2026-12-20T08:00:00Z",
    updated_at: "2026-12-20T08:00:00Z",
    ...overrides,
  };
}

describe("src/domain/scoring (P3.1)", () => {
  describe("RED #1: Active item window 1..item_count", () => {
    it("ignores shaded bubbles beyond item_count (e.g. Q41 in 40-item exam), uses /40 denominator, emits zero flags > 40, and preserves all 60 raw readings", () => {
      const keyA: AnswerKeySlice = { set: "A", answers: makeKey(40, "A") };
      // Q1..Q30 correct ("A"), Q31..Q40 wrong ("B"), Q41 shaded ("A"), Q42 blank (""), Q43 multi ("AB")
      const rawAnswers = make60Answers("A", {
        31: "B",
        32: "B",
        33: "B",
        34: "B",
        35: "B",
        36: "B",
        37: "B",
        38: "B",
        39: "B",
        40: "B",
        41: "A",
        42: "",
        43: "AB",
      });
      const snapshot = [...rawAnswers];

      const result = scoreSubmission({
        itemCount: 40,
        answers: rawAnswers,
        set: "A",
        answerKeys: [keyA],
        lowConfidenceItems: [41, 55],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.data.score_raw).toBe(30);
      expect(result.data.score_pct).toBe(75);
      expect(result.data.flags).toEqual([]);
      expect(result.data.itemFlags).toEqual([]);
      expect(result.data.status).toBe("ok");
      expect(result.data.answers).toHaveLength(60);
      expect(result.data.answers).toEqual(snapshot);
      // Must not mutate caller input or return the same reference
      expect(result.data.answers).not.toBe(rawAnswers);
      expect(rawAnswers).toEqual(snapshot);
    });

    it("rejects invalid item_count values (0, 61, 1.5, NaN) and invalid answers length", () => {
      const keyA: AnswerKeySlice = { set: "A", answers: makeKey(10, "A") };

      for (const badCount of [0, -1, 61, 1.5, Number.NaN]) {
        const res = scoreSubmission({
          itemCount: badCount,
          answers: make60Answers("A"),
          set: "A",
          answerKeys: [keyA],
        });
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.error.code).toBe("INVALID_ITEM_COUNT");
        }
      }

      const shortRes = scoreSubmission({
        itemCount: 10,
        answers: ["A", "B", "C"],
        set: "A",
        answerKeys: [keyA],
      });
      expect(shortRes.ok).toBe(false);
      if (!shortRes.ok) {
        expect(shortRes.error.code).toBe("INVALID_ANSWERS_LENGTH");
      }
    });
  });

  describe("RED #2: Single-key, multi-key, and zero-key Set box resolution", () => {
    it("auto-assigns sole configured Set A (and non-A Set C) when Set box is blank/null with zero Set flags", () => {
      const keyA: AnswerKeySlice = { set: "A", answers: makeKey(10, "B") };
      const resNull = scoreSubmission({
        itemCount: 10,
        answers: make60Answers("B"),
        set: null,
        answerKeys: [keyA],
      });
      expect(resNull.ok).toBe(true);
      if (resNull.ok) {
        expect(resNull.data.resolvedSet).toBe("A");
        expect(resNull.data.setAutoAssigned).toBe(true);
        expect(resNull.data.flags).toEqual([]);
        expect(resNull.data.score_raw).toBe(10);
        expect(resNull.data.score_pct).toBe(100);
        expect(resNull.data.status).toBe("ok");
      }

      const keyC: AnswerKeySlice = { set: "C", answers: makeKey(10, "D") };
      const resBlank = scoreSubmission({
        itemCount: 10,
        answers: make60Answers("D"),
        set: "  ",
        answerKeys: [keyC],
      });
      expect(resBlank.ok).toBe(true);
      if (resBlank.ok) {
        expect(resBlank.data.resolvedSet).toBe("C");
        expect(resBlank.data.setAutoAssigned).toBe(true);
        expect(resBlank.data.flags).toEqual([]);
        expect(resBlank.data.score_raw).toBe(10);
      }
    });

    it("emits INVALID_SET without auto-assigning when shading an unconfigured set or multi-fill set on a single-key exam", () => {
      const keyA: AnswerKeySlice = { set: "A", answers: makeKey(10, "A") };

      const unconfigured = scoreSubmission({
        itemCount: 10,
        answers: make60Answers("A"),
        set: "B",
        answerKeys: [keyA],
      });
      expect(unconfigured.ok).toBe(true);
      if (unconfigured.ok) {
        expect(unconfigured.data.resolvedSet).toBe("B");
        expect(unconfigured.data.setAutoAssigned).toBe(false);
        expect(unconfigured.data.flags).toContain(SHEET_FLAG_CODES.INVALID_SET);
        expect(unconfigured.data.score_raw).toBe(0);
        expect(unconfigured.data.score_pct).toBe(0);
        expect(unconfigured.data.status).toBe("flagged");
      }

      const multiSet = scoreSubmission({
        itemCount: 10,
        answers: make60Answers("A"),
        set: "AB",
        answerKeys: [keyA],
      });
      expect(multiSet.ok).toBe(true);
      if (multiSet.ok) {
        expect(multiSet.data.resolvedSet).toBeNull();
        expect(multiSet.data.setAutoAssigned).toBe(false);
        expect(multiSet.data.flags).toContain(SHEET_FLAG_CODES.INVALID_SET);
        expect(multiSet.data.score_raw).toBe(0);
        expect(multiSet.data.score_pct).toBe(0);
        expect(multiSet.data.status).toBe("flagged");
      }
    });

    it("handles multi-key exams (matching vs blank/unconfigured) and zero-key exams", () => {
      const keyA: AnswerKeySlice = { set: "A", answers: makeKey(10, "A") };
      const keyB: AnswerKeySlice = { set: "B", answers: makeKey(10, "C") };

      const matched = scoreSubmission({
        itemCount: 10,
        answers: make60Answers("C"),
        set: "B",
        answerKeys: [keyA, keyB],
      });
      expect(matched.ok).toBe(true);
      if (matched.ok) {
        expect(matched.data.resolvedSet).toBe("B");
        expect(matched.data.score_raw).toBe(10);
        expect(matched.data.flags).toEqual([]);
      }

      for (const badSet of [null, "", "C", "AB", "__proto__"]) {
        const res = scoreSubmission({
          itemCount: 10,
          answers: make60Answers("A"),
          set: badSet,
          answerKeys: [keyA, keyB],
        });
        expect(res.ok).toBe(true);
        if (res.ok) {
          expect(res.data.flags).toContain(SHEET_FLAG_CODES.INVALID_SET);
          expect(res.data.score_raw).toBe(0);
          expect(res.data.score_pct).toBe(0);
          expect(res.data.status).toBe("flagged");
        }
      }

      const zeroKey = scoreSubmission({
        itemCount: 10,
        answers: make60Answers("A"),
        set: "A",
        answerKeys: [],
      });
      expect(zeroKey.ok).toBe(true);
      if (zeroKey.ok) {
        expect(zeroKey.data.flags).toContain(SHEET_FLAG_CODES.INVALID_SET);
        expect(zeroKey.data.score_raw).toBe(0);
        expect(zeroKey.data.score_pct).toBe(0);
        expect(zeroKey.data.status).toBe("flagged");
      }
    });
  });

  describe("RED #3: Blank, multi-fill, and low-confidence item rules", () => {
    it("applies exact score effects and flag codes for blank, multi-fill, low-confidence, and combinations", () => {
      const keyA: AnswerKeySlice = {
        set: "A",
        answers: makeKey(6, "A", { 2: "B", 3: "C", 4: "D", 5: "A", 6: "B" }),
      };
      // Q1: blank "" -> 0 + BLANK_ITEM:1
      // Q2: multi "BA" -> 0 + MULTI_FILL:2
      // Q3: low-conf match "C" (via lowConfidenceItems) -> +1 + LOW_CONFIDENCE:3
      // Q4: low-conf mismatch "A" (via perBubbleConfidence + threshold) -> 0 + LOW_CONFIDENCE:4
      // Q5: blank "" + low-conf -> 0 + BLANK_ITEM:5 + LOW_CONFIDENCE:5
      // Q6: multi "BC" + low-conf -> 0 + MULTI_FILL:6 + LOW_CONFIDENCE:6
      const answers = make60Answers("A", {
        1: "",
        2: "BA",
        3: "C",
        4: "A",
        5: "",
        6: "BC",
      });

      const res = scoreSubmission({
        itemCount: 6,
        answers,
        set: "A",
        answerKeys: [keyA],
        lowConfidenceItems: [3, 5, 6],
        perBubbleConfidence: {
          "4": { A: 0.42, B: 0.1 },
        },
        lowConfidenceThreshold: 0.6,
      });

      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.data.score_raw).toBe(1);
      expect(res.data.score_pct).toBe(computeScorePct(1, 6));
      expect(res.data.score_pct).toBe(16.67);
      expect(res.data.status).toBe("flagged");
      expect(res.data.flags).toEqual([
        formatItemFlag(ITEM_FLAG_CODES.BLANK_ITEM, 1),
        formatItemFlag(ITEM_FLAG_CODES.MULTI_FILL, 2),
        formatItemFlag(ITEM_FLAG_CODES.LOW_CONFIDENCE, 3),
        formatItemFlag(ITEM_FLAG_CODES.LOW_CONFIDENCE, 4),
        formatItemFlag(ITEM_FLAG_CODES.BLANK_ITEM, 5),
        formatItemFlag(ITEM_FLAG_CODES.LOW_CONFIDENCE, 5),
        formatItemFlag(ITEM_FLAG_CODES.MULTI_FILL, 6),
        formatItemFlag(ITEM_FLAG_CODES.LOW_CONFIDENCE, 6),
      ]);
    });

    it("preserves rejected submission status, flags, and zero score", () => {
      const keyA: AnswerKeySlice = { set: "A", answers: makeKey(10, "A") };
      const res = scoreSubmission({
        itemCount: 10,
        answers: make60Answers("A"),
        set: "A",
        answerKeys: [keyA],
        status: "rejected",
        existingFlags: [SHEET_FLAG_CODES.MARKS_NOT_FOUND],
      });
      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.data.status).toBe("rejected");
      expect(res.data.score_raw).toBe(0);
      expect(res.data.score_pct).toBe(0);
      expect(res.data.flags).toEqual([SHEET_FLAG_CODES.MARKS_NOT_FOUND]);
      expect(res.data.itemFlags).toEqual([]);
    });
  });

  describe("RED #4: Duplicate detection & EXIF UTC tie-breaker", () => {
    it("flags duplicate groups, picks latest UTC exif_captured_at even when uploaded earlier (+08:00 vs Z), and falls back to created_at when EXIF is missing/unparseable", () => {
      const examId = "11111111-1111-4111-8111-111111111111";
      const candidates: DuplicateCandidate[] = [
        // Uploaded later, captured earlier (08:00 UTC)
        {
          id: "sub-1",
          exam_id: examId,
          student_id: "stu-1",
          status: "ok",
          flags: [],
          exif_captured_at: "2026-12-20T08:00:00Z",
          created_at: "2026-12-20T12:00:00Z",
        },
        // Uploaded earlier, captured later (16:30+08:00 === 08:30Z)
        {
          id: "sub-2",
          exam_id: examId,
          student_id: "stu-1",
          status: "ok",
          flags: [],
          exif_captured_at: "2026-12-20T16:30:00+08:00",
          created_at: "2026-12-20T09:00:00Z",
        },
        // Rejected submission for same student must NOT collide
        {
          id: "sub-rej",
          exam_id: examId,
          student_id: "stu-1",
          status: "rejected",
          flags: [SHEET_FLAG_CODES.UNREADABLE_FILE],
          exif_captured_at: "2026-12-20T23:00:00Z",
          created_at: "2026-12-20T23:00:00Z",
        },
        // Null/empty student_id rows must NEVER collide
        {
          id: "sub-null-1",
          exam_id: examId,
          student_id: null,
          status: "flagged",
          flags: [SHEET_FLAG_CODES.QR_UNREADABLE],
          exif_captured_at: null,
          created_at: "2026-12-20T10:00:00Z",
        },
        {
          id: "sub-null-2",
          exam_id: examId,
          student_id: "   ",
          status: "flagged",
          flags: [SHEET_FLAG_CODES.QR_UNREADABLE],
          exif_captured_at: null,
          created_at: "2026-12-20T10:05:00Z",
        },
      ];

      const result = detectDuplicates(candidates);
      expect(result.groups).toHaveLength(1);
      expect(result.groups[0]?.preferredSubmissionId).toBe("sub-2");
      expect(result.groups[0]?.submissionIds).toEqual(["sub-2", "sub-1"]);

      const byId = new Map(result.all.map((u) => [u.id, u]));
      expect(byId.get("sub-1")?.flags).toContain(
        SUBMISSION_FLAG_CODES.DUPLICATE_STUDENT,
      );
      expect(byId.get("sub-1")?.status).toBe("flagged");
      expect(byId.get("sub-2")?.flags).toContain(
        SUBMISSION_FLAG_CODES.DUPLICATE_STUDENT,
      );
      expect(byId.get("sub-2")?.status).toBe("flagged");
      expect(byId.get("sub-rej")?.flags).not.toContain(
        SUBMISSION_FLAG_CODES.DUPLICATE_STUDENT,
      );
      expect(byId.get("sub-null-1")?.flags).not.toContain(
        SUBMISSION_FLAG_CODES.DUPLICATE_STUDENT,
      );
      expect(byId.get("sub-null-2")?.flags).not.toContain(
        SUBMISSION_FLAG_CODES.DUPLICATE_STUDENT,
      );

      // Missing/unparseable EXIF falls back strictly to created_at DESC (never mixing clocks)
      const fallbackPreferred = pickPreferredDuplicate([
        {
          id: "a",
          exam_id: examId,
          student_id: "__proto__",
          status: "ok",
          flags: [],
          exif_captured_at: "2026-12-20T23:59:00Z",
          created_at: "2026-12-20T08:00:00Z",
        },
        {
          id: "b",
          exam_id: examId,
          student_id: "__proto__",
          status: "ok",
          flags: [],
          exif_captured_at: "not-a-timestamp",
          created_at: "2026-12-20T09:00:00Z",
        },
      ]);
      expect(fallbackPreferred?.id).toBe("b");
    });

    it("clears stale DUPLICATE_STUDENT flag and restores status to ok when reassigning drops group to size 1", () => {
      const examId = "11111111-1111-4111-8111-111111111111";
      const result = detectDuplicates([
        {
          id: "sub-sole",
          exam_id: examId,
          student_id: "stu-1",
          status: "flagged",
          flags: [SHEET_FLAG_CODES.DUPLICATE_STUDENT],
          exif_captured_at: null,
          created_at: "2026-12-20T08:00:00Z",
        },
        {
          id: "sub-reassigned",
          exam_id: examId,
          student_id: "stu-2",
          status: "flagged",
          flags: [SHEET_FLAG_CODES.DUPLICATE_STUDENT, "BLANK_ITEM:3"],
          exif_captured_at: null,
          created_at: "2026-12-20T08:01:00Z",
        },
      ]);

      expect(result.groups).toHaveLength(0);
      const byId = new Map(result.all.map((u) => [u.id, u]));
      expect(byId.get("sub-sole")?.flags).toEqual([]);
      expect(byId.get("sub-sole")?.status).toBe("ok");
      expect(byId.get("sub-sole")?.removedDuplicateFlag).toBe(true);

      // Still has BLANK_ITEM:3 -> stays flagged
      expect(byId.get("sub-reassigned")?.flags).toEqual(["BLANK_ITEM:3"]);
      expect(byId.get("sub-reassigned")?.status).toBe("flagged");
    });
  });

  describe("RED #5: Key-edit scoped auto-rescore & item_count full rescore", () => {
    it("updates score_raw/score_pct strictly for non-rejected matching (exam_id, set) and preserves overrides, other sets, and rejected rows", () => {
      const examId = "11111111-1111-4111-8111-111111111111";
      const subA = makeSubmissionRow({
        id: "sub-a",
        exam_id: examId,
        set: "A",
        answers: make60Answers("A", { 1: "B" }),
        score_raw: 9,
        score_pct: 90,
        status: "resolved",
        flags: [],
      });
      const subB = makeSubmissionRow({
        id: "sub-b",
        exam_id: examId,
        set: "B",
        answers: make60Answers("A"),
        score_raw: 5,
        score_pct: 50,
        status: "ok",
        flags: [],
      });
      const subRej = makeSubmissionRow({
        id: "sub-rej",
        exam_id: examId,
        set: "A",
        answers: make60Answers("B"),
        score_raw: 0,
        score_pct: 0,
        status: "rejected",
        flags: [SHEET_FLAG_CODES.MARKS_NOT_FOUND],
      });

      // Edit Set A Q1 from "A" -> "B" so subA jumps from 9/10 to 10/10
      const plan = rescoreForAnswerKeyEdit({
        examId,
        itemCount: 10,
        editedKey: { set: "A", answers: makeKey(10, "A", { 1: "B" }) },
        submissions: [subA, subB, subRej],
      });

      expect(plan.ok).toBe(true);
      if (!plan.ok) return;

      expect(plan.data.changed).toHaveLength(1);
      expect(plan.data.changed[0]?.id).toBe("sub-a");
      expect(plan.data.changed[0]?.score_raw).toBe(10);
      expect(plan.data.changed[0]?.score_pct).toBe(100);
      expect(plan.data.changed[0]?.status).toBe("resolved");
      expect(plan.data.changed[0]?.flags).toEqual([]);
      expect(plan.data.skippedRejectedCount).toBe(1);
      // Set B untouched
      expect(plan.data.all.find((p) => p.id === "sub-b")).toBeUndefined();
    });

    it("rescoreForItemCountChange rescores all configured sets from stored 60 raw readings and strips item flags > newItemCount", () => {
      const examId = "11111111-1111-4111-8111-111111111111";
      const subA = makeSubmissionRow({
        id: "sub-a",
        exam_id: examId,
        set: "A",
        answers: make60Answers("A", { 45: "" }),
        score_raw: 59,
        score_pct: 98.33,
        status: "flagged",
        flags: ["BLANK_ITEM:45"],
      });
      const subB = makeSubmissionRow({
        id: "sub-b",
        exam_id: examId,
        set: "B",
        answers: make60Answers("B", { 1: "A" }),
        score_raw: 59,
        score_pct: 98.33,
        status: "ok",
        flags: [],
      });

      const plan = rescoreForItemCountChange({
        examId,
        newItemCount: 40,
        answerKeys: [
          { set: "A", answers: makeKey(40, "A") },
          { set: "B", answers: makeKey(40, "B") },
        ],
        submissions: [subA, subB],
      });

      expect(plan.ok).toBe(true);
      if (!plan.ok) return;

      const patchA = plan.data.all.find((p) => p.id === "sub-a");
      expect(patchA?.score_raw).toBe(40);
      expect(patchA?.score_pct).toBe(100);
      expect(patchA?.flags).toEqual([]);
      expect(patchA?.status).toBe("ok");

      const patchB = plan.data.all.find((p) => p.id === "sub-b");
      expect(patchB?.score_raw).toBe(39);
      expect(patchB?.score_pct).toBe(97.5);
    });

    it("returns INVALID_ANSWERS_LENGTH in rescoreForAnswerKeyEdit when a matching submission does not have 60 raw answers", () => {
      const examId = "11111111-1111-4111-8111-111111111111";
      const malformedSub = makeSubmissionRow({
        id: "sub-short",
        exam_id: examId,
        set: "A",
        answers: ["A", "B", "C"],
      });

      const plan = rescoreForAnswerKeyEdit({
        examId,
        itemCount: 10,
        editedKey: { set: "A", answers: makeKey(10, "A") },
        submissions: [malformedSub],
      });

      expect(plan.ok).toBe(false);
      if (!plan.ok) {
        expect(plan.error.code).toBe("INVALID_ANSWERS_LENGTH");
      }
    });
  });

  describe("Helpers & Domain Validation (AC-11)", () => {
    it("parses and formats item flags safely and validates exam & answer key domain fields", () => {
      expect(parseItemFlag("BLANK_ITEM:12")).toEqual({
        code: "BLANK_ITEM",
        itemNumber: 12,
      });
      expect(parseItemFlag("BLANK_ITEM:0")).toBeNull();
      expect(parseItemFlag("BLANK_ITEM:61")).toBeNull();
      expect(parseItemFlag("INVALID_SET")).toBeNull();

      const badSubject = validateExamDomainFields({
        title: "Midterm",
        subject: "   ",
        layout: "zg60",
        item_count: 60,
      });
      expect(badSubject.ok).toBe(false);
      if (!badSubject.ok) {
        expect(badSubject.error.code).toBe("INVALID_EXAM_SUBJECT");
      }

      const goodExam = validateExamDomainFields({
        title: " Midterm ",
        subject: " Science ",
        layout: "zg60",
        item_count: 40,
      });
      expect(goodExam.ok).toBe(true);
      if (goodExam.ok) {
        expect(goodExam.data).toEqual({
          title: "Midterm",
          subject: "Science",
          layout: "zg60",
          item_count: 40,
        });
      }

      const badKey = validateAnswerKeyDomain(["A", "E"], 2);
      expect(badKey.ok).toBe(false);
      if (!badKey.ok) {
        expect(badKey.error.code).toBe("INVALID_ANSWER_KEY_CHOICE");
      }
    });
  });
});
