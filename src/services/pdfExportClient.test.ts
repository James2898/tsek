import { StrictMode, createElement, useEffect } from "react";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  PDF_PROTOCOL_VERSION,
  isJpegMagicBytes,
  type PdfWorkerInboundMessage,
  type PdfWorkerOutboundMessage,
} from "@/domain/pdfExportHelpers";
import { DEFAULT_ZG60_LAYOUT } from "@/domain/zg60Layout";
import type { SubmissionRow } from "@/services/database.types";
import {
  createPdfExportClient,
  downloadSubmissionJpegsForPdf,
} from "@/services/pdfExportClient";
import type { TypedSupabaseClient } from "@/services/supabaseClient";

class FakePdfWorker {
  onmessage: ((ev: MessageEvent<PdfWorkerOutboundMessage>) => void) | null =
    null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  onmessageerror: ((ev: MessageEvent) => void) | null = null;
  posted: PdfWorkerInboundMessage[] = [];
  terminated = false;

  postMessage(msg: PdfWorkerInboundMessage) {
    this.posted.push(msg);
  }
  terminate() {
    this.terminated = true;
  }
}

function makeSub(
  overrides: Partial<SubmissionRow> = {},
): SubmissionRow & { readonly status: "ok" | "flagged" | "resolved" } {
  return {
    id: "sub-1",
    exam_id: "exam-1",
    student_id: "stu-1",
    set: "A",
    answers: Array.from({ length: 60 }, () => "A"),
    per_bubble_confidence: {},
    score_raw: 5,
    score_pct: 100,
    status: "ok",
    flags: [],
    warped_image_path: "exam-1/sub-1.jpg",
    source_filename: null,
    exif_captured_at: null,
    created_at: "2026-12-20T09:00:00Z",
    updated_at: "2026-12-20T09:00:00Z",
    ...overrides,
  } as SubmissionRow & { readonly status: "ok" | "flagged" | "resolved" };
}

