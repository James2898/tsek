import { describe, expect, it, vi } from "vitest";
import type { ExamRow } from "@/services/database.types";
import {
  PHOTO_TTL_MS,
  STORAGE_QUOTA_BYTES,
  createStorageTtlService,
  isEligibleForAutoPurge,
} from "@/services/storageTtlService";
import type { TypedSupabaseClient } from "@/services/supabaseClient";

function makeExam(overrides: Partial<ExamRow> = {}): ExamRow {
  return {
    id: "exam-1",
    title: "Midterm Algebra",
    subject: "Mathematics",
    layout: "zg60",
    item_count: 20,
    photos_cleared_at: null,
    created_at: "2026-11-01T00:00:00Z",
    ...overrides,
  };
}

describe("storageTtlService — metering, safe clearExamPhotos & 30-day UTC auto-purge", () => {
  it("RED-3a: clearExamPhotos deletes storage objects, clears warped_image_path preserving scores, and stamps photos_cleared_at", async () => {
    const callLog: string[] = [];
    const exam = makeExam({ id: "exam-1" });
    const nowIso = "2026-12-23T12:00:00.000Z";

    const removeMock = vi.fn(async (paths: string[]) => {
      callLog.push(`storage.remove:${paths.length}`);
      return { data: paths.map((name) => ({ name })), error: null };
    });

    const listMock = vi.fn(async () => {
      callLog.push("storage.list");
      return {
        data: [
          { id: "f1", name: "sub-1.jpg", metadata: { size: 120_000 } },
          { id: "f2", name: "orphan-99.jpg", metadata: { size: 90_000 } },
          { id: null, name: "nested-folder", metadata: null },
        ],
        error: null,
      };
    });

    const mockClient = {
      from: (table: string) => {
        if (table === "submissions") {
          return {
            select: () => ({
              eq: () => ({
                not: () => ({
                  order: () => ({
                    range: async () => {
                      callLog.push("submissions.select");
                      return {
                        data: [
                          {
                            id: "sub-1",
                            exam_id: "exam-1",
                            warped_image_path: "exam-1/sub-1.jpg",
                          },
                        ],
                        error: null,
                        status: 200,
                      };
                    },
                  }),
                }),
              }),
            }),
            update: (payload: Record<string, unknown>) => {
              // Must ONLY clear warped_image_path (never touch score_raw/score_pct/answers)
              expect(Object.keys(payload)).toEqual(["warped_image_path"]);
              expect(payload.warped_image_path).toBeNull();
              return {
                eq: () => ({
                  not: () => ({
                    select: async () => {
                      callLog.push("submissions.update");
                      return {
                        data: [{ id: "sub-1" }],
                        count: 1,
                        error: null,
                        status: 200,
                      };
                    },
                  }),
                }),
              };
            },
          };
        }
        if (table === "exams") {
          return {
            update: (payload: Record<string, unknown>) => {
              expect(payload.photos_cleared_at).toBe(nowIso);
              return {
                eq: () => ({
                  is: () => ({
                    select: () => ({
                      maybeSingle: async () => {
                        callLog.push("exams.update");
                        return {
                          data: { ...exam, photos_cleared_at: nowIso },
                          error: null,
                          status: 200,
                        };
                      },
                    }),
                  }),
                }),
              };
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
      storage: {
        from: () => ({
          list: listMock,
          remove: removeMock,
        }),
      },
    } as unknown as TypedSupabaseClient;

    const svc = createStorageTtlService({
      client: mockClient,
      nowMs: () => Date.parse(nowIso),
    });

    const res = await svc.clearExamPhotos("exam-1");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.deletedPathsCount).toBe(2);
      expect(res.data.clearedSubmissionRows).toBe(1);
      expect(res.data.storageCleared).toBe(true);
      expect(res.data.photosClearedAt).toBe(nowIso);
    }

    // Strict safe order: storage.remove BEFORE submissions.update BEFORE exams.update
    const removeIdx = callLog.indexOf("storage.remove:2");
    const subUpdIdx = callLog.indexOf("submissions.update");
    const examUpdIdx = callLog.indexOf("exams.update");
    expect(removeIdx).toBeGreaterThan(-1);
    expect(subUpdIdx).toBeGreaterThan(removeIdx);
    expect(examUpdIdx).toBeGreaterThan(subUpdIdx);
  });

  it("RED-8a: paginates >1000 exams, submissions, and >100 storage.list entries via .range()/offset", async () => {
    const examsPage1 = Array.from({ length: 2 }, (_, i) =>
      makeExam({ id: `exam-${i + 1}`, title: `Exam ${i + 1}` }),
    );
    const examsPage2 = [makeExam({ id: "exam-3", title: "Exam 3" })];

    let examRangeCalls = 0;
    let subRangeCalls = 0;
    const listOffsets: number[] = [];

    const mockClient = {
      from: (table: string) => {
        if (table === "exams") {
          return {
            select: () => ({
              order: () => ({
                order: () => ({
                  range: async () => {
                    examRangeCalls += 1;
                    return {
                      data: examRangeCalls === 1 ? examsPage1 : examsPage2,
                      error: null,
                      status: 200,
                    };
                  },
                }),
              }),
            }),
          };
        }
        if (table === "submissions") {
          return {
            select: () => ({
              not: () => ({
                order: () => ({
                  order: () => ({
                    range: async () => {
                      subRangeCalls += 1;
                      if (subRangeCalls === 1) {
                        return {
                          data: [
                            {
                              id: "s1",
                              exam_id: "exam-1",
                              warped_image_path: "exam-1/s1.jpg",
                            },
                            {
                              id: "s2",
                              exam_id: "exam-1",
                              warped_image_path: "exam-1/s2.jpg",
                            },
                          ],
                          error: null,
                          status: 200,
                        };
                      }
                      return {
                        data: [
                          {
                            id: "s3",
                            exam_id: "exam-3",
                            warped_image_path: "exam-3/s3.jpg",
                          },
                        ],
                        error: null,
                        status: 200,
                      };
                    },
                  }),
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
      storage: {
        from: () => ({
          list: async (
            prefix: string,
            opts?: { limit?: number; offset?: number },
          ) => {
            if (prefix === "exam-1") {
              const offset = opts?.offset ?? 0;
              listOffsets.push(offset);
              if (offset === 0) {
                return {
                  data: Array.from({ length: 100 }, (_, i) => ({
                    id: `obj-${i}`,
                    name: `sheet-${i}.jpg`,
                    metadata: { size: 1000 },
                  })),
                  error: null,
                };
              }
              return {
                data: [
                  {
                    id: "obj-100",
                    name: "sheet-100.jpg",
                    metadata: { size: 2500 },
                  },
                ],
                error: null,
              };
            }
            return { data: [], error: null };
          },
        }),
      },
    } as unknown as TypedSupabaseClient;

    const svc = createStorageTtlService({
      client: mockClient,
      dbPageSize: 2,
    });
    const res = await svc.loadStorageUsage();
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.exams).toHaveLength(3);
      expect(res.data.quotaBytes).toBe(STORAGE_QUOTA_BYTES);
      expect(examRangeCalls).toBe(2);
      expect(subRangeCalls).toBe(2);
      expect(listOffsets).toEqual([0, 100]);
      const exam1 = res.data.exams.find((e) => e.exam.id === "exam-1");
      expect(exam1?.knownBytes).toBe(102_500);
    }
  });

  it("RED-10a: halts on StorageApiError statusCode 403/401 before clearing warped_image_path and preserves trailing unattempted paths on partial abort", async () => {
    const dbUpdateSpy = vi.fn();
    const paths = Array.from({ length: 120 }, (_, i) => `exam-1/s-${i}.jpg`);

    const mockClient = {
      from: (table: string) => {
        if (table === "submissions") {
          return {
            select: () => ({
              eq: () => ({
                not: () => ({
                  order: () => ({
                    range: async () => ({
                      data: paths.map((p, i) => ({
                        id: `s-${i}`,
                        exam_id: "exam-1",
                        warped_image_path: p,
                      })),
                      error: null,
                      status: 200,
                    }),
                  }),
                }),
              }),
            }),
            update: dbUpdateSpy,
          };
        }
        return { update: dbUpdateSpy };
      },
      storage: {
        from: () => ({
          list: async () => ({ data: [], error: null }),
          remove: async () => ({
            data: null,
            // Outer status 400, inner statusCode "403" — must classify as RLS_DENIED!
            error: {
              name: "StorageApiError",
              status: 400,
              statusCode: "403",
              message: "Forbidden",
            },
          }),
        }),
      },
    } as unknown as TypedSupabaseClient;

    const svc = createStorageTtlService({ client: mockClient });
    const res = await svc.clearExamPhotos("exam-1");

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("RLS_DENIED");
      expect(res.partialResult.storageCleared).toBe(false);
      // All 120 paths (100 in failed chunk + 20 unattempted trailing) preserved
      expect(res.partialResult.failedPaths).toHaveLength(120);
    }
    // DB updates MUST NOT have been called
    expect(dbUpdateSpy).not.toHaveBeenCalled();
  });

  it("RED-11a: enforces strict >30d UTC boundary on exam.created_at including 0-photo expired exams", async () => {
    const nowUtcMs = Date.parse("2026-12-23T00:00:00.000Z");

    const under30d = makeExam({
      id: "e-under",
      created_at: new Date(nowUtcMs - PHOTO_TTL_MS + 1000).toISOString(), // 29d 23h 59m 59s
    });
    const exact30d = makeExam({
      id: "e-exact",
      created_at: new Date(nowUtcMs - PHOTO_TTL_MS).toISOString(), // 30d 00h 00m 00s
    });
    const over30d = makeExam({
      id: "e-over",
      created_at: new Date(nowUtcMs - PHOTO_TTL_MS - 1000).toISOString(), // 30d 00h 00m 01s
    });
    const alreadyCleared = makeExam({
      id: "e-cleared",
      created_at: new Date(nowUtcMs - PHOTO_TTL_MS - 86_400_000).toISOString(),
      photos_cleared_at: "2026-12-01T00:00:00Z",
    });

    expect(isEligibleForAutoPurge(under30d, nowUtcMs)).toBe(false);
    expect(isEligibleForAutoPurge(exact30d, nowUtcMs)).toBe(false);
    expect(isEligibleForAutoPurge(over30d, nowUtcMs)).toBe(true);
    expect(isEligibleForAutoPurge(alreadyCleared, nowUtcMs)).toBe(false);

    // Run auto-purge on 0-photo expired exam -> should stamp photos_cleared_at cleanly
    const stampedExamIds: string[] = [];
    const mockClient = {
      from: (table: string) => {
        if (table === "exams") {
          return {
            select: () => ({
              order: () => ({
                order: () => ({
                  range: async () => ({
                    data: [under30d, exact30d, over30d, alreadyCleared],
                    error: null,
                    status: 200,
                  }),
                }),
              }),
            }),
            update: (payload: Record<string, unknown>) => ({
              eq: (_col: string, id: string) => ({
                is: () => ({
                  select: () => ({
                    maybeSingle: async () => {
                      stampedExamIds.push(id);
                      return {
                        data: {
                          ...over30d,
                          id,
                          photos_cleared_at: payload.photos_cleared_at,
                        },
                        error: null,
                        status: 200,
                      };
                    },
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "submissions") {
          return {
            select: () => ({
              eq: () => ({
                not: () => ({
                  order: () => ({
                    range: async () => ({
                      data: [],
                      error: null,
                      status: 200,
                    }),
                  }),
                }),
              }),
            }),
            update: () => ({
              eq: () => ({
                not: () => ({
                  select: async () => ({
                    data: [],
                    count: 0,
                    error: null,
                    status: 200,
                  }),
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
      storage: {
        from: () => ({
          list: async () => ({ data: [], error: null }),
          remove: vi.fn(),
        }),
      },
    } as unknown as TypedSupabaseClient;

    const svc = createStorageTtlService({
      client: mockClient,
      nowMs: () => nowUtcMs,
    });
    const batchRes = await svc.runAutoPurgeEligibleExams();
    expect(batchRes.ok).toBe(true);
    if (batchRes.ok) {
      expect(batchRes.data.purgedExams).toHaveLength(1);
      expect(batchRes.data.purgedExams[0]?.examId).toBe("e-over");
      expect(batchRes.data.failedExams).toHaveLength(0);
    }
    expect(stampedExamIds).toEqual(["e-over"]);
  });

  it("Validator #5: ignores cross-exam warped_image_path DB rows so clearExamPhotos never deletes another exam's folder", async () => {
    const removedBatches: string[][] = [];

    const mockClient = {
      from: (table: string) => {
        if (table === "submissions") {
          return {
            select: () => ({
              eq: () => ({
                not: () => ({
                  order: () => ({
                    range: async () => ({
                      data: [
                        {
                          id: "s-valid",
                          exam_id: "exam-1",
                          warped_image_path: "exam-1/s-valid.jpg",
                        },
                        {
                          id: "s-cross-exam",
                          exam_id: "exam-1",
                          warped_image_path: "exam-2/victim.jpg",
                        },
                      ],
                      error: null,
                      status: 200,
                    }),
                  }),
                }),
              }),
            }),
            update: () => ({
              eq: () => ({
                not: () => ({
                  select: async () => ({
                    data: [{ id: "s-valid" }, { id: "s-cross-exam" }],
                    count: 2,
                    error: null,
                    status: 200,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "exams") {
          return {
            update: () => ({
              eq: () => ({
                is: () => ({
                  select: () => ({
                    maybeSingle: async () => ({
                      data: makeExam({
                        id: "exam-1",
                        photos_cleared_at: "2026-12-23T00:00:00.000Z",
                      }),
                      error: null,
                      status: 200,
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
      storage: {
        from: () => ({
          list: async () => ({ data: [], error: null }),
          remove: async (paths: string[]) => {
            removedBatches.push(paths);
            return { data: [], error: null };
          },
        }),
      },
    } as unknown as TypedSupabaseClient;

    const svc = createStorageTtlService({ client: mockClient });
    const res = await svc.clearExamPhotos("exam-1");
    expect(res.ok).toBe(true);
    expect(removedBatches).toEqual([["exam-1/s-valid.jpg"]]);
  });
});
