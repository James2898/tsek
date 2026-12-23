import { describe, expect, it } from "vitest";
import {
  computeAbsentStudents,
  computeMarkedSheetOverlayModel,
  computeReviewFilterCounts,
  getSubmissionDisplayFilename,
  matchesReviewFilter,
  planBubbleOverride,
  planSetOverride,
  planStudentAssignment,
  projectZg60BubbleGeometry,
  resolveP5SubmissionStatus,
} from "@/domain/markedSheetOverlay";
import { DEFAULT_ZG60_LAYOUT } from "@/domain/zg60Layout";
import type {
  AnswerChoice,
  AnswerKeyRow,
  StudentRow,
  SubmissionRow,
} from "@/services/database.types";

function make60Answers(overrides: Record<number, string> = {}): string[] {
  const arr = Array.from<string>({ length: 60 }).fill("A");
  for (const [k, v] of Object.entries(overrides)) {
    arr[Number(k) - 1] = v;
  }
  return arr;
}

function makeKey(
  set: "A" | "B" | "C" | "D",
  length: number,
  fill: AnswerChoice = "A",
  overrides: Record<number, AnswerChoice> = {},
): AnswerKeyRow {
  const answers = Array.from<AnswerChoice>({ length }).fill(fill);
  for (const [k, v] of Object.entries(overrides)) {
    answers[Number(k) - 1] = v;
  }
  return {
    id: `key-${set}`,
    exam_id: "exam-1",
    set,
    answers,
    updated_at: "2026-12-20T08:00:00Z",
  };
}

function makeSubmission(overrides: Partial<SubmissionRow> = {}): SubmissionRow {
  return {
    id: "sub-1",
    exam_id: "exam-1",
    student_id: "stu-1",
    set: "A",
    answers: make60Answers(),
    per_bubble_confidence: {},
    score_raw: 10,
    score_pct: 100,
    status: "ok",
    flags: [],
    warped_image_path: "exam-1/sub-1.jpg",
    source_filename: null,
    exif_captured_at: "2026-12-20T08:10:00Z",
    created_at: "2026-12-20T08:15:00Z",
    updated_at: "2026-12-20T08:15:00Z",
    ...overrides,
  };
}

