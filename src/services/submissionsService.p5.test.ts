import { describe, expect, it, vi } from "vitest";
import type { SubmissionRow } from "@/services/database.types";
import {
  classifyStorageError,
  createSubmissionsService,
} from "@/services/submissionsService";
import type { TypedSupabaseClient } from "@/services/supabaseClient";

function makeSubmission(overrides: Partial<SubmissionRow> = {}): SubmissionRow {
  return {
    id: "sub-1",
    exam_id: "exam-1",
    student_id: "stu-1",
    set: "A",
    answers: Array.from<string>({ length: 60 }).fill("A"),
    per_bubble_confidence: {},
    score_raw: 10,
    score_pct: 100,
    status: "flagged",
    flags: ["DUPLICATE_STUDENT"],
    warped_image_path: "exam-1/sub-1.jpg",
    source_filename: null,
    exif_captured_at: "2026-12-20T09:00:00Z",
    created_at: "2026-12-20T09:05:00Z",
    updated_at: "2026-12-20T09:05:00Z",
    ...overrides,
  };
}

describe("submissionsService Phase 5 extensions (P5.1 + P5.2)", () => {
  it("BUG-003 (AC-5, AC-21): classifyStorageError reads statusCode before outer status for storage_signed_url and storage_remove", () => {
    const authErr = classifyStorageError(
      { status: 400, statusCode: "401", message: "Invalid JWT" },
      "storage_signed_url",
    );
    expect(authErr.code).toBe("AUTH_REQUIRED");
    expect(authErr.stage).toBe("storage_signed_url");
    expect(authErr.httpStatus).toBe(401);

    const rlsErr = classifyStorageError(
      { status: 400, statusCode: "403", message: "Forbidden" },
      "storage_remove",
    );
    expect(rlsErr.code).toBe("RLS_DENIED");
    expect(rlsErr.stage).toBe("storage_remove");
    expect(rlsErr.httpStatus).toBe(403);

    const notFoundErr = classifyStorageError(
      { status: 400, statusCode: "404", message: "Object not found" },
      "storage_signed_url",
    );
    expect(notFoundErr.code).toBe("NOT_FOUND");
    expect(notFoundErr.stage).toBe("storage_signed_url");
  });

  it("BUG-019 (AC-21): applyDuplicateFlags appends trailing unattempted updates onto failed[] on early AUTH_REQUIRED break", async () => {
    const updateCalls: string[] = [];
    const client = {
      from: () => ({
        update: () => ({
          eq: (_col: string, val: string) => {
            if (_col === "id") updateCalls.push(val);
            return {
              eq: () => ({
                select: () => ({
                  single: async () => ({
                    data: null,
                    error: { code: "PGRST301", message: "JWT expired" },
                    status: 401,
                  }),
                }),
              }),
            };
          },
        }),
      }),
    } as unknown as TypedSupabaseClient;

    const svc = createSubmissionsService({ client });
    const res = await svc.applyDuplicateFlags("exam-1", [
      { id: "sub-1", flags: ["DUPLICATE_STUDENT", "BLANK_ITEM:1"], status: "flagged" },
      { id: "sub-2", flags: ["DUPLICATE_STUDENT", "LOW_CONFIDENCE:2"], status: "flagged" },
      { id: "sub-3", flags: ["DUPLICATE_STUDENT"], status: "flagged" },
    ]);

    expect(updateCalls).toEqual(["sub-1"]); // broke early after first failure
    expect(res.abortedReason).toBe("AUTH_REQUIRED");
    expect(res.failed).toHaveLength(3);
    expect(res.failed.map((f) => f.submissionId)).toEqual([
      "sub-1",
      "sub-2",
      "sub-3",
    ]);
    // BUG-017: full canonical flags preserved on trailing items
    expect(res.failed[1]!.flags).toEqual([
      "DUPLICATE_STUDENT",
      "LOW_CONFIDENCE:2",
    ]);
    expect(res.failed[1]!.status).toBe("flagged");
  });

  it("RED #6 (AC-18): resolveDuplicateGroup deletes DB losers BEFORE Storage.remove, protects shared winner path, and handles post-DB Storage failure without rollback", async () => {
    const callOrder: string[] = [];
    const removedPaths: string[] = [];

    const winner = makeSubmission({
      id: "sub-win",
      student_id: "stu-1",
      warped_image_path: "exam-1/shared.jpg",
      flags: ["DUPLICATE_STUDENT"],
      status: "flagged",
    });
    const loserShared = makeSubmission({
      id: "sub-lose-shared",
      student_id: "stu-1",
      warped_image_path: "exam-1/shared.jpg", // same as winner -> MUST NOT delete
      flags: ["DUPLICATE_STUDENT"],
      status: "flagged",
    });
    const loserOwn = makeSubmission({
      id: "sub-lose-own",
      student_id: "stu-1",
      warped_image_path: "exam-1/loser.jpg",
      flags: ["DUPLICATE_STUDENT"],
      status: "flagged",
    });

    const winnerUpdated: SubmissionRow = {
      ...winner,
      flags: [],
      status: "resolved",
    };

    const client = {
      from: (table: string) => {
        if (table !== "submissions") throw new Error(`Unexpected table ${table}`);
        return {
          delete: () => ({
            eq: () => ({
              in: () => ({
                select: async () => {
                  callOrder.push("db_delete");
                  return {
                    data: [
                      { id: loserShared.id, warped_image_path: loserShared.warped_image_path },
                      { id: loserOwn.id, warped_image_path: loserOwn.warped_image_path },
                    ],
                    error: null,
                    status: 200,
                  };
                },
              }),
            }),
          }),
          select: () => ({
            eq: () => ({
              eq: () => ({
                neq: async () => {
                  callOrder.push("db_recheck");
                  return {
                    data: [{ id: winner.id }],
                    error: null,
                    status: 200,
                  };
                },
              }),
            }),
          }),
          update: (payload: { flags: string[]; status: string }) => ({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  single: async () => {
                    callOrder.push("db_update_winner");
                    expect(payload.flags).toEqual([]);
                    expect(payload.status).toBe("resolved");
                    return { data: winnerUpdated, error: null, status: 200 };
                  },
                }),
              }),
            }),
          }),
        };
      },
      storage: {
        from: () => ({
          remove: async (paths: string[]) => {
            callOrder.push("storage_remove");
            removedPaths.push(...paths);
            return { data: [], error: null };
          },
        }),
      },
    } as unknown as TypedSupabaseClient;

    const svc = createSubmissionsService({ client });
    const res = await svc.resolveDuplicateGroup({
      examId: "exam-1",
      winner,
      losers: [loserShared, loserOwn],
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(callOrder.indexOf("db_delete")).toBeLessThan(
        callOrder.indexOf("storage_remove"),
      );
      expect(removedPaths).toEqual(["exam-1/loser.jpg"]); // shared path protected!
      expect(res.data.winner.status).toBe("resolved");
      expect(res.data.winner.flags).toEqual([]);
      expect(res.data.storageWarning).toBeNull();
    }

    // DB delete failure MUST abort Storage remove and NOT update winner
    const storageRemoveSpy = vi.fn();
    const failDbClient = {
      from: () => ({
        delete: () => ({
          eq: () => ({
            in: () => ({
              select: async () => ({
                data: null,
                error: { code: "42501", message: "RLS denied" },
                status: 403,
              }),
            }),
          }),
        }),
      }),
      storage: {
        from: () => ({
          remove: storageRemoveSpy,
        }),
      },
    } as unknown as TypedSupabaseClient;

    const failDbSvc = createSubmissionsService({ client: failDbClient });
    const failDbRes = await failDbSvc.resolveDuplicateGroup({
      examId: "exam-1",
      winner,
      losers: [loserOwn],
    });
    expect(failDbRes.ok).toBe(false);
    expect(storageRemoveSpy).not.toHaveBeenCalled();

    // Post-DB Storage failure MUST still update winner and return non-blocking storageWarning
    const failStorageClient = {
      from: () => ({
        delete: () => ({
          eq: () => ({
            in: () => ({
              select: async () => ({
                data: [{ id: loserOwn.id, warped_image_path: loserOwn.warped_image_path }],
                error: null,
                status: 200,
              }),
            }),
          }),
        }),
        select: () => ({
          eq: () => ({
            eq: () => ({
              neq: async () => ({
                data: [{ id: winner.id }],
                error: null,
                status: 200,
              }),
            }),
          }),
        }),
        update: () => ({
          eq: () => ({
            eq: () => ({
              select: () => ({
                single: async () => ({
                  data: winnerUpdated,
                  error: null,
                  status: 200,
                }),
              }),
            }),
          }),
        }),
      }),
      storage: {
        from: () => ({
          remove: async () => ({
            data: null,
            error: { status: 400, statusCode: "403", message: "Forbidden" },
          }),
        }),
      },
    } as unknown as TypedSupabaseClient;

    const failStorageSvc = createSubmissionsService({ client: failStorageClient });
    const failStorageRes = await failStorageSvc.resolveDuplicateGroup({
      examId: "exam-1",
      winner,
      losers: [loserOwn],
    });
    expect(failStorageRes.ok).toBe(true);
    if (failStorageRes.ok) {
      expect(failStorageRes.data.winner.status).toBe("resolved");
      expect(failStorageRes.data.storageWarning).not.toBeNull();
      expect(failStorageRes.data.storageWarning?.failedPaths).toEqual([
        "exam-1/loser.jpg",
      ]);
      expect(failStorageRes.data.storageWarning?.error.code).toBe("RLS_DENIED");
    }
  });

  it("Regression (AC-19): dismissRejectedSubmission deletes DB row first and skips Storage.remove when warped_image_path is null", async () => {
    const storageRemoveSpy = vi.fn();
    const client = {
      from: () => ({
        delete: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: async () => ({
                    data: { id: "sub-rej", warped_image_path: null },
                    error: null,
                    status: 200,
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
      storage: {
        from: () => ({
          remove: storageRemoveSpy,
        }),
      },
    } as unknown as TypedSupabaseClient;

    const svc = createSubmissionsService({ client });
    const res = await svc.dismissRejectedSubmission("exam-1", "sub-rej");
    expect(res.ok).toBe(true);
    expect(storageRemoveSpy).not.toHaveBeenCalled();
  });

  it("Regression (AC-19): dismissRejectedSubmission WITH non-null warped_image_path deletes DB first, preserves Storage on DB error, and returns storageWarning on post-DB Storage failure", async () => {
    // 1. Happy path: DB delete runs strictly before Storage.remove
    const callOrder: string[] = [];
    const removedPaths: string[] = [];
    const okClient = {
      from: () => ({
        delete: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: async () => {
                    callOrder.push("db_delete");
                    return {
                      data: {
                        id: "sub-rej-img",
                        warped_image_path: "exam-1/sub-rej-img.jpg",
                      },
                      error: null,
                      status: 200,
                    };
                  },
                }),
              }),
            }),
          }),
        }),
      }),
      storage: {
        from: () => ({
          remove: async (paths: string[]) => {
            callOrder.push("storage_remove");
            removedPaths.push(...paths);
            return { data: [], error: null };
          },
        }),
      },
    } as unknown as TypedSupabaseClient;

    const okSvc = createSubmissionsService({ client: okClient });
    const okRes = await okSvc.dismissRejectedSubmission("exam-1", "sub-rej-img");
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(callOrder).toEqual(["db_delete", "storage_remove"]);
      expect(removedPaths).toEqual(["exam-1/sub-rej-img.jpg"]);
      expect(okRes.data.deletedId).toBe("sub-rej-img");
      expect(okRes.data.storageWarning).toBeNull();
    }

    // 2. DB failure MUST NOT call Storage.remove
    const storageRemoveSpy = vi.fn();
    const failDbClient = {
      from: () => ({
        delete: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: async () => ({
                    data: null,
                    error: { code: "42501", message: "RLS denied" },
                    status: 403,
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
      storage: {
        from: () => ({
          remove: storageRemoveSpy,
        }),
      },
    } as unknown as TypedSupabaseClient;

    const failDbSvc = createSubmissionsService({ client: failDbClient });
    const failDbRes = await failDbSvc.dismissRejectedSubmission(
      "exam-1",
      "sub-rej-img",
    );
    expect(failDbRes.ok).toBe(false);
    expect(storageRemoveSpy).not.toHaveBeenCalled();

    // 3. Post-DB Storage failure returns ok: true with non-blocking storageWarning
    const failStorageClient = {
      from: () => ({
        delete: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: "sub-rej-img",
                      warped_image_path: "exam-1/sub-rej-img.jpg",
                    },
                    error: null,
                    status: 200,
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
      storage: {
        from: () => ({
          remove: async () => ({
            data: null,
            error: { status: 400, statusCode: "403", message: "Forbidden" },
          }),
        }),
      },
    } as unknown as TypedSupabaseClient;

    const failStorageSvc = createSubmissionsService({
      client: failStorageClient,
    });
    const failStorageRes = await failStorageSvc.dismissRejectedSubmission(
      "exam-1",
      "sub-rej-img",
    );
    expect(failStorageRes.ok).toBe(true);
    if (failStorageRes.ok) {
      expect(failStorageRes.data.deletedId).toBe("sub-rej-img");
      expect(failStorageRes.data.storageWarning?.failedPaths).toEqual([
        "exam-1/sub-rej-img.jpg",
      ]);
      expect(failStorageRes.data.storageWarning?.error.code).toBe("RLS_DENIED");
    }
  });

  it("Regression (AC-18): resolveDuplicateGroup preserves deletedLoserIds and storageWarning in partialResult when Step 3 fails after Step 1 delete", async () => {
    const winner = makeSubmission({
      id: "sub-win",
      student_id: "stu-1",
      warped_image_path: "exam-1/win.jpg",
      flags: ["DUPLICATE_STUDENT"],
      status: "flagged",
    });
    const loser = makeSubmission({
      id: "sub-lose",
      student_id: "stu-1",
      warped_image_path: "exam-1/lose.jpg",
      flags: ["DUPLICATE_STUDENT"],
      status: "flagged",
    });

    const client = {
      from: () => ({
        delete: () => ({
          eq: () => ({
            in: () => ({
              select: async () => ({
                data: [{ id: loser.id, warped_image_path: loser.warped_image_path }],
                error: null,
                status: 200,
              }),
            }),
          }),
        }),
        select: () => ({
          eq: () => ({
            eq: () => ({
              neq: async () => ({
                data: [{ id: winner.id }],
                error: null,
                status: 200,
              }),
            }),
          }),
        }),
        update: () => ({
          eq: () => ({
            eq: () => ({
              select: () => ({
                single: async () => ({
                  data: null,
                  error: { message: "Failed to fetch" },
                  status: 503,
                }),
              }),
            }),
          }),
        }),
      }),
      storage: {
        from: () => ({
          remove: async () => ({
            data: null,
            error: { status: 400, statusCode: "403", message: "Forbidden" },
          }),
        }),
      },
    } as unknown as TypedSupabaseClient;

    const svc = createSubmissionsService({ client });
    const res = await svc.resolveDuplicateGroup({
      examId: "exam-1",
      winner,
      losers: [loser],
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("PAUSED_OR_UNREACHABLE");
      expect(res.partialResult?.deletedLoserIds).toEqual(["sub-lose"]);
      expect(res.partialResult?.storageWarning?.failedPaths).toEqual([
        "exam-1/lose.jpg",
      ]);
      expect(res.partialResult?.storageWarning?.error.code).toBe("RLS_DENIED");
    }
  });

  it("AC-5: createWarpedSheetSignedUrl validates path and returns signedUrl + expiresAtMs", async () => {
    const client = {
      storage: {
        from: () => ({
          createSignedUrl: async (path: string, expiresIn: number) => ({
            data: { signedUrl: `https://example.invalid/${path}?exp=${expiresIn}` },
            error: null,
          }),
        }),
      },
    } as unknown as TypedSupabaseClient;

    const svc = createSubmissionsService({ client });
    const badPath = await svc.createWarpedSheetSignedUrl("../secret.jpg");
    expect(badPath.ok).toBe(false);

    const good = await svc.createWarpedSheetSignedUrl("exam-1/sub-1.jpg", 3600);
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.data.signedUrl).toContain("exam-1/sub-1.jpg");
      expect(good.data.expiresAtMs).toBeGreaterThan(Date.now());
    }
  });
});
