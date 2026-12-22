import { describe, expect, it, vi } from "vitest";
import {
  OMR_PROTOCOL_VERSION,
  type WorkerInboundMessage,
  type WorkerOutboundMessage,
} from "@/domain/omrProtocol";
import { createScannerClient } from "@/services/scannerClient";
import { ObjectUrlScope } from "@/workers/imageDecoder";

class MockWorker {
  onmessage: ((event: MessageEvent<WorkerOutboundMessage>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  terminated = false;
  readonly posted: WorkerInboundMessage[] = [];
  private readonly handler: (
    msg: WorkerInboundMessage,
    worker: MockWorker,
  ) => void;

  constructor(
    handler: (msg: WorkerInboundMessage, worker: MockWorker) => void,
  ) {
    this.handler = handler;
  }

  postMessage(msg: WorkerInboundMessage): void {
    this.posted.push(msg);
    this.handler(msg, this);
  }

  terminate(): void {
    this.terminated = true;
  }

  emitMessage(data: WorkerOutboundMessage): void {
    this.onmessage?.({ data } as MessageEvent<WorkerOutboundMessage>);
  }

  emitError(message: string): void {
    this.onerror?.({ message } as ErrorEvent);
  }
}

function makeFakeJpegFile(name: string, bytes?: Uint8Array): File {
  const payload =
    bytes ?? new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  const copy = new Uint8Array(payload.byteLength);
  copy.set(payload);
  return new File([copy.buffer], name, { type: "image/jpeg" });
}

describe("P4.1 scannerClient (RED-1, RED-2, RED-4)", () => {
  it("RED-1: rejects corrupt/truncated/zero-byte file with UNREADABLE_FILE while subsequent valid files in the same batch still succeed", async () => {
    const workers: MockWorker[] = [];
    const client = createScannerClient({
      concurrency: 1,
      workerFactory: () => {
        const w = new MockWorker((msg, self) => {
          if (msg.type === "init") {
            queueMicrotask(() => {
              self.emitMessage({
                type: "engine:ready",
                protocolVersion: OMR_PROTOCOL_VERSION,
                requestId: msg.requestId,
                opencvReady: true,
                zxingReady: true,
                cacheUsed: false,
                loadMs: 5,
              });
            });
          } else if (msg.type === "scan") {
            const bytes = new Uint8Array(msg.buffer);
            const isValidJpeg =
              bytes.length >= 3 &&
              bytes[0] === 0xff &&
              bytes[1] === 0xd8 &&
              bytes[2] === 0xff;
            queueMicrotask(() => {
              if (!isValidJpeg) {
                self.emitMessage({
                  type: "scan:result",
                  protocolVersion: OMR_PROTOCOL_VERSION,
                  jobId: msg.jobId,
                  outcome: "rejected",
                  rejectionFlag: "UNREADABLE_FILE",
                  message: "Corrupt or unrecognized image header.",
                  exifCapturedAt: null,
                  durationMs: 2,
                });
              } else {
                const warped = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;
                self.emitMessage({
                  type: "scan:result",
                  protocolVersion: OMR_PROTOCOL_VERSION,
                  jobId: msg.jobId,
                  outcome: "parsed",
                  answers: Array.from({ length: 60 }, () => "A"),
                  perBubbleConfidence: {},
                  lowConfidenceItems: [],
                  detectedSet: "A",
                  rawQrValue: "QR-001",
                  qrDecodeStage: 1,
                  sheetFlags: [],
                  exifCapturedAt: null,
                  detectedRotationDeg: 0,
                  warpedJpegBuffer: warped,
                  warpedJpegMimeType: "image/jpeg",
                  warpedJpegByteLength: warped.byteLength,
                  warpedWidth: 1200,
                  warpedHeight: 1553,
                  durationMs: 12,
                });
              }
            });
          }
        });
        workers.push(w);
        return w as unknown as Worker;
      },
    });

    const zeroByteFile = new File([], "empty.jpg", { type: "image/jpeg" });
    const corruptFile = makeFakeJpegFile(
      "corrupt.jpg",
      new Uint8Array([0x00, 0x11, 0x22, 0x33]),
    );
    const validFile = makeFakeJpegFile("valid.jpg");

    const [rZero, rCorrupt, rValid] = await Promise.all([
      client.scanFile({ jobId: "j-zero", file: zeroByteFile, examItemCount: 60 }),
      client.scanFile({ jobId: "j-corrupt", file: corruptFile, examItemCount: 60 }),
      client.scanFile({ jobId: "j-valid", file: validFile, examItemCount: 60 }),
    ]);

    expect(rZero.outcome).toBe("rejected");
    if (rZero.outcome === "rejected") {
      expect(rZero.rejectionFlag).toBe("UNREADABLE_FILE");
    }

    expect(rCorrupt.outcome).toBe("rejected");
    if (rCorrupt.outcome === "rejected") {
      expect(rCorrupt.rejectionFlag).toBe("UNREADABLE_FILE");
    }

    expect(rValid.outcome).toBe("parsed");
    if (rValid.outcome === "parsed") {
      expect(rValid.answers).toHaveLength(60);
    }

    client.dispose();
  });

  it("RED-2: Worker onerror marks only active file WORKER_ERROR, terminates crashed Worker, spawns fresh Worker, and completes remaining queue items", async () => {
    let workerSpawnCount = 0;
    const workers: MockWorker[] = [];

    const client = createScannerClient({
      concurrency: 1,
      workerFactory: () => {
        workerSpawnCount += 1;
        const spawnIndex = workerSpawnCount;
        const w = new MockWorker((msg, self) => {
          if (msg.type === "init") {
            queueMicrotask(() => {
              self.emitMessage({
                type: "engine:ready",
                protocolVersion: OMR_PROTOCOL_VERSION,
                requestId: msg.requestId,
                opencvReady: true,
                zxingReady: true,
                cacheUsed: false,
                loadMs: 4,
              });
            });
          } else if (msg.type === "scan") {
            queueMicrotask(() => {
              if (spawnIndex === 1 && msg.jobId === "j-crash") {
                self.emitError("Simulated WASM OOM crash");
                return;
              }
              const warped = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;
              self.emitMessage({
                type: "scan:result",
                protocolVersion: OMR_PROTOCOL_VERSION,
                jobId: msg.jobId,
                outcome: "parsed",
                answers: Array.from({ length: 60 }, () => "B"),
                perBubbleConfidence: {},
                lowConfidenceItems: [],
                detectedSet: "A",
                rawQrValue: "QR-002",
                qrDecodeStage: 1,
                sheetFlags: [],
                exifCapturedAt: null,
                detectedRotationDeg: 0,
                warpedJpegBuffer: warped,
                warpedJpegMimeType: "image/jpeg",
                warpedJpegByteLength: warped.byteLength,
                warpedWidth: 1200,
                warpedHeight: 1553,
                durationMs: 10,
              });
            });
          }
        });
        workers.push(w);
        return w as unknown as Worker;
      },
    });

    const [rCrash, rNext] = await Promise.all([
      client.scanFile({
        jobId: "j-crash",
        file: makeFakeJpegFile("crash.jpg"),
        examItemCount: 60,
      }),
      client.scanFile({
        jobId: "j-next",
        file: makeFakeJpegFile("next.jpg"),
        examItemCount: 60,
      }),
    ]);

    expect(rCrash.outcome).toBe("rejected");
    if (rCrash.outcome === "rejected") {
      expect(rCrash.rejectionFlag).toBe("WORKER_ERROR");
    }
    expect(workers[0]?.terminated).toBe(true);
    expect(workerSpawnCount).toBeGreaterThanOrEqual(2);

    expect(rNext.outcome).toBe("parsed");
    if (rNext.outcome === "parsed") {
      expect(rNext.answers[0]).toBe("B");
    }

    client.dispose();
  });

  it("RED-4 (ObjectUrlScope): revokes only scoped invocation URLs and never revokes concurrent scope URLs", () => {
    let seq = 0;
    const createSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockImplementation(() => `blob:mock-${++seq}`);
    const revokeSpy = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {});

    try {
      const scopeA = new ObjectUrlScope();
      const scopeB = new ObjectUrlScope();

      const urlA = scopeA.createObjectUrl(new Blob(["a"]));
      const urlB = scopeB.createObjectUrl(new Blob(["b"]));

      scopeA.revokeAll();
      expect(revokeSpy).toHaveBeenCalledTimes(1);
      expect(revokeSpy).toHaveBeenCalledWith(urlA);
      expect(revokeSpy).not.toHaveBeenCalledWith(urlB);

      scopeB.revokeAll();
      expect(revokeSpy).toHaveBeenCalledTimes(2);
      expect(revokeSpy).toHaveBeenCalledWith(urlB);
    } finally {
      createSpy.mockRestore();
      revokeSpy.mockRestore();
    }
  });

  it("init crash circuit breaker fails queued jobs cleanly without respawning Workers in a loop until explicit ensureReady()", async () => {
    let spawnCount = 0;
    let shouldFailInit = true;

    const client = createScannerClient({
      concurrency: 1,
      workerFactory: () => {
        spawnCount += 1;
        const w = new MockWorker((msg, self) => {
          if (msg.type === "init") {
            queueMicrotask(() => {
              if (shouldFailInit) {
                self.emitError("Simulated WASM init failure");
              } else {
                self.emitMessage({
                  type: "engine:ready",
                  protocolVersion: OMR_PROTOCOL_VERSION,
                  requestId: msg.requestId,
                  opencvReady: true,
                  zxingReady: true,
                  cacheUsed: false,
                  loadMs: 3,
                });
              }
            });
          }
        });
        return w as unknown as Worker;
      },
    });

    const results = await Promise.all([
      client.scanFile({ jobId: "init-1", file: makeFakeJpegFile("a.jpg"), examItemCount: 60 }),
      client.scanFile({ jobId: "init-2", file: makeFakeJpegFile("b.jpg"), examItemCount: 60 }),
      client.scanFile({ jobId: "init-3", file: makeFakeJpegFile("c.jpg"), examItemCount: 60 }),
      client.scanFile({ jobId: "init-4", file: makeFakeJpegFile("d.jpg"), examItemCount: 60 }),
    ]);

    expect(spawnCount).toBe(1);
    for (const r of results) {
      expect(r.outcome).toBe("rejected");
      if (r.outcome === "rejected") {
        expect(r.rejectionFlag).toBe("WORKER_ERROR");
      }
    }
    expect(client.getEngineState().status).toBe("error");

    // Explicit retry resets the circuit breaker
    shouldFailInit = false;
    const readyRes = await client.ensureReady();
    expect(readyRes.ok).toBe(true);
    expect(spawnCount).toBe(2);
    expect(client.getEngineState().status).toBe("ready");

    client.dispose();
  });
});
