import { describe, expect, expectTypeOf, it } from "vitest";
import type {
  AnswerKeyRow,
  Database,
  ExamRow,
  StudentRow,
  SubmissionRow,
} from "@/services/database.types";
import {
  isAnswerChoice,
  isExamLayout,
  isExamSet,
  isSubmissionStatus,
  validateAnswerKeyInput,
  validateExamInput,
  validateStudentInput,
  validateSubmissionInput,
} from "@/services/schemaValidators";

const SAMPLE_EXAM_ID = "11111111-1111-4111-8111-111111111111";
const SAMPLE_STUDENT_ID = "22222222-2222-4222-8222-222222222222";

function makeSixtyAnswers(fill = "A"): string[] {
  return Array.from({ length: 60 }, () => fill);
}

describe("schemaValidators — prototype-safe type guards", () => {
  it("guards ExamLayout safely against invalid and prototype keys", () => {
    expect(isExamLayout("zg60")).toBe(true);
    expect(isExamLayout("zg100")).toBe(false);
    expect(isExamLayout("")).toBe(false);
    expect(isExamLayout("constructor")).toBe(false);
    expect(isExamLayout("__proto__")).toBe(false);
    expect(isExamLayout("toString")).toBe(false);
    expect(isExamLayout(null)).toBe(false);
  });

  it("guards AnswerChoice and ExamSet safely against invalid and prototype keys", () => {
    for (const valid of ["A", "B", "C", "D"]) {
      expect(isAnswerChoice(valid)).toBe(true);
      expect(isExamSet(valid)).toBe(true);
    }

    for (const invalid of ["E", "a", "", "constructor", "__proto__", "toString", 1, null]) {
      expect(isAnswerChoice(invalid)).toBe(false);
      expect(isExamSet(invalid)).toBe(false);
    }
  });

  it("guards SubmissionStatus safely against invalid and prototype keys", () => {
    for (const valid of ["ok", "flagged", "resolved", "rejected"]) {
      expect(isSubmissionStatus(valid)).toBe(true);
    }

    for (const invalid of ["pending", "OK", "", "constructor", "__proto__", "toString", null]) {
      expect(isSubmissionStatus(invalid)).toBe(false);
    }
  });
});

describe("validateStudentInput", () => {
  it("accepts valid student input and trims text fields", () => {
    const result = validateStudentInput({
      name: "  Alex Rivera  ",
      section: "  Grade 10 - Narra ",
      qr_value: "  TSEK-STU-001  ",
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        name: "Alex Rivera",
        section: "Grade 10 - Narra",
        qr_value: "TSEK-STU-001",
      });
    }
  });

  it("rejects blank name, section, or qr_value", () => {
    const result = validateStudentInput({
      name: "   ",
      section: "",
      qr_value: "\t\n",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      const fields = result.issues.map((issue) => issue.field);
      expect(fields).toEqual(expect.arrayContaining(["name", "section", "qr_value"]));
      expect(result.issues.every((issue) => issue.code === "BLANK")).toBe(true);
    }
  });

  it("rejects non-object inputs and invalid optional UUID / timestamps", () => {
    expect(validateStudentInput(null).ok).toBe(false);

    const badMeta = validateStudentInput({
      id: "not-a-uuid",
      name: "Sam Cruz",
      section: "10-A",
      qr_value: "QR-002",
      created_at: "2026-12-15T10:00:00",
    });
    expect(badMeta.ok).toBe(false);
    if (!badMeta.ok) {
      expect(badMeta.issues.map((i) => i.field)).toEqual(
        expect.arrayContaining(["id", "created_at"]),
      );
    }
  });
});

