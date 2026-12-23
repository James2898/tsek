import { describe, expect, it, vi } from "vitest";
import {
  WARPED_SHEETS_BUCKET,
  type AnswerChoice,
  type AnswerKeyRow,
  type ExamRow,
  type SubmissionRow,
} from "@/services/database.types";
import {
  createSubmissionsService,
  generateSubmissionId,
} from "@/services/submissionsService";
import type { TypedSupabaseClient } from "@/services/supabaseClient";

const EXAM_ID = "11111111-1111-4111-8111-111111111111";
const SUB_ID = "22222222-2222-4222-8222-222222222222";

const BASE_EXAM: ExamRow = {
  id: EXAM_ID,
  title: "Midterm Algebra",
  subject: "Math",
  layout: "zg60",
  item_count: 60,
  photos_cleared_at: null,
  created_at: "2026-12-20T08:00:00Z",
};

const BASE_KEYS: AnswerKeyRow[] = [
  {
    id: "ak-a",
    exam_id: EXAM_ID,
    set: "A",
    answers: Array.from({ length: 60 }, () => "A" as AnswerChoice),
    updated_at: "2026-12-20T08:00:00Z",
  },
];

function makeValidJpegBlob(): Blob {
  return new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9])], {
    type: "image/jpeg",
  });
}

