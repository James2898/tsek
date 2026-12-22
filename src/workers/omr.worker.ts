/// <reference lib="webworker" />

import zxingReaderWasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import {
  OMR_PROTOCOL_VERSION,
  type WorkerInboundMessage,
  type WorkerOutboundMessage,
} from "@/domain/omrProtocol";
import { validateZg60Layout } from "@/domain/zg60Layout";
import {
  assertValidImageDimensions,
  decodeImageBuffer,
  detectImageFormat,
  extractExifMetadataAsync,
  type HeicDecodeAdapter,
} from "@/workers/imageDecoder";
import {
  runOmrPipeline,
  type DeletableMat,
  type PipelineRgbaInput,
} from "@/workers/omrPipeline";

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

interface LoadedOpenCv {
  Mat?: new () => DeletableMat;
}

let cvInstance: LoadedOpenCv | null = null;
let zxingReadBarcodes:
  | ((
      input: ImageData,
      options?: { formats?: string[]; tryHarder?: boolean; maxNumberOfSymbols?: number },
    ) => Promise<Array<{ text?: string }>>)
  | null = null;
let isReady = false;
let cacheUsedFlag = false;
const canceledJobs = new Set<string>();

function postOutbound(
  msg: WorkerOutboundMessage,
  transfer?: Transferable[],
): void {
  if (transfer && transfer.length > 0) {
    workerScope.postMessage(msg, transfer);
  } else {
    workerScope.postMessage(msg);
  }
}

async function warmCacheAsset(url: string): Promise<boolean> {
  // SEED-005: Guard CacheStorage for non-secure HTTP LAN origins
  if (typeof self === "undefined" || !("caches" in self)) {
    return false;
  }
  try {
    const cache = await self.caches.open("tsek-omr-wasm-v1");
    const existing = await cache.match(url);
    if (existing) {
      return true;
    }
    const resp = await fetch(url);
    if (resp.ok) {
      await cache.put(url, resp.clone());
    }
    return false;
  } catch {
    return false;
  }
}

async function initEngine(
  requestId: string,
  layout: unknown,
  customZxingWasmUrl?: string,
): Promise<void> {
  const startedAt = performance.now();

  postOutbound({
    type: "engine:loading",
    protocolVersion: OMR_PROTOCOL_VERSION,
    requestId,
    stage: "layout",
    progressPct: 10,
    message: "Validating sheet layout geometry…",
  });

  const validation = validateZg60Layout(layout);
  if (!validation.ok) {
    postOutbound({
      type: "engine:error",
      protocolVersion: OMR_PROTOCOL_VERSION,
      requestId,
      code: "LAYOUT_INVALID",
      message: validation.errors.join("; "),
      retryable: false,
    });
    return;
  }

  try {
    if (!cvInstance) {
      postOutbound({
        type: "engine:loading",
        protocolVersion: OMR_PROTOCOL_VERSION,
        requestId,
        stage: "opencv",
        progressPct: 35,
        message: "Loading OpenCV computer vision engine…",
      });

      const cvModule = await import("@techstark/opencv-js");
      const rawCv =
        (cvModule as unknown as { default?: unknown }).default ?? cvModule;
      if (rawCv && typeof (rawCv as PromiseLike<unknown>).then === "function") {
        cvInstance = (await (rawCv as Promise<LoadedOpenCv>)) ?? {};
      } else if (
        rawCv &&
        typeof rawCv === "object" &&
        "onRuntimeInitialized" in rawCv &&
        !(rawCv as { Mat?: unknown }).Mat
      ) {
        cvInstance = await new Promise<LoadedOpenCv>((resolve) => {
          const mod = rawCv as LoadedOpenCv & {
            onRuntimeInitialized?: () => void;
          };
          mod.onRuntimeInitialized = () => resolve(mod);
        });
      } else {
        cvInstance = (rawCv as LoadedOpenCv) ?? {};
      }
    }

    if (!zxingReadBarcodes) {
      postOutbound({
        type: "engine:loading",
        protocolVersion: OMR_PROTOCOL_VERSION,
        requestId,
        stage: "zxing",
        progressPct: 75,
        message: "Loading ZXing QR decoder…",
      });

      const wasmUrl = customZxingWasmUrl ?? zxingReaderWasmUrl;
      cacheUsedFlag = await warmCacheAsset(wasmUrl);

      const zxing = await import("zxing-wasm/reader");
      await zxing.prepareZXingModule({
        overrides: {
          locateFile: (path: string) =>
            path.endsWith(".wasm") ? wasmUrl : path,
        },
        fireImmediately: true,
      });

      zxingReadBarcodes = async (imageData, opts) => {
        const res = await zxing.readBarcodes(imageData, {
          formats: ["QRCode"],
          tryHarder: opts?.tryHarder ?? true,
          maxNumberOfSymbols: opts?.maxNumberOfSymbols ?? 1,
        });
        return res;
      };
    }

    isReady = true;
    postOutbound({
      type: "engine:ready",
      protocolVersion: OMR_PROTOCOL_VERSION,
      requestId,
      opencvReady: true,
      zxingReady: true,
      cacheUsed: cacheUsedFlag,
      loadMs: Math.round(performance.now() - startedAt),
    });
  } catch (err) {
    const msg =
      typeof err === "object" &&
      err !== null &&
      typeof (err as { message?: unknown }).message === "string"
        ? (err as { message: string }).message
        : "Failed to initialize OMR WASM engine.";
    postOutbound({
      type: "engine:error",
      protocolVersion: OMR_PROTOCOL_VERSION,
      requestId,
      code: "WASM_LOAD_FAILED",
      message: msg,
      retryable: true,
    });
  }
}

