import {
  PDF_BUILD_TIMEOUT_MS,
  PDF_PROTOCOL_VERSION,
  isJpegMagicBytes,
  type PdfBuildPageInput,
  type PdfWorkerErrorCode,
  type PdfWorkerInboundMessage,
  type PdfWorkerOutboundMessage,
  type SortedExportSubmissionEntry,
} from "@/domain/pdfExportHelpers";
import type { AnswerKeySlice } from "@/domain/scoring";
import type { Zg60Layout } from "@/domain/zg60Layout";
import { WARPED_SHEETS_BUCKET } from "@/services/database.types";
import { readErrorNameCrossRealm } from "@/services/postgrestError";
import {
  classifyStorageError,
  isValidWarpedStoragePath,
  type SubmissionsServiceError,
} from "@/services/submissionsService";
import {
  SupabaseConfigError,
  getSupabaseClient,
  type TypedSupabaseClient,
} from "@/services/supabaseClient";

export interface PdfExportProgress {
  readonly completedPages: number;
  readonly totalPages: number;
  readonly message: string;
}

export type PdfExportErrorCode =
  | PdfWorkerErrorCode
  | "CANCELLED"
  | "DISPOSED"
  | "AUTH_REQUIRED"
  | "RLS_DENIED"
  | "PAUSED_OR_UNREACHABLE"
  | "ALL_PHOTOS_UNAVAILABLE"
  | "CONFIG_ERROR"
  | "UNKNOWN_ERROR";

export interface PdfExportError {
  readonly code: PdfExportErrorCode;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly rawError?: unknown;
}

export type PdfExportResult =
  | {
      readonly ok: true;
      readonly data: {
        readonly pdfBuffer: ArrayBuffer;
        readonly pageCount: number;
        readonly missingPhotoCount: number;
        readonly byteLength: number;
      };
    }
  | {
      readonly ok: false;
      readonly error: PdfExportError;
    };

export interface PdfBuildJobRequest {
  readonly examTitle: string;
  readonly itemCount: number;
  readonly layout: Zg60Layout;
  readonly answerKeys: readonly AnswerKeySlice[];
  readonly pages: readonly PdfBuildPageInput[];
}

export interface PdfExportClientDependencies {
  readonly workerFactory?: () => Worker;
  readonly timeoutMs?: number;
}

export interface PdfExportClient {
  buildPdf(
    request: PdfBuildJobRequest,
    callbacks?: {
      readonly onProgress?: (progress: PdfExportProgress) => void;
    },
  ): Promise<PdfExportResult>;
  cancelActive(): void;
  dispose(): void;
}

function defaultPdfWorkerFactory(): Worker {
  return new Worker(new URL("../workers/pdf.worker.ts", import.meta.url), {
    type: "module",
  });
}

function readEventMessage(event: unknown, fallback: string): string {
  if (typeof event === "object" && event !== null) {
    const rec = event as Record<string, unknown>;
    if (typeof rec.message === "string" && rec.message.trim().length > 0) {
      return rec.message;
    }
  }
  return fallback;
}

function isArrayBufferCrossRealm(value: unknown): value is ArrayBuffer {
  return Object.prototype.toString.call(value) === "[object ArrayBuffer]";
}

function readBlobAsArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") {
    return blob.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (isArrayBufferCrossRealm(reader.result)) {
        resolve(reader.result);
      } else {
        reject(new Error("FileReader did not return an ArrayBuffer."));
      }
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error("Unable to read downloaded JPEG blob."));
    };
    reader.readAsArrayBuffer(blob);
  });
}

export type DownloadWarpedJpegFn = (
  path: string,
) => Promise<
  | { readonly ok: true; readonly buffer: ArrayBuffer }
  | { readonly ok: false; readonly error: SubmissionsServiceError }
>;