describe("validateExamInput", () => {
  it("accepts valid exam input and applies defaults for subject and layout", () => {
    const result = validateExamInput({
      title: "  Midterm Q1  ",
      item_count: 60,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        title: "Midterm Q1",
        subject: "",
        layout: "zg60",
        item_count: 60,
      });
    }
  });

  it("permits explicit empty string for subject", () => {
    const result = validateExamInput({
      title: "Quiz 1",
      subject: "",
      layout: "zg60",
      item_count: 1,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.subject).toBe("");
    }
  });

  it("rejects item_count outside 1..60 or non-integer values", () => {
    for (const invalidCount of [0, 61, -1, 10.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const result = validateExamInput({
        title: "Midterm",
        item_count: invalidCount,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues.some((issue) => issue.field === "item_count")).toBe(true);
      }
    }
  });

  it("rejects blank title and invalid or prototype-key layout", () => {
    for (const title of ["", "   "]) {
      const res = validateExamInput({ title, item_count: 20 });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.issues.some((i) => i.field === "title" && i.code === "BLANK")).toBe(true);
      }
    }

    for (const layout of ["zg100", "", "constructor", "__proto__"]) {
      const res = validateExamInput({ title: "Exam", layout, item_count: 20 });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.issues.some((i) => i.field === "layout" && i.code === "INVALID_ENUM")).toBe(
          true,
        );
      }
    }
  });
});

describe("validateAnswerKeyInput", () => {
  it("accepts valid answer key matching expectedItemCount", () => {
    const result = validateAnswerKeyInput(
      {
        exam_id: SAMPLE_EXAM_ID,
        set: "A",
        answers: ["A", "B", "C", "D"],
      },
      { expectedItemCount: 4 },
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        exam_id: SAMPLE_EXAM_ID,
        set: "A",
        answers: ["A", "B", "C", "D"],
      });
    }
  });

  it("rejects set outside A..D including prototype keys", () => {
    for (const badSet of ["E", "", "a", "constructor", "__proto__", "toString"]) {
      const result = validateAnswerKeyInput({
        exam_id: SAMPLE_EXAM_ID,
        set: badSet,
        answers: ["A"],
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues.some((i) => i.field === "set" && i.code === "INVALID_ENUM")).toBe(
          true,
        );
      }
    }
  });

  it("rejects invalid answer elements, empty arrays, and arrays > 60", () => {
    for (const badAnswers of [
      [],
      Array.from({ length: 61 }, () => "A"),
      ["A", "E"],
      ["A", ""],
      ["A", null],
      ["A", "constructor"],
    ]) {
      const result = validateAnswerKeyInput({
        exam_id: SAMPLE_EXAM_ID,
        set: "B",
        answers: badAnswers,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues.some((i) => i.field.startsWith("answers"))).toBe(true);
      }
    }
  });

  it("rejects answers.length !== expectedItemCount with LENGTH_MISMATCH", () => {
    const result = validateAnswerKeyInput(
      {
        exam_id: SAMPLE_EXAM_ID,
        set: "C",
        answers: ["A", "B", "C"],
      },
      { expectedItemCount: 5 },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(
        result.issues.some((i) => i.field === "answers" && i.code === "LENGTH_MISMATCH"),
      ).toBe(true);
    }
  });
});