function createMockSupabaseForSubmissions(opts?: {
  uploadError?: unknown;
  insertError?: unknown;
}) {
  const uploaded: Array<{ bucket: string; path: string; options: unknown }> = [];
  const removed: Array<{ bucket: string; paths: string[] }> = [];
  const inserted: unknown[] = [];

  const client = {
    storage: {
      from: vi.fn((bucket: string) => ({
        upload: vi.fn(async (path: string, _body: Blob, options: unknown) => {
          uploaded.push({ bucket, path, options });
          if (opts?.uploadError) {
            return { data: null, error: opts.uploadError };
          }
          return { data: { path }, error: null };
        }),
        remove: vi.fn(async (paths: string[]) => {
          removed.push({ bucket, paths });
          return { data: [], error: null };
        }),
      })),
    },
    from: vi.fn((table: string) => {
      if (table === "submissions") {
        return {
          insert: vi.fn((payload: Record<string, unknown>) => {
            inserted.push(payload);
            return {
              select: vi.fn(() => ({
                single: vi.fn(async () => {
                  if (opts?.insertError) {
                    return { data: null, error: opts.insertError, status: 400 };
                  }
                  const row: SubmissionRow = {
                    id: String(payload.id),
                    exam_id: String(payload.exam_id),
                    student_id: (payload.student_id as string | null) ?? null,
                    set: (payload.set as SubmissionRow["set"]) ?? null,
                    answers: payload.answers as string[],
                    per_bubble_confidence:
                      (payload.per_bubble_confidence as SubmissionRow["per_bubble_confidence"]) ??
                      {},
                    score_raw: Number(payload.score_raw ?? 0),
                    score_pct: Number(payload.score_pct ?? 0),
                    status: payload.status as SubmissionRow["status"],
                    flags: (payload.flags as string[]) ?? [],
                    warped_image_path:
                      (payload.warped_image_path as string | null) ?? null,
                    source_filename:
                      (payload.source_filename as string | null) ?? null,
                    exif_captured_at:
                      (payload.exif_captured_at as string | null) ?? null,
                    created_at: "2026-12-22T09:00:00Z",
                    updated_at: "2026-12-22T09:00:00Z",
                  };
                  return { data: row, error: null, status: 201 };
                }),
              })),
            };
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    }),
  };

  return {
    client: client as unknown as TypedSupabaseClient,
    uploaded,
    removed,
    inserted,
  };
}

describe("P4.3 submissionsService (RED-12, Option A, BUG-003, Rollback)", () => {
  it("RED-12: unreadable QR uploads clean warped JPEG to warped-sheets and inserts status flagged with QR_UNREADABLE", async () => {
    const mock = createMockSupabaseForSubmissions();
    const service = createSubmissionsService({ client: mock.client });

    const res = await service.persistScannedSheet({
      outcome: "parsed",
      submissionId: SUB_ID,
      exam: BASE_EXAM,
      answerKeys: BASE_KEYS,
      existingCandidates: [],
      answers: Array.from({ length: 60 }, () => "A"),
      perBubbleConfidence: {},
      lowConfidenceItems: [],
      detectedSet: "A",
      studentMatch: {
        kind: "unreadable",
        rawQr: null,
        extractedKey: null,
        student: null,
        flag: "QR_UNREADABLE",
      },
      exifCapturedAt: "2026-12-22T08:30:00Z",
      warpedJpeg: makeValidJpegBlob(),
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(mock.uploaded).toHaveLength(1);
    expect(mock.uploaded[0]?.bucket).toBe(WARPED_SHEETS_BUCKET);
    expect(mock.uploaded[0]?.path).toBe(`${EXAM_ID}/${SUB_ID}.jpg`);
    expect(res.data.submission.status).toBe("flagged");
    expect(res.data.submission.flags).toContain("QR_UNREADABLE");
    expect(res.data.submission.warped_image_path).toBe(
      `${EXAM_ID}/${SUB_ID}.jpg`,
    );
  });

  it("RED-12 (Option A): rejected sheets skip Storage upload (warped_image_path: null) and insert valid status rejected row", async () => {
    const mock = createMockSupabaseForSubmissions();
    const service = createSubmissionsService({ client: mock.client });

    const res = await service.persistScannedSheet({
      outcome: "rejected",
      submissionId: SUB_ID,
      examId: EXAM_ID,
      rejectionFlag: "MARKS_NOT_FOUND",
      exifCapturedAt: null,
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(mock.uploaded).toHaveLength(0);
    expect(res.data.submission.status).toBe("rejected");
    expect(res.data.submission.warped_image_path).toBeNull();
    expect(res.data.submission.flags).toEqual(["MARKS_NOT_FOUND"]);
    expect(res.data.submission.answers).toHaveLength(60);
  });

  it("BUG-003: classifies StorageApiError using statusCode before outer status 400 and cleans up orphan on DB insert failure", async () => {
    const authMock = createMockSupabaseForSubmissions({
      uploadError: {
        name: "StorageApiError",
        status: 400,
        statusCode: "401",
        message: "Invalid JWT",
      },
    });
    const authService = createSubmissionsService({ client: authMock.client });
    const authRes = await authService.persistScannedSheet({
      outcome: "parsed",
      submissionId: SUB_ID,
      exam: BASE_EXAM,
      answerKeys: BASE_KEYS,
      existingCandidates: [],
      answers: Array.from({ length: 60 }, () => "A"),
      perBubbleConfidence: {},
      lowConfidenceItems: [],
      detectedSet: "A",
      studentMatch: {
        kind: "unreadable",
        rawQr: null,
        extractedKey: null,
        student: null,
        flag: "QR_UNREADABLE",
      },
      exifCapturedAt: null,
      warpedJpeg: makeValidJpegBlob(),
    });
    expect(authRes.ok).toBe(false);
    if (!authRes.ok) {
      expect(authRes.error.code).toBe("AUTH_REQUIRED");
    }

    // Rollback orphan JPEG when DB insert fails
    const dbFailMock = createMockSupabaseForSubmissions({
      insertError: { code: "23514", message: 'violates check constraint "submissions_status_valid"' },
    });
    const dbFailService = createSubmissionsService({ client: dbFailMock.client });
    const dbFailRes = await dbFailService.persistScannedSheet({
      outcome: "parsed",
      submissionId: SUB_ID,
      exam: BASE_EXAM,
      answerKeys: BASE_KEYS,
      existingCandidates: [],
      answers: Array.from({ length: 60 }, () => "A"),
      perBubbleConfidence: {},
      lowConfidenceItems: [],
      detectedSet: "A",
      studentMatch: {
        kind: "unreadable",
        rawQr: null,
        extractedKey: null,
        student: null,
        flag: "QR_UNREADABLE",
      },
      exifCapturedAt: null,
      warpedJpeg: makeValidJpegBlob(),
    });
    expect(dbFailRes.ok).toBe(false);
    expect(dbFailMock.removed).toHaveLength(1);
    expect(dbFailMock.removed[0]?.paths).toEqual([`${EXAM_ID}/${SUB_ID}.jpg`]);
  });

  it("generateSubmissionId returns a valid RFC 4122 v4 UUID", () => {
    const id = generateSubmissionId();
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });
});
