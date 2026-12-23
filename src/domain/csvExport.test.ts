import { describe, expect, it, vi } from "vitest";
import {
  buildExamResultsCsv,
  downloadBlobWithScopedUrl,
  sanitizeExportFilename,
} from "@/domain/csvExport";
import type {
  ExamRow,
  StudentRow,
  SubmissionRow,
} from "@/services/database.types";

const BASE_EXAM: Pick<ExamRow, "title" | "item_count" | "created_at"> = {
  title: "Q1 Algebra: Midterm / Finals?",
  item_count: 5,
  created_at: "2026-12-20T08:00:00Z",
};

function make60Answers(prefix: readonly string[]): string[] {
  const arr = Array.from({ length: 60 }, () => "");
  for (let i = 0; i < Math.min(prefix.length, 60); i += 1) {
    arr[i] = prefix[i]!;
  }
  return arr;
}

const STUDENTS: readonly StudentRow[] = [
  {
    id: "stu-1",
    name: "Santos, Alex Rivera",
    section: "10-A",
    qr_value: "QR-001",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  },
  {
    id: "stu-2",
    name: 'Dela Cruz "JR"\nNote',
    section: "10-B",
    qr_value: "QR-002",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  },
  {
    id: "stu-3",
    name: "Absent Student",
    section: "10-A",
    qr_value: "QR-003",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  },
  {
    id: "stu-4",
    name: "Rejected Only Student",
    section: "10-B",
    qr_value: "QR-004",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  },
];

function makeSub(overrides: Partial<SubmissionRow>): SubmissionRow {
  return {
    id: "sub-1",
    exam_id: "exam-1",
    student_id: "stu-1",
    set: "A",
    answers: make60Answers(["a", "C B", "", "d", "B", "Z"]),
    per_bubble_confidence: {},
    score_raw: 4,
    score_pct: 80,
    status: "ok",
    flags: [],
    warped_image_path: "exam-1/sub-1.jpg",
    source_filename: null,
    exif_captured_at: null,
    created_at: "2026-12-20T09:00:00Z",
    updated_at: "2026-12-20T09:00:00Z",
    ...overrides,
  };
}

