import type { Zg60Layout } from "@/domain/zg60Layout";
import type { ExamSet } from "@/services/database.types";

export const OMR_PROTOCOL_VERSION = 1 as const;
export const DEFAULT_SCAN_CONCURRENCY = 1 as const;
export const MAX_SCAN_CONCURRENCY = 2 as const;

export function clampConcurrency(requested?: number): 1 | 2 {
  if (typeof requested !== "number" || !Number.isFinite(requested)) {
    return DEFAULT_SCAN_CONCURRENCY;
  }
  return requested >= 2 ? MAX_SCAN_CONCURRENCY : DEFAULT_SCAN_CONCURRENCY;
}

export type ExifOrientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface ExifMetadata {
  readonly orientation: ExifOrientation;
  readonly capturedAtUtc: string | null;
}

export interface PredecodedImagePayload {
  readonly width: number;
  readonly height: number;
  readonly rgbaBuffer: ArrayBuffer;
}

export interface WorkerWasmAssetUrls {
  readonly opencvJsUrl?: string;
  readonly opencvWasmUrl?: string;
  readonly zxingWasmUrl?: string;
}

export type WorkerInboundMessage =
  | {
      readonly type: "init";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly requestId: string;
      readonly layout: Zg60Layout;
      readonly wasmAssets?: WorkerWasmAssetUrls;
    }
  | {
      readonly type: "scan";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly fileName: string;
      readonly declaredMimeType: string;
      readonly byteLength: number;
      readonly buffer: ArrayBuffer;
      readonly predecodedImage?: PredecodedImagePayload;
      readonly exifOverride?: ExifMetadata;
      readonly examItemCount: number;
      readonly layout: Zg60Layout;
    }
  | {
      readonly type: "cancel";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly jobId: string;
    }
  | {
      readonly type: "dispose";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly requestId: string;
    };

export type DetectedSetToken = ExamSet | "AMBIGUOUS" | null;

export interface BubbleConfidenceEntry {
  readonly A: number;
  readonly B: number;
  readonly C: number;
  readonly D: number;
}

export type PerBubbleConfidenceMap = Record<string, BubbleConfidenceEntry>;

export type ParsedSheetFlag = "QR_UNREADABLE";
export type RejectedSheetFlag = "UNREADABLE_FILE" | "MARKS_NOT_FOUND";
export type ClientRejectedSheetFlag = RejectedSheetFlag | "WORKER_ERROR";

export type WorkerOutboundMessage =
  | {
      readonly type: "engine:loading";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly requestId: string;
      readonly stage: "opencv" | "zxing" | "layout";
      readonly progressPct: number | null;
      readonly message: string;
    }
  | {
      readonly type: "engine:ready";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly requestId: string;
      readonly opencvReady: true;
      readonly zxingReady: true;
      readonly cacheUsed: boolean;
      readonly loadMs: number;
    }
  | {
      readonly type: "engine:error";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly requestId: string;
      readonly code:
        | "WASM_LOAD_FAILED"
        | "LAYOUT_INVALID"
        | "WORKER_INIT_FAILED";
      readonly message: string;
      readonly retryable: boolean;
    }
  | {
      readonly type: "scan:progress";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly progressPct: number;
    }
  | {
      readonly type: "scan:result";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly outcome: "parsed";
      readonly answers: string[];
      readonly perBubbleConfidence: PerBubbleConfidenceMap;
      readonly lowConfidenceItems: number[];
      readonly detectedSet: DetectedSetToken;
      readonly rawQrValue: string | null;
      readonly qrDecodeStage: 1 | 2 | 3 | null;
      readonly sheetFlags: ParsedSheetFlag[];
      readonly exifCapturedAt: string | null;
      readonly detectedRotationDeg: 0 | 90 | 180 | 270;
      readonly warpedJpegBuffer: ArrayBuffer;
      readonly warpedJpegMimeType: "image/jpeg";
      readonly warpedJpegByteLength: number;
      readonly warpedWidth: number;
      readonly warpedHeight: number;
      readonly durationMs: number;
    }
  | {
      readonly type: "scan:result";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly outcome: "rejected";
      readonly rejectionFlag: RejectedSheetFlag;
      readonly message: string;
      readonly exifCapturedAt: string | null;
      readonly durationMs: number;
    }
  | {
      readonly type: "scan:error";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly code:
        | "UNREADABLE_FILE"
        | "MARKS_NOT_FOUND"
        | "WORKER_ERROR"
        | "HEIC_MAIN_THREAD_REQUIRED";
      readonly message: string;
      readonly rawBuffer?: ArrayBuffer;
    };

export type EngineState =
  | { readonly status: "idle" }
  | {
      readonly status: "loading";
      readonly stage: "opencv" | "zxing" | "layout";
      readonly progressPct: number | null;
      readonly message: string;
    }
  | {
      readonly status: "ready";
      readonly cacheUsed: boolean;
      readonly loadMs: number;
    }
  | {
      readonly status: "error";
      readonly code:
        | "WASM_LOAD_FAILED"
        | "LAYOUT_INVALID"
        | "WORKER_INIT_FAILED";
      readonly message: string;
      readonly retryable: boolean;
    };

export interface ScanJobInput {
  readonly jobId: string;
  readonly file: File;
  readonly examItemCount: number;
  readonly onProgress?: (progressPct: number) => void;
}

export type ScanJobParsedResult = Extract<
  WorkerOutboundMessage,
  { readonly type: "scan:result"; readonly outcome: "parsed" }
>;

export interface ScanJobRejectedResult {
  readonly type: "scan:result";
  readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
  readonly jobId: string;
  readonly outcome: "rejected";
  readonly rejectionFlag: ClientRejectedSheetFlag;
  readonly message: string;
  readonly exifCapturedAt: string | null;
  readonly durationMs: number;
}

export type ScanJobResult = ScanJobParsedResult | ScanJobRejectedResult;