export async function downloadSubmissionJpegsForPdf(input: {
  readonly client?: TypedSupabaseClient;
  readonly downloadWarpedJpeg?: DownloadWarpedJpegFn;
  readonly entries: readonly SortedExportSubmissionEntry[];
  readonly isCancelled?: () => boolean;
}): Promise<
  | {
      readonly ok: true;
      readonly data: {
        readonly pages: readonly PdfBuildPageInput[];
        readonly missingPhotoCount: number;
      };
    }
  | {
      readonly ok: false;
      readonly error: PdfExportError;
    }
> {
  if (input.entries.length === 0) {
    return {
      ok: false,
      error: {
        code: "EMPTY_PAGES",
        userMessage: "No scanned sheets available to export.",
        retryable: false,
      },
    };
  }

  let resolvedClient: TypedSupabaseClient | null = input.client ?? null;
  if (!input.downloadWarpedJpeg && !resolvedClient) {
    try {
      resolvedClient = getSupabaseClient();
    } catch (err) {
      const isConfig =
        err instanceof SupabaseConfigError ||
        readErrorNameCrossRealm(err) === "SupabaseConfigError";
      return {
        ok: false,
        error: {
          code: isConfig ? "CONFIG_ERROR" : "UNKNOWN_ERROR",
          userMessage: isConfig
            ? "Supabase is not configured. Configure environment variables to export PDFs."
            : "Unable to initialize storage client for PDF export.",
          retryable: false,
          rawError: err,
        },
      };
    }
  }

  const downloadOne: DownloadWarpedJpegFn =
    input.downloadWarpedJpeg ??
    (async (path: string) => {
      try {
        const res = await resolvedClient!.storage
          .from(WARPED_SHEETS_BUCKET)
          .download(path);
        if (res.error) {
          return {
            ok: false,
            error: classifyStorageError(res.error, "storage_download"),
          };
        }
        if (!res.data) {
          return {
            ok: false,
            error: classifyStorageError(
              { statusCode: "404", message: "Object not found" },
              "storage_download",
            ),
          };
        }
        const buffer = await readBlobAsArrayBuffer(res.data);
        return { ok: true, buffer };
      } catch (err) {
        return {
          ok: false,
          error: classifyStorageError(err, "storage_download"),
        };
      }
    });

  const pages: PdfBuildPageInput[] = [];
  let missingPhotoCount = 0;

  for (const entry of input.entries) {
    if (input.isCancelled?.()) {
      return {
        ok: false,
        error: {
          code: "CANCELLED",
          userMessage: "PDF export cancelled.",
          retryable: false,
        },
      };
    }

    const { submission } = entry;
    const rawPath = submission.warped_image_path;

    let jpegBuffer: ArrayBuffer | null = null;
    let photoUnavailableReason: string | null = null;

    if (!rawPath || !isValidWarpedStoragePath(rawPath)) {
      photoUnavailableReason = "Warped sheet image path is missing.";
    } else {
      const dl = await downloadOne(rawPath);
      if (!dl.ok) {
        if (dl.error.code === "NOT_FOUND") {
          photoUnavailableReason = "Sheet image unavailable in storage.";
        } else if (dl.error.code === "AUTH_REQUIRED") {
          return {
            ok: false,
            error: {
              code: "AUTH_REQUIRED",
              userMessage: dl.error.userMessage,
              retryable: false,
              rawError: dl.error.rawError,
            },
          };
        } else if (dl.error.code === "RLS_DENIED") {
          return {
            ok: false,
            error: {
              code: "RLS_DENIED",
              userMessage: dl.error.userMessage,
              retryable: false,
              rawError: dl.error.rawError,
            },
          };
        } else if (dl.error.code === "PAUSED_OR_UNREACHABLE") {
          return {
            ok: false,
            error: {
              code: "PAUSED_OR_UNREACHABLE",
              userMessage: dl.error.userMessage,
              retryable: true,
              rawError: dl.error.rawError,
            },
          };
        } else if (dl.error.code === "CONFIG_ERROR") {
          return {
            ok: false,
            error: {
              code: "CONFIG_ERROR",
              userMessage: dl.error.userMessage,
              retryable: false,
              rawError: dl.error.rawError,
            },
          };
        } else {
          return {
            ok: false,
            error: {
              code: "UNKNOWN_ERROR",
              userMessage: dl.error.userMessage,
              retryable: dl.error.retryable,
              rawError: dl.error.rawError,
            },
          };
        }
      } else if (!isJpegMagicBytes(dl.buffer)) {
        photoUnavailableReason = "Stored image is not a valid JPEG.";
      } else {
        jpegBuffer = dl.buffer;
      }
    }

    if (jpegBuffer === null) {
      missingPhotoCount += 1;
    }

    pages.push({
      submissionId: submission.id,
      studentName: entry.studentName,
      section: entry.section,
      set: submission.set,
      scoreRaw: submission.score_raw,
      scorePct: submission.score_pct,
      status: submission.status,
      flags: submission.flags,
      answers: submission.answers,
      jpegBuffer,
      photoUnavailableReason,
    });
  }

  if (missingPhotoCount === pages.length) {
    return {
      ok: false,
      error: {
        code: "ALL_PHOTOS_UNAVAILABLE",
        userMessage:
          "All sheet photos for this exam are unavailable or corrupt. Use CSV export instead.",
        retryable: false,
      },
    };
  }

  return {
    ok: true,
    data: {
      pages,
      missingPhotoCount,
    },
  };
}