describe("csvExport — buildExamResultsCsv & filename sanitization", () => {
  it("RED-1a: emits UTF-8 BOM, CRLF endings, RFC 4180 quoting, exact q1..q{item_count} columns, and excludes rejected rows", () => {
    const submissions: SubmissionRow[] = [
      makeSub({
        id: "sub-unmatched",
        student_id: null,
        set: "B",
        answers: make60Answers(["A", "B", "C", "D", "A"]),
        score_raw: 3,
        score_pct: 60.5,
        status: "flagged",
        flags: ["QR_UNREADABLE"],
        created_at: "2026-12-20T09:05:00Z",
      }),
      makeSub({
        id: "sub-2",
        student_id: "stu-2",
        set: "A",
        answers: make60Answers(["A", "B", "C", "D", "A"]),
        score_raw: 5,
        score_pct: 100,
        status: "resolved",
        created_at: "2026-12-20T09:02:00Z",
      }),
      makeSub({
        id: "sub-1",
        student_id: "stu-1",
        set: "A",
        answers: make60Answers([" a ", "C B", "", "d", "b", "A"]),
        score_raw: 4,
        score_pct: 80,
        status: "ok",
        created_at: "2026-12-20T09:01:00Z",
      }),
      makeSub({
        id: "sub-rejected",
        student_id: "stu-4",
        set: null,
        answers: make60Answers(["A", "A", "A", "A", "A"]),
        score_raw: 0,
        score_pct: 0,
        status: "rejected",
        flags: ["BLURRY"],
        created_at: "2026-12-20T09:03:00Z",
      }),
    ];

    const result = buildExamResultsCsv({
      exam: BASE_EXAM,
      students: STUDENTS,
      submissions,
      includeAbsent: false,
    });

    expect(result.csvText.startsWith("\uFEFF")).toBe(true);
    expect(result.csvText.endsWith("\r\n")).toBe(false);
    expect(result.exportedRowCount).toBe(3);
    expect(result.absentRowCount).toBe(0);
    expect(result.unresolvedFlaggedCount).toBe(1);

    const body = result.csvText.slice(1);
    const expected = [
      "student,section,set,raw_score,percentage,status,q1,q2,q3,q4,q5",
      '"Santos, Alex Rivera",10-A,A,4,80.0,ok,A,BC,,D,B',
      '"Dela Cruz ""JR""\nNote",10-B,A,5,100.0,resolved,A,B,C,D,A',
      "Unassigned,Unassigned,B,3,60.5,flagged,A,B,C,D,A",
    ].join("\r\n");

    expect(body).toBe(expected);
  });

  it("RED-1b: handles Include absent students OFF vs ON including rejected-only students without duplicating DUPLICATE_STUDENT scans", () => {
    const submissions: SubmissionRow[] = [
      makeSub({
        id: "sub-dup-1",
        student_id: "stu-1",
        status: "flagged",
        flags: ["DUPLICATE_STUDENT"],
        created_at: "2026-12-20T09:01:00Z",
      }),
      makeSub({
        id: "sub-dup-2",
        student_id: "stu-1",
        status: "flagged",
        flags: ["DUPLICATE_STUDENT"],
        created_at: "2026-12-20T09:02:00Z",
      }),
      makeSub({
        id: "sub-rej",
        student_id: "stu-4",
        status: "rejected",
        flags: ["NO_CORNERS"],
        created_at: "2026-12-20T09:03:00Z",
      }),
    ];

    const offRes = buildExamResultsCsv({
      exam: BASE_EXAM,
      students: STUDENTS,
      submissions,
      includeAbsent: false,
    });
    expect(offRes.exportedRowCount).toBe(2);
    expect(offRes.absentRowCount).toBe(0);

    const onRes = buildExamResultsCsv({
      exam: BASE_EXAM,
      students: STUDENTS,
      submissions,
      includeAbsent: true,
    });
    expect(onRes.exportedRowCount).toBe(5);
    expect(onRes.absentRowCount).toBe(3);

    const lines = onRes.csvText.slice(1).split("\r\n");
    // 1 header + 2 dup scans (stu-1) + 3 absent (stu-3 in 10-A, stu-2 in 10-B, stu-4 in 10-B)
    expect(lines.some((l) => l.includes("Absent Student,10-A,,,,absent,"))).toBe(
      true,
    );
    expect(
      lines.some((l) => l.includes("Rejected Only Student,10-B,,,,absent,")),
    ).toBe(true);
    // stu-1 must NOT appear as absent
    expect(lines.some((l) => l.includes("Santos, Alex Rivera") && l.includes(",absent,"))).toBe(
      false,
    );
  });

  it("RED-1c: handles prototype-polluting keys and sanitizes filenames with UTC date", () => {
    const protoStudents: StudentRow[] = [
      {
        id: "__proto__",
        name: "constructor",
        section: "toString",
        qr_value: "QR-PROTO",
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
      },
    ];
    const protoSubs: SubmissionRow[] = [
      makeSub({
        id: "sub-proto",
        student_id: "__proto__",
        status: "ok",
      }),
    ];

    const res = buildExamResultsCsv({
      exam: BASE_EXAM,
      students: protoStudents,
      submissions: protoSubs,
      includeAbsent: true,
    });
    expect(res.exportedRowCount).toBe(1);
    expect(res.absentRowCount).toBe(0);
    expect(res.csvText).toContain("constructor,toString,");

    expect(
      sanitizeExportFilename('Q1: Algebra / "Midterm"? *2026*', "csv", "2026-12-20T23:30:00Z"),
    ).toBe("q1-algebra-midterm-2026-results-2026-12-20.csv");
    expect(
      sanitizeExportFilename("   /\\:*?\"<>|   ", "pdf", "2026-12-20T00:30:00Z"),
    ).toBe("exam-results-marked-sheets-2026-12-20.pdf");

    // Verify scoped URL revoke on download helper
    const createSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:scoped-csv-1");
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    try {
      downloadBlobWithScopedUrl(
        new Blob(["\uFEFFa,b"], { type: "text/csv;charset=utf-8" }),
        "test.csv",
      );
      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(revokeSpy).toHaveBeenCalledWith("blob:scoped-csv-1");
    } finally {
      createSpy.mockRestore();
      revokeSpy.mockRestore();
      clickSpy.mockRestore();
    }
  });
});