const workerHeicDecoder: HeicDecodeAdapter = async (bytes: Uint8Array) => {
  const libheifMod = await import("libheif-js/wasm-bundle");
  const libheif =
    (libheifMod as unknown as { default?: unknown }).default ?? libheifMod;
  const HeifDecoderCtor = (
    libheif as {
      HeifDecoder?: new () => {
        decode(data: Uint8Array): Array<{
          get_width(): number;
          get_height(): number;
          display(
            imgData: { data: Uint8ClampedArray; width: number; height: number },
            cb: (displayData: unknown) => void,
          ): void;
        }>;
      };
    }
  ).HeifDecoder;

  if (!HeifDecoderCtor) {
    throw new Error("HEIC_MAIN_THREAD_REQUIRED");
  }

  const decoder = new HeifDecoderCtor();
  const images = decoder.decode(bytes);
  const first = images?.[0];
  if (!first) {
    throw new Error("UNREADABLE_FILE: HEIC container contained no images.");
  }

  const width = first.get_width();
  const height = first.get_height();
  assertValidImageDimensions(width, height);
  const rgba = new Uint8ClampedArray(width * height * 4);

  await new Promise<void>((resolve, reject) => {
    first.display({ data: rgba, width, height }, (displayData) => {
      if (!displayData) {
        reject(new Error("UNREADABLE_FILE: HEIC pixel display failed."));
      } else {
        resolve();
      }
    });
  });

  return { width, height, rgba };
};