describe("markedSheetOverlay domain (P5.1 + P5.2)", () => {
  it("projects zg60 block-local bubble geometry into canonical 1200x1553 coords strictly for 1..itemCount", () => {
    const projected = projectZg60BubbleGeometry(DEFAULT_ZG60_LAYOUT, 10);
    expect(projected).toHaveLength(10);
    expect(projected[0]!.itemNumber).toBe(1);
    expect(projected[9]!.itemNumber).toBe(10);

    for (const q of projected) {
      for (const choice of ["A", "B", "C", "D"] as const) {
        const b = q.bubbles[choice];
        expect(b.cxPx).toBeGreaterThan(0);
        expect(b.cxPx).toBeLessThan(1200);
        expect(b.cyPx).toBeGreaterThan(0);
        expect(b.cyPx).toBeLessThan(1553);
        expect(b.rxPx).toBeGreaterThan(0);
        expect(b.ryPx).toBeGreaterThan(0);
      }
    }
  });

  it("RED #1 (AC-2): computes correct, wrong, blank, multi, low-confidence states, ignores > item_count, and toggles watermark iff status === 'flagged'", () => {
    const keyA = makeKey("A", 5, "A", { 2: "B", 3: "C", 4: "D", 5: "A" });
    const answers = make60Answers({
      1: "A", // correct
      2: "A", // wrong (key B)
      3: "", // blank (key C)
      4: "AC", // multi (key D)
      5: "A", // correct + low-confidence
      6: "", // > item_count: MUST be omitted
    });

    const flaggedModel = computeMarkedSheetOverlayModel({
      layout: DEFAULT_ZG60_LAYOUT,
      itemCount: 5,
      answers,
      set: "A",
      answerKeys: [keyA],
      status: "flagged",
      flags: ["BLANK_ITEM:3", "MULTI_FILL:4", "LOW_CONFIDENCE:5"],
    });

    expect(flaggedModel.canonicalSize).toEqual({ widthPx: 1200, heightPx: 1553 });
    expect(flaggedModel.hasValidKey).toBe(true);
    expect(flaggedModel.showNeedsReviewWatermark).toBe(true);
    expect(flaggedModel.items).toHaveLength(5);

    const item1 = flaggedModel.items[0]!;
    expect(item1.state).toBe("correct");
    expect(item1.bubbles.find((b) => b.choice === "A")?.visualRole).toBe(
      "correct_fill",
    );

    const item2 = flaggedModel.items[1]!;
    expect(item2.state).toBe("wrong");
    expect(item2.bubbles.find((b) => b.choice === "A")?.visualRole).toBe(
      "wrong_mark",
    );
    expect(item2.bubbles.find((b) => b.choice === "B")?.visualRole).toBe(
      "key_outline",
    );

    const item3 = flaggedModel.items[2]!;
    expect(item3.state).toBe("blank");
    expect(item3.bubbles.find((b) => b.choice === "C")?.visualRole).toBe(
      "blank_key_ring",
    );

    const item4 = flaggedModel.items[3]!;
    expect(item4.state).toBe("multi");
    expect(item4.bubbles.find((b) => b.choice === "A")?.visualRole).toBe(
      "multi_amber",
    );
    expect(item4.bubbles.find((b) => b.choice === "C")?.visualRole).toBe(
      "multi_amber",
    );
    expect(item4.bubbles.find((b) => b.choice === "D")?.visualRole).toBe(
      "key_outline",
    );

    const item5 = flaggedModel.items[4]!;
    expect(item5.state).toBe("correct");
    expect(item5.isLowConfidence).toBe(true);
    expect(
      item5.bubbles.find((b) => b.choice === "A")?.isLowConfidenceBorder,
    ).toBe(true);

    const okModel = computeMarkedSheetOverlayModel({
      layout: DEFAULT_ZG60_LAYOUT,
      itemCount: 5,
      answers,
      set: "A",
      answerKeys: [keyA],
      status: "ok",
      flags: [],
    });
    expect(okModel.showNeedsReviewWatermark).toBe(false);

    const resolvedModel = computeMarkedSheetOverlayModel({
      layout: DEFAULT_ZG60_LAYOUT,
      itemCount: 5,
      answers,
      set: "A",
      answerKeys: [keyA],
      status: "resolved",
      flags: [],
    });
    expect(resolvedModel.showNeedsReviewWatermark).toBe(false);
  });

  it("RED #2 (AC-3, AC-4): dynamically updates overlay on key change and renders ungraded bubbles for INVALID_SET / missing key", () => {
    const answers = make60Answers({ 1: "B" });
    const keyV1 = makeKey("A", 5, "A");
    const keyV2 = makeKey("A", 5, "A", { 1: "B" });

    const modelV1 = computeMarkedSheetOverlayModel({
      layout: DEFAULT_ZG60_LAYOUT,
      itemCount: 5,
      answers,
      set: "A",
      answerKeys: [keyV1],
      status: "ok",
      flags: [],
    });
    expect(modelV1.items[0]!.state).toBe("wrong");

    const modelV2 = computeMarkedSheetOverlayModel({
      layout: DEFAULT_ZG60_LAYOUT,
      itemCount: 5,
      answers,
      set: "A",
      answerKeys: [keyV2],
      status: "ok",
      flags: [],
    });
    expect(modelV2.items[0]!.state).toBe("correct");

    const invalidSetModel = computeMarkedSheetOverlayModel({
      layout: DEFAULT_ZG60_LAYOUT,
      itemCount: 5,
      answers,
      set: null,
      answerKeys: [keyV1],
      status: "flagged",
      flags: ["INVALID_SET"],
    });
    expect(invalidSetModel.hasValidKey).toBe(false);
    expect(invalidSetModel.items[0]!.state).toBe("ungraded");
    expect(
      invalidSetModel.items[0]!.bubbles.find((b) => b.choice === "B")
        ?.visualRole,
    ).toBe("detected_ungraded");
  });

  it("RED #4 (AC-13, AM-2): planBubbleOverride confirms LOW_CONFIDENCE best guess without blanking, transitions flagged -> resolved, and keeps ok -> ok", () => {
    const keyA = makeKey("A", 5, "A");
    const lowConfSub = makeSubmission({
      answers: make60Answers({ 1: "A", 2: "A", 3: "A", 4: "A", 5: "A" }),
      status: "flagged",
      flags: ["LOW_CONFIDENCE:2"],
      score_raw: 5,
      score_pct: 100,
    });

    const confirmed = planBubbleOverride({
      submission: lowConfSub,
      itemCount: 5,
      answerKeys: [keyA],
      itemNumber: 2,
      choice: "A",
    });
    expect(confirmed.ok).toBe(true);
    if (confirmed.ok) {
      expect(confirmed.data.answers[1]).toBe("A"); // confirmed, NOT blanked
      expect(confirmed.data.flags).toEqual([]);
      expect(confirmed.data.status).toBe("resolved");
      expect(confirmed.data.score_raw).toBe(5);
      expect(confirmed.data.score_pct).toBe(100);
    }

    const okSub = makeSubmission({
      answers: make60Answers({ 1: "A", 2: "A", 3: "A", 4: "A", 5: "A" }),
      status: "ok",
      flags: [],
      score_raw: 5,
      score_pct: 100,
    });
    const okOverride = planBubbleOverride({
      submission: okSub,
      itemCount: 5,
      answerKeys: [keyA],
      itemNumber: 1,
      choice: "B",
    });
    expect(okOverride.ok).toBe(true);
    if (okOverride.ok) {
      expect(okOverride.data.status).toBe("ok"); // AM-2: ok stays ok
      expect(okOverride.data.score_raw).toBe(4);
      expect(okOverride.data.score_pct).toBe(80);
    }
  });

  it("AC-16 (AM-2): planSetOverride assigns valid set, clears INVALID_SET, preserves unrelated flags, and promotes flagged -> resolved", () => {
    const keyB = makeKey("B", 5, "B");
    const sub = makeSubmission({
      set: null,
      answers: make60Answers({ 1: "B", 2: "B", 3: "B", 4: "B", 5: "B" }),
      status: "flagged",
      flags: ["INVALID_SET"],
      score_raw: 0,
      score_pct: 0,
    });

    const planned = planSetOverride({
      submission: sub,
      itemCount: 5,
      answerKeys: [keyB],
      nextSet: "B",
    });
    expect(planned.ok).toBe(true);
    if (planned.ok) {
      expect(planned.data.set).toBe("B");
      expect(planned.data.score_raw).toBe(5);
      expect(planned.data.score_pct).toBe(100);
      expect(planned.data.flags).toEqual([]);
      expect(planned.data.status).toBe("resolved");
    }
  });

  it("RED #5 (AC-14, AM-2): planStudentAssignment flags BOTH colliding rows preserving pre-existing flags and clears previous student duplicate when dropping to 1", () => {
    const sub1 = makeSubmission({
      id: "sub-1",
      student_id: "stu-old",
      status: "flagged",
      flags: ["DUPLICATE_STUDENT"],
    });
    const sub2 = makeSubmission({
      id: "sub-2",
      student_id: "stu-old",
      status: "flagged",
      flags: ["DUPLICATE_STUDENT", "LOW_CONFIDENCE:1"],
    });
    const sub3 = makeSubmission({
      id: "sub-3",
      student_id: "stu-target",
      status: "flagged",
      flags: ["BLANK_ITEM:3"],
    });

    // Reassign sub-1 from stu-old -> stu-target
    const plan = planStudentAssignment({
      targetSubmission: sub1,
      nextStudentId: "stu-target",
      allExamSubmissions: [sub1, sub2, sub3],
    });

    // sub-1 collides with sub-3
    expect(plan.targetPatch.student_id).toBe("stu-target");
    expect(plan.targetPatch.flags).toContain("DUPLICATE_STUDENT");
    expect(plan.targetPatch.status).toBe("flagged");

    // sub-3 gains DUPLICATE_STUDENT while preserving BLANK_ITEM:3
    const sub3Update = plan.siblingUpdates.find((u) => u.id === "sub-3");
    expect(sub3Update?.flags).toContain("DUPLICATE_STUDENT");
    expect(sub3Update?.flags).toContain("BLANK_ITEM:3");
    expect(sub3Update?.status).toBe("flagged");

    // sub-2 drops to 1 remaining for stu-old -> clears DUPLICATE_STUDENT but keeps LOW_CONFIDENCE:1
    const sub2Update = plan.siblingUpdates.find((u) => u.id === "sub-2");
    expect(sub2Update?.flags).toEqual(["LOW_CONFIDENCE:1"]);
    expect(sub2Update?.status).toBe("flagged");

    // Verify status promotion helper directly
    expect(resolveP5SubmissionStatus("flagged", [])).toBe("resolved");
    expect(resolveP5SubmissionStatus("ok", [])).toBe("ok");
    expect(resolveP5SubmissionStatus("resolved", [])).toBe("resolved");
    expect(resolveP5SubmissionStatus("ok", ["DUPLICATE_STUDENT"])).toBe("flagged");
  });

  it("AC-7 & AC-12: computeAbsentStudents includes unscanned + rejected-only students, and review filter counts match exact literals", () => {
    const students: StudentRow[] = [
      {
        id: "stu-1",
        name: "Ana Sample",
        section: "10-A",
        qr_value: "QR-001",
        created_at: "2026-12-20T08:00:00Z",
        updated_at: "2026-12-20T08:00:00Z",
      },
      {
        id: "stu-2",
        name: "Ben Example",
        section: "10-A",
        qr_value: "QR-002",
        created_at: "2026-12-20T08:00:00Z",
        updated_at: "2026-12-20T08:00:00Z",
      },
      {
        id: "stu-3",
        name: "Cara Fixture",
        section: "10-B",
        qr_value: "QR-003",
        created_at: "2026-12-20T08:00:00Z",
        updated_at: "2026-12-20T08:00:00Z",
      },
    ];
    const submissions: SubmissionRow[] = [
      makeSubmission({ id: "s1", student_id: "stu-1", status: "ok", flags: [] }),
      makeSubmission({
        id: "s2",
        student_id: "stu-2",
        status: "rejected",
        flags: ["MARKS_NOT_FOUND"],
      }),
      makeSubmission({
        id: "s3",
        student_id: null,
        status: "flagged",
        flags: ["QR_NO_MATCH", "INVALID_SET", "BLANK_ITEM:1"],
      }),
    ];

    const absent = computeAbsentStudents(students, submissions);
    expect(absent.map((s) => s.id)).toEqual(["stu-2", "stu-3"]);

    const counts = computeReviewFilterCounts(submissions);
    expect(counts.all).toBe(2);
    expect(counts.unmatched_qr).toBe(1);
    expect(counts.duplicate).toBe(0);
    expect(counts.bubble_issue).toBe(1);
    expect(counts.ambiguous_set).toBe(1);
    expect(counts.rejected).toBe(1);
    expect(matchesReviewFilter(submissions[2]!, "ambiguous_set")).toBe(true);
    expect(matchesReviewFilter(submissions[1]!, "rejected")).toBe(true);
  });

  it("getSubmissionDisplayFilename prefers trimmed source_filename, falls back to warped_image_path basename, and returns null when both absent", () => {
    expect(
      getSubmissionDisplayFilename({
        source_filename: "  IMG_2048.JPG  ",
        warped_image_path: "exam-1/sub-1.jpg",
      }),
    ).toBe("IMG_2048.JPG");

    expect(
      getSubmissionDisplayFilename({
        source_filename: "   ",
        warped_image_path: "exam-1/nested/sub-2.jpg",
      }),
    ).toBe("sub-2.jpg");

    expect(
      getSubmissionDisplayFilename({
        source_filename: null,
        warped_image_path: "legacy-sheet.jpg",
      }),
    ).toBe("legacy-sheet.jpg");

    expect(
      getSubmissionDisplayFilename({
        source_filename: null,
        warped_image_path: null,
      }),
    ).toBeNull();

    expect(
      getSubmissionDisplayFilename({
        source_filename: "",
        warped_image_path: "   ",
      }),
    ).toBeNull();
  });
});