/**
 * Lazy, StrictMode-safe PDF Web Worker client.
 * Callers MUST instantiate and dispose this client inside the same `useEffect`.
 */
export function createPdfExportClient(
  deps: PdfExportClientDependencies = {},
): PdfExportClient {
  const workerFactory = deps.workerFactory ?? defaultPdfWorkerFactory;
  const timeoutMs = deps.timeoutMs ?? PDF_BUILD_TIMEOUT_MS;

  let disposed = false;
  let jobCounter = 0;
  let activeWorker: Worker | null = null;
  let activeJobId: string | null = null;
  let activeTimer: ReturnType<typeof setTimeout> | null = null;
  let activeResolve: ((result: PdfExportResult) => void) | null = null;

  const cleanupActive = (terminateWorker: boolean) => {
    if (activeTimer !== null) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
    if (activeWorker) {
      activeWorker.onmessage = null;
      activeWorker.onerror = null;
      activeWorker.onmessageerror = null;
      if (terminateWorker) {
        try {
          activeWorker.terminate();
        } catch {
          // Ignore terminate errors on already-dead workers
        }
        activeWorker = null;
      }
    }
    activeJobId = null;
    activeResolve = null;
  };

  const settleActive = (result: PdfExportResult, terminateWorker: boolean) => {
    const resolve = activeResolve;
    cleanupActive(terminateWorker);
    resolve?.(result);
  };

  return {
    buildPdf: (request, callbacks) => {
      if (disposed) {
        return Promise.resolve({
          ok: false,
          error: {
            code: "DISPOSED",
            userMessage: "PDF export client has been disposed.",
            retryable: false,
          },
        });
      }

      if (request.pages.length === 0) {
        return Promise.resolve({
          ok: false,
          error: {
            code: "EMPTY_PAGES",
            userMessage: "No scanned sheets available to export.",
            retryable: false,
          },
        });
      }

      // Cancel any stale active job cleanly before starting a new one
      if (activeResolve) {
        settleActive(
          {
            ok: false,
            error: {
              code: "CANCELLED",
              userMessage: "Previous PDF build was superseded.",
              retryable: false,
            },
          },
          true,
        );
      }

      jobCounter += 1;
      const jobId = `pdf-job-${jobCounter}`;
      activeJobId = jobId;

      return new Promise<PdfExportResult>((resolve) => {
        activeResolve = resolve;

        let worker: Worker;
        try {
          // Lazy spawn on first build
          worker = activeWorker ?? workerFactory();
          activeWorker = worker;
        } catch (err) {
          settleActive(
            {
              ok: false,
              error: {
                code: "WORKER_ERROR",
                userMessage: "Unable to start PDF worker in this browser.",
                retryable: false,
                rawError: err,
              },
            },
            true,
          );
          return;
        }

        activeTimer = setTimeout(() => {
          if (activeJobId !== jobId) return;
          settleActive(
            {
              ok: false,
              error: {
                code: "TIMEOUT",
                userMessage:
                  "PDF compilation timed out. Try exporting again or reduce open tabs.",
                retryable: true,
              },
            },
            true,
          );
        }, timeoutMs);

        worker.onmessage = (event: MessageEvent<PdfWorkerOutboundMessage>) => {
          const msg = event.data;
          if (
            !msg ||
            msg.protocolVersion !== PDF_PROTOCOL_VERSION ||
            msg.jobId !== jobId
          ) {
            return;
          }

          if (msg.type === "progress") {
            callbacks?.onProgress?.({
              completedPages: msg.completedPages,
              totalPages: msg.totalPages,
              message: msg.message,
            });
            return;
          }

          if (msg.type === "done") {
            settleActive(
              {
                ok: true,
                data: {
                  pdfBuffer: msg.pdfBuffer,
                  pageCount: msg.pageCount,
                  missingPhotoCount: msg.missingPhotoCount,
                  byteLength: msg.byteLength,
                },
              },
              false,
            );
            return;
          }

          if (msg.type === "error") {
            settleActive(
              {
                ok: false,
                error: {
                  code: msg.code,
                  userMessage: msg.message,
                  retryable:
                    msg.code !== "EMPTY_PAGES" &&
                    msg.code !== "ALL_PHOTOS_UNAVAILABLE",
                },
              },
              true,
            );
          }
        };

        worker.onerror = (event: ErrorEvent) => {
          if (activeJobId !== jobId) return;
          settleActive(
            {
              ok: false,
              error: {
                code: "WORKER_ERROR",
                userMessage: readEventMessage(
                  event,
                  "PDF worker encountered an unexpected error.",
                ),
                retryable: true,
                rawError: event,
              },
            },
            true,
          );
        };

        worker.onmessageerror = (event: MessageEvent) => {
          if (activeJobId !== jobId) return;
          settleActive(
            {
              ok: false,
              error: {
                code: "WORKER_ERROR",
                userMessage: "PDF worker message could not be deserialized.",
                retryable: true,
                rawError: event,
              },
            },
            true,
          );
        };

        const inbound: PdfWorkerInboundMessage = {
          type: "build",
          protocolVersion: PDF_PROTOCOL_VERSION,
          jobId,
          examTitle: request.examTitle,
          itemCount: request.itemCount,
          pageSize: "A4",
          layout: request.layout,
          answerKeys: request.answerKeys,
          pages: request.pages,
        };

        const transferables: Transferable[] = [];
        for (const p of request.pages) {
          if (p.jpegBuffer && isArrayBufferCrossRealm(p.jpegBuffer)) {
            transferables.push(p.jpegBuffer);
          }
        }

        try {
          worker.postMessage(inbound, transferables);
        } catch (err) {
          settleActive(
            {
              ok: false,
              error: {
                code: "WORKER_ERROR",
                userMessage: "Failed to dispatch PDF build job to worker.",
                retryable: true,
                rawError: err,
              },
            },
            true,
          );
        }
      });
    },

    cancelActive: () => {
      if (activeWorker && activeJobId) {
        try {
          const cancelMsg: PdfWorkerInboundMessage = {
            type: "cancel",
            protocolVersion: PDF_PROTOCOL_VERSION,
            jobId: activeJobId,
          };
          activeWorker.postMessage(cancelMsg);
        } catch {
          // Ignore postMessage failure prior to terminate
        }
      }
      if (activeResolve) {
        settleActive(
          {
            ok: false,
            error: {
              code: "CANCELLED",
              userMessage: "PDF export cancelled.",
              retryable: false,
            },
          },
          true,
        );
      } else {
        cleanupActive(true);
      }
    },

    dispose: () => {
      disposed = true;
      if (activeResolve) {
        settleActive(
          {
            ok: false,
            error: {
              code: "DISPOSED",
              userMessage: "PDF export cancelled.",
              retryable: false,
            },
          },
          true,
        );
      } else {
        cleanupActive(true);
      }
    },
  };
}