async function handleScan(
  msg: Extract<WorkerInboundMessage, { readonly type: "scan" }>,
): Promise<void> {
  const startedAt = performance.now();
  const { jobId, buffer, predecodedImage, exifOverride, layout } = msg;

  if (canceledJobs.has(jobId)) {
    canceledJobs.delete(jobId);
    return;
  }

  if (!isReady) {
    await initEngine(`auto-${jobId}`, layout);
    if (!isReady) {
      postOutbound({
        type: "scan:error",
        protocolVersion: OMR_PROTOCOL_VERSION,
        jobId,
        code: "WORKER_ERROR",
        message: "OMR engine failed to initialize.",
      });
      return;
    }
  }

  let exifCapturedAt: string | null = exifOverride?.capturedAtUtc ?? null;

  try {
    let rgbaInput: PipelineRgbaInput;

    if (predecodedImage) {
      assertValidImageDimensions(predecodedImage.width, predecodedImage.height);
      if (
        predecodedImage.rgbaBuffer.byteLength <
        predecodedImage.width * predecodedImage.height * 4
      ) {
        throw new Error("UNREADABLE_FILE: Predecoded RGBA buffer is truncated.");
      }
      const exif = exifOverride ?? (await extractExifMetadataAsync(buffer));
      exifCapturedAt = exif.capturedAtUtc;
      rgbaInput = {
        width: predecodedImage.width,
        height: predecodedImage.height,
        data: new Uint8ClampedArray(predecodedImage.rgbaBuffer),
      };
    } else {
      const format = detectImageFormat(buffer);
      if (format === "unknown") {
        postOutbound({
          type: "scan:result",
          protocolVersion: OMR_PROTOCOL_VERSION,
          jobId,
          outcome: "rejected",
          rejectionFlag: "UNREADABLE_FILE",
          message: "File header is corrupted or not a supported image format.",
          exifCapturedAt: null,
          durationMs: Math.round(performance.now() - startedAt),
        });
        return;
      }

      try {
        const decoded = await decodeImageBuffer(buffer, {
          heicDecoder: workerHeicDecoder,
          exifOverride,
          useExifrFallback: true,
        });
        exifCapturedAt = decoded.exif.capturedAtUtc;
        rgbaInput = {
          width: decoded.width,
          height: decoded.height,
          data: decoded.rgba,
        };
      } catch (decodeErr) {
        const errMsg =
          typeof decodeErr === "object" &&
          decodeErr !== null &&
          typeof (decodeErr as { message?: unknown }).message === "string"
            ? (decodeErr as { message: string }).message
            : "Unable to decode image file.";

        if (errMsg.includes("HEIC_MAIN_THREAD_REQUIRED")) {
          postOutbound(
            {
              type: "scan:error",
              protocolVersion: OMR_PROTOCOL_VERSION,
              jobId,
              code: "HEIC_MAIN_THREAD_REQUIRED",
              message: errMsg,
              rawBuffer: buffer,
            },
            [buffer],
          );
          return;
        }

        postOutbound({
          type: "scan:result",
          protocolVersion: OMR_PROTOCOL_VERSION,
          jobId,
          outcome: "rejected",
          rejectionFlag: "UNREADABLE_FILE",
          message: errMsg,
          exifCapturedAt,
          durationMs: Math.round(performance.now() - startedAt),
        });
        return;
      }
    }

    if (canceledJobs.has(jobId)) {
      canceledJobs.delete(jobId);
      return;
    }

    postOutbound({
      type: "scan:progress",
      protocolVersion: OMR_PROTOCOL_VERSION,
      jobId,
      progressPct: 15,
    });

    const matFactory =
      cvInstance && typeof cvInstance.Mat === "function"
        ? () => new cvInstance!.Mat!()
        : undefined;

    const qrDecoder = zxingReadBarcodes
      ? async (img: PipelineRgbaInput, stage: 1 | 2 | 3) => {
          const copy = new Uint8ClampedArray(img.data.length);
          copy.set(img.data);
          const imageData = new ImageData(copy, img.width, img.height);
          const results = await zxingReadBarcodes!(imageData, {
            formats: ["QRCode"],
            tryHarder: stage >= 2,
            maxNumberOfSymbols: 1,
          });
          const text = results[0]?.text?.trim();
          return text && text.length > 0 ? text : null;
        }
      : undefined;

    const pipelineResult = await runOmrPipeline(rgbaInput, {
      layout,
      qrDecoder,
      matFactory,
      isCanceled: () => canceledJobs.has(jobId),
      onProgress: (progressPct) => {
        if (!canceledJobs.has(jobId)) {
          postOutbound({
            type: "scan:progress",
            protocolVersion: OMR_PROTOCOL_VERSION,
            jobId,
            progressPct,
          });
        }
      },
    });

    if (canceledJobs.has(jobId)) {
      canceledJobs.delete(jobId);
      return;
    }

    const durationMs = Math.round(performance.now() - startedAt);

    if (pipelineResult.outcome === "rejected") {
      postOutbound({
        type: "scan:result",
        protocolVersion: OMR_PROTOCOL_VERSION,
        jobId,
        outcome: "rejected",
        rejectionFlag: pipelineResult.rejectionFlag,
        message: pipelineResult.message,
        exifCapturedAt,
        durationMs,
      });
      return;
    }

    postOutbound(
      {
        type: "scan:result",
        protocolVersion: OMR_PROTOCOL_VERSION,
        jobId,
        outcome: "parsed",
        answers: pipelineResult.answers,
        perBubbleConfidence: pipelineResult.perBubbleConfidence,
        lowConfidenceItems: pipelineResult.lowConfidenceItems,
        detectedSet: pipelineResult.detectedSet,
        rawQrValue: pipelineResult.rawQrValue,
        qrDecodeStage: pipelineResult.qrDecodeStage,
        sheetFlags: pipelineResult.sheetFlags,
        exifCapturedAt,
        detectedRotationDeg: pipelineResult.detectedRotationDeg,
        warpedJpegBuffer: pipelineResult.warpedJpegBuffer,
        warpedJpegMimeType: "image/jpeg",
        warpedJpegByteLength: pipelineResult.warpedJpegBuffer.byteLength,
        warpedWidth: pipelineResult.warpedWidth,
        warpedHeight: pipelineResult.warpedHeight,
        durationMs,
      },
      [pipelineResult.warpedJpegBuffer],
    );
  } catch (err) {
    const errMsg =
      typeof err === "object" &&
      err !== null &&
      typeof (err as { message?: unknown }).message === "string"
        ? (err as { message: string }).message
        : "Unexpected OMR worker error.";
    postOutbound({
      type: "scan:error",
      protocolVersion: OMR_PROTOCOL_VERSION,
      jobId,
      code: "WORKER_ERROR",
      message: errMsg,
    });
  }
}

workerScope.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;
  if (!msg || typeof msg !== "object" || msg.protocolVersion !== OMR_PROTOCOL_VERSION) {
    return;
  }

  switch (msg.type) {
    case "init":
      void initEngine(msg.requestId, msg.layout, msg.wasmAssets?.zxingWasmUrl);
      break;
    case "scan":
      void handleScan(msg);
      break;
    case "cancel":
      canceledJobs.add(msg.jobId);
      break;
    case "dispose":
      canceledJobs.clear();
      workerScope.close();
      break;
  }
};
