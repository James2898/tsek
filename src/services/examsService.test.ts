import { describe, expect, it, vi } from "vitest";
import { createExamsService } from "@/services/examsService";
import type { SubmissionRescorePatch } from "@/domain/scoring";
import type { TypedSupabaseClient } from "@/services/supabaseClient";

const EXAM_UUID = "11111111-1111-4111-8111-111111111111";
const SUB_1_UUID = "22222222-2222-4222-8222-222222222221";
const SUB_2_UUID = "22222222-2222-4222-8222-222222222222";

function makeClientStub(
  fromHandler: (table: string) => unknown,
): TypedSupabaseClient {
  return {
    from: vi.fn(fromHandler),
  } as unknown as TypedSupabaseClient;
}

describe("src/services/examsService (P3.2)", () => {
  it("rejects non-UUID examId in getExamDetail as NOT_FOUND without hitting PostgREST", async () => {
    const fromSpy = vi.fn();
    const service = createExamsService({
      client: { from: fromSpy } as unknown as TypedSupabaseClient,
    });

    const result = await service.getExamDetail("not-a-uuid");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("NOT_FOUND");
    }
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("merges outer HTTP 401 status (BUG-009) into AUTH_REQUIRED and keeps 403/42501 as inline RLS_DENIED", async () => {
    const err401Client = makeClientStub(() => ({
      select: () => ({
        order: async () => ({
          data: null,
          error: { message: "JWT expired" },
          status: 401,
        }),
      }),
    }));

    const res401 = await createExamsService({
      client: err401Client,
    }).loadDashboard();
    expect(res401.ok).toBe(false);
    if (!res401.ok) {
      expect(res401.error.code).toBe("AUTH_REQUIRED");
      expect(res401.error.httpStatus).toBe(401);
    }

    const err403Client = makeClientStub(() => ({
      select: () => ({
        order: async () => ({
          data: null,
          error: { code: "42501", message: "permission denied" },
          status: 403,
        }),
      }),
    }));

    const res403 = await createExamsService({
      client: err403Client,
    }).loadDashboard();
    expect(res403.ok).toBe(false);
    if (!res403.ok) {
      expect(res403.error.code).toBe("RLS_DENIED");
      expect(res403.error.httpStatus).toBe(403);
    }
  });

  it("omits layout and updated_at on updateExam and validates trimmed non-empty subject (AC-11)", async () => {
    const updateSpy = vi.fn(() => ({
      eq: () => ({
        select: () => ({
          single: async () => ({
            data: {
              id: EXAM_UUID,
              title: "Midterm",
              subject: "Science",
              layout: "zg60",
              item_count: 40,
              photos_cleared_at: null,
              created_at: "2026-12-20T08:00:00Z",
            },
            error: null,
            status: 200,
          }),
        }),
      }),
    }));

    const service = createExamsService({
      client: makeClientStub(() => ({ update: updateSpy })),
    });

    const blankSubject = await service.updateExam(EXAM_UUID, {
      title: "Midterm",
      subject: "   ",
      item_count: 40,
    });
    expect(blankSubject.ok).toBe(false);
    if (!blankSubject.ok) {
      expect(blankSubject.error.code).toBe("VALIDATION_ERROR");
    }
    expect(updateSpy).not.toHaveBeenCalled();

    const okRes = await service.updateExam(EXAM_UUID, {
      title: " Midterm ",
      subject: " Science ",
      item_count: 40,
    });
    expect(okRes.ok).toBe(true);
    expect(updateSpy).toHaveBeenCalledWith({
      title: "Midterm",
      subject: "Science",
      item_count: 40,
    });
  });

  it("sends key_edit payload with only score_raw/score_pct and handles partial failure & AUTH_REQUIRED abort on rescoreSubmissions", async () => {
    const payloads: unknown[] = [];
    let callIdx = 0;

    const client = makeClientStub(() => ({
      update: (payload: unknown) => {
        payloads.push(payload);
        callIdx += 1;
        const current = callIdx;
        return {
          eq: () => ({
            eq: () => ({
              select: () => ({
                single: async () => {
                  if (current === 1) {
                    return { data: { id: SUB_1_UUID }, error: null, status: 200 };
                  }
                  return {
                    data: null,
                    error: { code: "23514", message: 'violates check constraint "submissions_score_raw_range"' },
                    status: 400,
                  };
                },
              }),
            }),
          }),
        };
      },
    }));

    const patches: SubmissionRescorePatch[] = [
      {
        id: SUB_1_UUID,
        exam_id: EXAM_UUID,
        score_raw: 36,
        score_pct: 90,
        flags: [],
        status: "resolved",
        changed: true,
        previousScoreRaw: 35,
        previousScorePct: 87.5,
      },
      {
        id: SUB_2_UUID,
        exam_id: EXAM_UUID,
        score_raw: 30,
        score_pct: 75,
        flags: ["BLANK_ITEM:1"],
        status: "flagged",
        changed: true,
        previousScoreRaw: 29,
        previousScorePct: 72.5,
      },
    ];

    const res = await createExamsService({ client }).rescoreSubmissions(
      EXAM_UUID,
      "key_edit",
      patches,
    );

    expect(payloads[0]).toEqual({ score_raw: 36, score_pct: 90 });
    expect(res.status).toBe("partial_failure");
    expect(res.updatedCount).toBe(1);
    expect(res.failed).toHaveLength(1);
    expect(res.failed[0]?.submissionId).toBe(SUB_2_UUID);
    expect(res.failed[0]?.error.code).toBe("CHECK_VIOLATION");

    // AUTH_REQUIRED abort: row 1 returns 401/PGRST301 -> aborts batch immediately
    const authUpdateSpy = vi.fn(() => ({
      eq: () => ({
        eq: () => ({
          select: () => ({
            single: async () => ({
              data: null,
              error: { code: "PGRST301", message: "JWT expired" },
              status: 401,
            }),
          }),
        }),
      }),
    }));
    const authClient = makeClientStub(() => ({ update: authUpdateSpy }));

    const authRes = await createExamsService({
      client: authClient,
    }).rescoreSubmissions(EXAM_UUID, "key_edit", patches);

    expect(authRes.status).toBe("failed");
    expect(authRes.abortedReason).toBe("AUTH_REQUIRED");
    expect(authRes.updatedCount).toBe(0);
    expect(authRes.failed).toHaveLength(1);
    expect(authRes.notAttemptedCount).toBe(1);
    expect(authUpdateSpy).toHaveBeenCalledTimes(1);
  });
});
