import {
  OMR_PROTOCOL_VERSION,
  clampConcurrency,
  type EngineState,
  type PredecodedImagePayload,
  type ScanJobInput,
  type ScanJobRejectedResult,
  type ScanJobResult,
  type WorkerInboundMessage,
  type WorkerOutboundMessage,
} from "@/domain/omrProtocol";
import { DEFAULT_ZG60_LAYOUT, type Zg60Layout } from "@/domain/zg60Layout";

export type MainThreadHeicDecoder = (
  rawBuffer: ArrayBuffer,
) => Promise<PredecodedImagePayload>;

export interface ScannerClientDependencies {
  readonly workerFactory?: () => Worker;
  readonly concurrency?: number;
  readonly layout?: Zg60Layout;
  readonly heicMainThreadDecoder?: MainThreadHeicDecoder;
}

export interface ScannerClient {
  getEngineState(): EngineState;
  subscribeEngineState(listener: (state: EngineState) => void): () => void;
  ensureReady(): Promise<
    { readonly ok: true } | { readonly ok: false; readonly message: string }
  >;
  scanFile(input: ScanJobInput): Promise<ScanJobResult>;
  cancelJob(jobId: string): void;
  dispose(): void;
}

interface PendingJob {
  readonly input: ScanJobInput;
  readonly resolve: (result: ScanJobResult) => void;
  canceled: boolean;
}

interface WorkerSlot {
  worker: Worker | null;
  generation: number;
  phase: "idle" | "initializing" | "ready";
  initPromise: Promise<{ ok: true } | { ok: false; message: string }> | null;
  initResolve:
    | ((res: { ok: true } | { ok: false; message: string }) => void)
    | null;
  activeJob: PendingJob | null;
}

function defaultWorkerFactory(): Worker {
  return new Worker(new URL("../workers/omr.worker.ts", import.meta.url), {
    type: "module",
  });
}

function makeRejectedResult(
  jobId: string,
  rejectionFlag: ScanJobRejectedResult["rejectionFlag"],
  message: string,
  durationMs = 0,
): ScanJobRejectedResult {
  return {
    type: "scan:result",
    protocolVersion: OMR_PROTOCOL_VERSION,
    jobId,
    outcome: "rejected",
    rejectionFlag,
    message,
    exifCapturedAt: null,
    durationMs,
  };
}

function readEventErrorMessage(event: unknown, fallback: string): string {
  if (typeof event === "object" && event !== null) {
    const rec = event as Record<string, unknown>;
    if (typeof rec.message === "string" && rec.message.trim().length > 0) {
      return rec.message;
    }
  }
  return fallback;
}

function isArrayBuffer(value: unknown): value is ArrayBuffer {
  return Object.prototype.toString.call(value) === "[object ArrayBuffer]";
}

function readFileArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") {
    return file.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (isArrayBuffer(reader.result)) {
        resolve(reader.result);
      } else {
        reject(new Error("FileReader did not return an ArrayBuffer."));
      }
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error("Unable to read image file bytes."));
    };
    reader.readAsArrayBuffer(file);
  });
}