describe("pdfExportClient — StrictMode lifecycle, error routing & cross-realm buffers", () => {
  it("RED-6a: creates/subscribes/disposes worker inside single StrictMode useEffect and handles worker errors/timeouts", async () => {
    const workers: FakePdfWorker[] = [];
    const workerFactory = vi.fn(() => {
      const w = new FakePdfWorker();
      workers.push(w);
      return w as unknown as Worker;
    });

    const createdClients: ReturnType<typeof createPdfExportClient>[] = [];

    function StrictHarness() {
      useEffect(() => {
        const client = createPdfExportClient({
          workerFactory,
          timeoutMs: 50,
        });
        createdClients.push(client);
        return () => client.dispose();
      }, []);
      return null;
    }

    const { unmount } = render(
      createElement(StrictMode, null, createElement(StrictHarness)),
    );

    // Lazy spawn: zero workers created until buildPdf() is called
    expect(workerFactory).toHaveBeenCalledTimes(0);

    // Last mounted client is active after StrictMode double-mount
    const activeClient = createdClients[createdClients.length - 1]!;
    const buildPromise = activeClient.buildPdf({
      examTitle: "Midterm",
      itemCount: 5,
      layout: DEFAULT_ZG60_LAYOUT,
      answerKeys: [{ set: "A", answers: ["A", "A", "A", "A", "A"] }],
      pages: [
        {
          submissionId: "sub-1",
          studentName: "Ana Sample",
          section: "10-A",
          set: "A",
          scoreRaw: 5,
          scorePct: 100,
          status: "ok",
          flags: [],
          answers: ["A", "A", "A", "A", "A"],
          jpegBuffer: null,
        },
      ],
    });

    expect(workerFactory).toHaveBeenCalledTimes(1);
    const worker = workers[0]!;
    // Simulate worker crash via onerror
    worker.onerror?.({ message: "WASM OOM" } as ErrorEvent);

    const res = await buildPromise;
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("WORKER_ERROR");
    }
    expect(worker.terminated).toBe(true);

    unmount();
  });

  it("RED-7a: renders placeholder page on partial 404 image fetch and aborts if all sheets fail", async () => {
    const validJpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const validBlob = new Blob([validJpegBytes], { type: "image/jpeg" });

    const mockClientPartial = {
      storage: {
        from: () => ({
          download: async (path: string) => {
            if (path.endsWith("sub-2.jpg")) {
              return {
                data: null,
                error: {
                  name: "StorageApiError",
                  status: 400,
                  statusCode: "404",
                  message: "Object not found",
                },
              };
            }
            return { data: validBlob, error: null };
          },
        }),
      },
    } as unknown as TypedSupabaseClient;

    const partialRes = await downloadSubmissionJpegsForPdf({
      client: mockClientPartial,
      entries: [
        {
          submission: makeSub({ id: "sub-1", warped_image_path: "exam-1/sub-1.jpg" }),
          studentName: "Ana",
          section: "10-A",
          isMatched: true,
        },
        {
          submission: makeSub({ id: "sub-2", warped_image_path: "exam-1/sub-2.jpg" }),
          studentName: "Ben",
          section: "10-A",
          isMatched: true,
        },
      ],
    });

    expect(partialRes.ok).toBe(true);
    if (partialRes.ok) {
      expect(partialRes.data.pages).toHaveLength(2);
      expect(partialRes.data.pages[0]?.jpegBuffer).not.toBeNull();
      expect(partialRes.data.pages[1]?.jpegBuffer).toBeNull();
      expect(partialRes.data.missingPhotoCount).toBe(1);
    }

    // All sheets fail -> abort without downloading a broken PDF
    const mockClientAllFail = {
      storage: {
        from: () => ({
          download: async () => ({
            data: null,
            error: {
              name: "StorageApiError",
              status: 400,
              statusCode: "404",
              message: "Object not found",
            },
          }),
        }),
      },
    } as unknown as TypedSupabaseClient;

    const allFailRes = await downloadSubmissionJpegsForPdf({
      client: mockClientAllFail,
      entries: [
        {
          submission: makeSub({ id: "sub-1", warped_image_path: "exam-1/sub-1.jpg" }),
          studentName: "Ana",
          section: "10-A",
          isMatched: true,
        },
      ],
    });

    expect(allFailRes.ok).toBe(false);
    if (!allFailRes.ok) {
      expect(allFailRes.error.code).toBe("ALL_PHOTOS_UNAVAILABLE");
    }
  });

  it("RED-7b: routes 401 storage_download to AUTH_REQUIRED and 403 to RLS_DENIED", async () => {
    const makeClientWithStatus = (statusCode: string) =>
      ({
        storage: {
          from: () => ({
            download: async () => ({
              data: null,
              error: {
                name: "StorageApiError",
                status: 400,
                statusCode,
                message: statusCode === "401" ? "JWT expired" : "Forbidden",
              },
            }),
          }),
        },
      }) as unknown as TypedSupabaseClient;

    const res401 = await downloadSubmissionJpegsForPdf({
      client: makeClientWithStatus("401"),
      entries: [
        {
          submission: makeSub(),
          studentName: "Ana",
          section: "10-A",
          isMatched: true,
        },
      ],
    });
    expect(res401.ok).toBe(false);
    if (!res401.ok) {
      expect(res401.error.code).toBe("AUTH_REQUIRED");
    }

    const res403 = await downloadSubmissionJpegsForPdf({
      client: makeClientWithStatus("403"),
      entries: [
        {
          submission: makeSub(),
          studentName: "Ana",
          section: "10-A",
          isMatched: true,
        },
      ],
    });
    expect(res403.ok).toBe(false);
    if (!res403.ok) {
      expect(res403.error.code).toBe("RLS_DENIED");
    }
  });

  it("RED-8b: validates downloaded JPEG buffers using cross-realm ArrayBuffer.isView checks", () => {
    const valid = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const invalid = new Uint8Array([0x89, 0x50, 0x4e, 0x47]); // PNG header
    const tooShort = new Uint8Array([0xff, 0xd8]);

    expect(isJpegMagicBytes(valid)).toBe(true);
    expect(isJpegMagicBytes(valid.buffer)).toBe(true);
    expect(isJpegMagicBytes(new DataView(valid.buffer))).toBe(true);
    expect(isJpegMagicBytes(invalid)).toBe(false);
    expect(isJpegMagicBytes(tooShort)).toBe(false);
    expect(PDF_PROTOCOL_VERSION).toBe(1);
  });

  it("Validator #6: aborts on CONFIG_ERROR or unexpected 500 storage errors instead of emitting placeholder pages", async () => {
    const validJpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

    const res500 = await downloadSubmissionJpegsForPdf({
      downloadWarpedJpeg: async (path) => {
        if (path.endsWith("sub-2.jpg")) {
          return {
            ok: false,
            error: {
              code: "UNKNOWN_DB_ERROR",
              sqlState: null,
              httpStatus: 500,
              userMessage: "Storage backend failed.",
              retryable: true,
              constraint: null,
              rawError: { status: 500 },
              stage: "storage_download",
              orphanStoragePath: null,
            },
          };
        }
        return { ok: true, buffer: validJpegBytes.buffer };
      },
      entries: [
        {
          submission: makeSub({
            id: "sub-1",
            warped_image_path: "exam-1/sub-1.jpg",
          }),
          studentName: "Ana",
          section: "10-A",
          isMatched: true,
        },
        {
          submission: makeSub({
            id: "sub-2",
            warped_image_path: "exam-1/sub-2.jpg",
          }),
          studentName: "Ben",
          section: "10-A",
          isMatched: true,
        },
      ],
    });

    expect(res500.ok).toBe(false);
    if (!res500.ok) {
      expect(res500.error.code).toBe("UNKNOWN_ERROR");
      expect(res500.error.retryable).toBe(true);
    }

    const resConfig = await downloadSubmissionJpegsForPdf({
      downloadWarpedJpeg: async () => ({
        ok: false,
        error: {
          code: "CONFIG_ERROR",
          sqlState: null,
          httpStatus: null,
          userMessage: "Supabase not configured.",
          retryable: false,
          constraint: null,
          rawError: null,
          stage: "storage_download",
          orphanStoragePath: null,
        },
      }),
      entries: [
        {
          submission: makeSub({
            id: "sub-1",
            warped_image_path: "exam-1/sub-1.jpg",
          }),
          studentName: "Ana",
          section: "10-A",
          isMatched: true,
        },
      ],
    });

    expect(resConfig.ok).toBe(false);
    if (!resConfig.ok) {
      expect(resConfig.error.code).toBe("CONFIG_ERROR");
      expect(resConfig.error.retryable).toBe(false);
    }
  });
});