describe("validateSubmissionInput", () => {
  it("accepts 60 raw answer strings including blanks and multi-fills, with nullable student_id and set", () => {
    const rawAnswers = makeSixtyAnswers("");
    rawAnswers[0] = "A";
    rawAnswers[1] = "AB";

    const result = validateSubmissionInput({
      exam_id: SAMPLE_EXAM_ID,
      student_id: null,
      set: null,
      answers: rawAnswers,
      status: "flagged",
      flags: ["missing_qr", "multi_fill"],
      warped_image_path: `${SAMPLE_EXAM_ID}/${SAMPLE_STUDENT_ID}.jpg`,
      exif_captured_at: "2026-12-15T10:00:00Z",
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.answers).toHaveLength(60);
      expect(result.value.score_raw).toBe(0);
      expect(result.value.score_pct).toBe(0);
      expect(result.value.per_bubble_confidence).toEqual({});
    }
  });

  it("rejects invalid non-null set and invalid status including prototype keys", () => {
    for (const badSet of ["E", "constructor", "__proto__"]) {
      const res = validateSubmissionInput({
        exam_id: SAMPLE_EXAM_ID,
        set: badSet,
        answers: makeSixtyAnswers(),
        status: "ok",
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.issues.some((i) => i.field === "set" && i.code === "INVALID_ENUM")).toBe(true);
      }
    }

    for (const badStatus of ["pending", "", "__proto__", "toString"]) {
      const res = validateSubmissionInput({
        exam_id: SAMPLE_EXAM_ID,
        answers: makeSixtyAnswers(),
        status: badStatus,
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.issues.some((i) => i.field === "status" && i.code === "INVALID_ENUM")).toBe(
          true,
        );
      }
    }
  });

  it("rejects answers.length !== 60 or non-string elements", () => {
    for (const badAnswers of [
      [],
      Array.from({ length: 59 }, () => "A"),
      Array.from({ length: 61 }, () => "A"),
      [...Array.from({ length: 59 }, () => "A"), null],
    ]) {
      const res = validateSubmissionInput({
        exam_id: SAMPLE_EXAM_ID,
        answers: badAnswers,
        status: "ok",
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.issues.some((i) => i.field.startsWith("answers"))).toBe(true);
      }
    }
  });

  it("rejects out-of-range score_raw, score_pct, and blank warped_image_path", () => {
    const res = validateSubmissionInput({
      exam_id: SAMPLE_EXAM_ID,
      student_id: SAMPLE_STUDENT_ID,
      answers: makeSixtyAnswers(),
      score_raw: 61,
      score_pct: 100.5,
      status: "ok",
      warped_image_path: "   ",
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.issues.map((i) => i.field)).toEqual(
        expect.arrayContaining(["score_raw", "score_pct", "warped_image_path"]),
      );
    }
  });

  it("rejects sparse arrays in answers/flags and non-plain objects (Date/Map/Set) in JSON fields", () => {
    const sparseSixty = new Array<string>(60);
    sparseSixty[0] = "A";
    const sparseFlags = new Array<string>(2);
    sparseFlags[0] = "BLANK";

    const res = validateSubmissionInput({
      exam_id: SAMPLE_EXAM_ID,
      answers: sparseSixty,
      flags: sparseFlags,
      per_bubble_confidence: new Map([["1", 0.9]]),
      status: "ok",
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.issues.some((i) => i.field.startsWith("answers["))).toBe(true);
      expect(res.issues.some((i) => i.field === "flags")).toBe(true);
      expect(res.issues.some((i) => i.field === "per_bubble_confidence")).toBe(true);
    }

    const dateRoot = validateSubmissionInput(new Date());
    expect(dateRoot.ok).toBe(false);

    const sparseKeyAnswers = new Array<string>(3);
    sparseKeyAnswers[0] = "A";
    const keyRes = validateAnswerKeyInput({
      exam_id: SAMPLE_EXAM_ID,
      set: "A",
      answers: sparseKeyAnswers,
    });
    expect(keyRes.ok).toBe(false);
  });
});

describe("database.types — row type alignment", () => {
  it("aligns exported row aliases with Database['public']['Tables']", () => {
    expectTypeOf<StudentRow>().toEqualTypeOf<Database["public"]["Tables"]["students"]["Row"]>();
    expectTypeOf<ExamRow>().toEqualTypeOf<Database["public"]["Tables"]["exams"]["Row"]>();
    expectTypeOf<AnswerKeyRow>().toEqualTypeOf<Database["public"]["Tables"]["answer_keys"]["Row"]>();
    expectTypeOf<SubmissionRow>().toEqualTypeOf<
      Database["public"]["Tables"]["submissions"]["Row"]
    >();
  });
});