export function createScannerClient(
  deps: ScannerClientDependencies = {},
): ScannerClient {
  const workerFactory = deps.workerFactory ?? defaultWorkerFactory;
  const concurrency = clampConcurrency(deps.concurrency);
  const layout = deps.layout ?? DEFAULT_ZG60_LAYOUT;
  const heicMainThreadDecoder = deps.heicMainThreadDecoder;

  let engineState: EngineState = { status: "idle" };
  let disposed = false;
  let initCircuitOpen = false;
  let initCircuitMessage = "OMR engine failed to initialize.";
  let requestSeq = 0;
  let heicMainThreadQueue: Promise<void> = Promise.resolve();

  const listeners = new Set<(state: EngineState) => void>();
  const pendingQueue: PendingJob[] = [];
  const slots: WorkerSlot[] = Array.from({ length: concurrency }, () => ({
    worker: null,
    generation: 0,
    phase: "idle",
    initPromise: null,
    initResolve: null,
    activeJob: null,
  }));

  const rejectPendingForInitFailure = (message: string) => {
    while (pendingQueue.length > 0) {
      const queued = pendingQueue.shift()!;
      if (!queued.canceled) {
        queued.resolve(
          makeRejectedResult(queued.input.jobId, "WORKER_ERROR", message),
        );
      }
    }
  };

  const setEngineState = (next: EngineState) => {
    engineState = next;
    for (const listener of listeners) {
      try {
        listener(next);
      } catch {
        // Isolate subscriber errors
      }
    }
  };

  const terminateSlot = (slot: WorkerSlot) => {
    slot.generation += 1;
    if (slot.worker) {
      try {
        slot.worker.terminate();
      } catch {
        // Ignore terminate error on already dead worker
      }
      slot.worker = null;
    }
    slot.phase = "idle";
    slot.initPromise = null;
    slot.initResolve = null;
  };

  const handleSlotCrash = (slot: WorkerSlot, message: string) => {
    const wasInitializing = slot.phase === "initializing";
    const initResolve = slot.initResolve;
    const crashedJob = slot.activeJob;
    slot.activeJob = null;

    terminateSlot(slot);

    if (wasInitializing) {
      // Init crash circuit breaker: exit loading cleanly, never infinite-respawn
      initCircuitOpen = true;
      initCircuitMessage = message;
      setEngineState({
        status: "error",
        code: "WORKER_INIT_FAILED",
        message,
        retryable: true,
      });
      initResolve?.({ ok: false, message });
      if (crashedJob && !crashedJob.canceled) {
        crashedJob.resolve(
          makeRejectedResult(crashedJob.input.jobId, "WORKER_ERROR", message),
        );
      }
      rejectPendingForInitFailure(message);
      return;
    }

    if (crashedJob && !crashedJob.canceled) {
      crashedJob.resolve(
        makeRejectedResult(crashedJob.input.jobId, "WORKER_ERROR", message),
      );
    }

    // Drain remaining queued items on a freshly spawned Worker
    if (!disposed) {
      drainQueue();
    }
  };

  const ensureSlotReady = (
    slot: WorkerSlot,
  ): Promise<{ ok: true } | { ok: false; message: string }> => {
    if (disposed) {
      return Promise.resolve({
        ok: false,
        message: "Scanner client has been disposed.",
      });
    }
    if (initCircuitOpen) {
      return Promise.resolve({
        ok: false,
        message: initCircuitMessage,
      });
    }
    if (slot.phase === "ready" && slot.worker) {
      return Promise.resolve({ ok: true });
    }
    if (slot.initPromise) {
      return slot.initPromise;
    }

    const generation = ++slot.generation;
    const requestId = `init-${++requestSeq}`;
    slot.phase = "initializing";

    let worker: Worker;
    try {
      worker = workerFactory();
    } catch (err) {
      const msg = readEventErrorMessage(err, "Unable to spawn OMR Web Worker.");
      slot.phase = "idle";
      initCircuitOpen = true;
      initCircuitMessage = msg;
      setEngineState({
        status: "error",
        code: "WORKER_INIT_FAILED",
        message: msg,
        retryable: true,
      });
      rejectPendingForInitFailure(msg);
      return Promise.resolve({ ok: false, message: msg });
    }

    slot.worker = worker;

    setEngineState({
      status: "loading",
      stage: "opencv",
      progressPct: null,
      message: "Initializing OMR engine…",
    });

    slot.initPromise = new Promise((resolve) => {
      slot.initResolve = resolve;

      worker.onerror = (event) => {
        if (slot.generation !== generation) return;
        handleSlotCrash(
          slot,
          readEventErrorMessage(event, "OMR Web Worker crashed unexpectedly."),
        );
      };

      worker.onmessageerror = (event) => {
        if (slot.generation !== generation) return;
        handleSlotCrash(
          slot,
          readEventErrorMessage(
            event,
            "OMR Web Worker message serialization failed.",
          ),
        );
      };

      worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
        if (slot.generation !== generation) return;
        const msg = event.data;
        if (
          !msg ||
          typeof msg !== "object" ||
          msg.protocolVersion !== OMR_PROTOCOL_VERSION
        ) {
          return;
        }

        if (msg.type === "engine:loading") {
          setEngineState({
            status: "loading",
            stage: msg.stage,
            progressPct: msg.progressPct,
            message: msg.message,
          });
          return;
        }

        if (msg.type === "engine:ready") {
          initCircuitOpen = false;
          slot.phase = "ready";
          slot.initPromise = null;
          const resolver = slot.initResolve;
          slot.initResolve = null;
          setEngineState({
            status: "ready",
            cacheUsed: msg.cacheUsed,
            loadMs: msg.loadMs,
          });
          resolver?.({ ok: true });
          return;
        }

        if (msg.type === "engine:error") {
          const resolver = slot.initResolve;
          initCircuitOpen = true;
          initCircuitMessage = msg.message;
          terminateSlot(slot);
          setEngineState({
            status: "error",
            code: msg.code,
            message: msg.message,
            retryable: msg.retryable,
          });
          resolver?.({ ok: false, message: msg.message });
          rejectPendingForInitFailure(msg.message);
          return;
        }

        if (msg.type === "scan:progress") {
          const active = slot.activeJob;
          if (!active || active.canceled || active.input.jobId !== msg.jobId) {
            return;
          }
          const clamped = Math.max(
            0,
            Math.min(100, Math.round(msg.progressPct)),
          );
          try {
            active.input.onProgress?.(clamped);
          } catch {
            // Isolate caller progress listener errors
          }
          return;
        }

        if (msg.type === "scan:result") {
          const active = slot.activeJob;
          if (!active || active.input.jobId !== msg.jobId) {
            return;
          }
          slot.activeJob = null;
          if (!active.canceled) {
            active.resolve(msg);
          }
          if (!disposed) {
            drainQueue();
          }
          return;
        }

        if (msg.type === "scan:error") {
          const active = slot.activeJob;
          if (!active || active.input.jobId !== msg.jobId) {
            return;
          }

          if (
            msg.code === "HEIC_MAIN_THREAD_REQUIRED" &&
            msg.rawBuffer &&
            heicMainThreadDecoder
          ) {
            const rawBuf = msg.rawBuffer;
            // Serialize main-thread HEIC decodes at concurrency 1
            heicMainThreadQueue = heicMainThreadQueue
              .then(async () => {
                if (disposed || slot.generation !== generation) {
                  return;
                }
                if (active.canceled) {
                  if (slot.activeJob === active) {
                    slot.activeJob = null;
                  }
                  if (!disposed) {
                    drainQueue();
                  }
                  return;
                }
                try {
                  const predecoded = await heicMainThreadDecoder(rawBuf);
                  if (disposed || slot.generation !== generation) {
                    return;
                  }
                  if (active.canceled || !slot.worker) {
                    if (slot.activeJob === active) {
                      slot.activeJob = null;
                    }
                    if (!disposed) {
                      drainQueue();
                    }
                    return;
                  }
                  const emptyFallbackBuf = new ArrayBuffer(0);
                  const reMsg: WorkerInboundMessage = {
                    type: "scan",
                    protocolVersion: OMR_PROTOCOL_VERSION,
                    jobId: active.input.jobId,
                    fileName: active.input.file.name,
                    declaredMimeType: active.input.file.type,
                    byteLength: active.input.file.size,
                    buffer: emptyFallbackBuf,
                    predecodedImage: predecoded,
                    examItemCount: active.input.examItemCount,
                    layout,
                  };
                  try {
                    slot.worker.postMessage(reMsg, [
                      emptyFallbackBuf,
                      predecoded.rgbaBuffer,
                    ]);
                  } catch (postErr) {
                    handleSlotCrash(
                      slot,
                      readEventErrorMessage(
                        postErr,
                        "Failed to post predecoded HEIC image to Worker.",
                      ),
                    );
                  }
                } catch (heicErr) {
                  if (slot.activeJob === active) {
                    slot.activeJob = null;
                  }
                  if (!active.canceled) {
                    active.resolve(
                      makeRejectedResult(
                        active.input.jobId,
                        "UNREADABLE_FILE",
                        readEventErrorMessage(
                          heicErr,
                          "Unable to decode HEIC image on main thread.",
                        ),
                      ),
                    );
                  }
                  if (!disposed) {
                    drainQueue();
                  }
                }
              })
              .catch(() => {
                // Prevent a rejected decode from poisoning subsequent HEIC jobs
              });
            return;
          }

          slot.activeJob = null;
          if (!active.canceled) {
            const mappedFlag: ScanJobRejectedResult["rejectionFlag"] =
              msg.code === "MARKS_NOT_FOUND"
                ? "MARKS_NOT_FOUND"
                : msg.code === "UNREADABLE_FILE"
                  ? "UNREADABLE_FILE"
                  : "WORKER_ERROR";
            active.resolve(
              makeRejectedResult(active.input.jobId, mappedFlag, msg.message),
            );
          }
          if (!disposed) {
            drainQueue();
          }
        }
      };

      const initMsg: WorkerInboundMessage = {
        type: "init",
        protocolVersion: OMR_PROTOCOL_VERSION,
        requestId,
        layout,
      };
      worker.postMessage(initMsg);
    });

    return slot.initPromise;
  };

  const dispatchToSlot = async (slot: WorkerSlot, job: PendingJob) => {
    slot.activeJob = job;

    // Pre-transfer zero-byte rejection (AC-2, AC-6, contract §3.4)
    if (job.input.file.size === 0) {
      slot.activeJob = null;
      if (!job.canceled) {
        job.resolve(
          makeRejectedResult(
            job.input.jobId,
            "UNREADABLE_FILE",
            "File is empty (0 bytes).",
          ),
        );
      }
      if (!disposed) {
        drainQueue();
      }
      return;
    }

    const ready = await ensureSlotReady(slot);
    if (disposed || job.canceled) {
      slot.activeJob = null;
      if (!disposed) drainQueue();
      return;
    }
    if (!ready.ok || !slot.worker) {
      slot.activeJob = null;
      const errMsg = !ready.ok
        ? ready.message
        : "OMR Web Worker is not available.";
      job.resolve(
        makeRejectedResult(job.input.jobId, "WORKER_ERROR", errMsg),
      );
      if (initCircuitOpen) {
        rejectPendingForInitFailure(errMsg);
      } else if (!disposed) {
        drainQueue();
      }
      return;
    }

    let buffer: ArrayBuffer;
    try {
      buffer = await readFileArrayBuffer(job.input.file);
    } catch (readErr) {
      slot.activeJob = null;
      if (!job.canceled) {
        job.resolve(
          makeRejectedResult(
            job.input.jobId,
            "UNREADABLE_FILE",
            readEventErrorMessage(readErr, "Unable to read image file bytes."),
          ),
        );
      }
      if (!disposed) drainQueue();
      return;
    }

    if (disposed || job.canceled) {
      slot.activeJob = null;
      if (!disposed) drainQueue();
      return;
    }

    if (buffer.byteLength === 0) {
      slot.activeJob = null;
      job.resolve(
        makeRejectedResult(
          job.input.jobId,
          "UNREADABLE_FILE",
          "File is empty (0 bytes).",
        ),
      );
      if (!disposed) drainQueue();
      return;
    }

    const scanMsg: WorkerInboundMessage = {
      type: "scan",
      protocolVersion: OMR_PROTOCOL_VERSION,
      jobId: job.input.jobId,
      fileName: job.input.file.name,
      declaredMimeType: job.input.file.type,
      byteLength: buffer.byteLength,
      buffer,
      examItemCount: job.input.examItemCount,
      layout,
    };

    try {
      slot.worker.postMessage(scanMsg, [buffer]);
    } catch (postErr) {
      handleSlotCrash(
        slot,
        readEventErrorMessage(postErr, "Failed to post scan job to Worker."),
      );
    }
  };

  const drainQueue = () => {
    if (disposed) return;
    for (const slot of slots) {
      if (slot.activeJob !== null) continue;
      while (pendingQueue.length > 0) {
        const next = pendingQueue.shift()!;
        if (next.canceled) continue;
        void dispatchToSlot(slot, next);
        break;
      }
    }
  };

  return {
    getEngineState: () => engineState,
    subscribeEngineState: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    ensureReady: async () => {
      initCircuitOpen = false;
      const primary = slots[0]!;
      const res = await ensureSlotReady(primary);
      if (res.ok && !disposed) {
        drainQueue();
      }
      return res;
    },
    scanFile: (input) => {
      if (disposed) {
        return Promise.resolve(
          makeRejectedResult(
            input.jobId,
            "WORKER_ERROR",
            "Scanner client has been disposed.",
          ),
        );
      }
      return new Promise<ScanJobResult>((resolve) => {
        pendingQueue.push({ input, resolve, canceled: false });
        drainQueue();
      });
    },
    cancelJob: (jobId) => {
      for (const job of pendingQueue) {
        if (job.input.jobId === jobId) {
          job.canceled = true;
        }
      }
      for (const slot of slots) {
        if (slot.activeJob && slot.activeJob.input.jobId === jobId) {
          slot.activeJob.canceled = true;
          try {
            slot.worker?.postMessage({
              type: "cancel",
              protocolVersion: OMR_PROTOCOL_VERSION,
              jobId,
            } satisfies WorkerInboundMessage);
          } catch {
            // Ignore cancel post failure
          }
        }
      }
    },
    dispose: () => {
      disposed = true;
      for (const job of pendingQueue) {
        job.canceled = true;
      }
      pendingQueue.length = 0;
      for (const slot of slots) {
        if (slot.activeJob) {
          slot.activeJob.canceled = true;
          slot.activeJob = null;
        }
        terminateSlot(slot);
      }
      listeners.clear();
    },
  };
}
