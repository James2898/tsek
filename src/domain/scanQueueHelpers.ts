import type { ScanJobResult } from "@/domain/omrProtocol";
import type { QrMatchResult } from "@/domain/qrMatcher";
import type { SubmissionRow } from "@/services/database.types";
import type {
  DuplicateSyncFailure,
  SubmissionsServiceError,
} from "@/services/submissionsService";

export const MAX_SCAN_BATCH_SIZE = 50 as const;

export const SCAN_ACCEPTED_EXTENSIONS =
  "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" as const;

export type ScanQueueItemStage =
  | "queued"
  | "scanning"
  | "persisting"
  | "ok"
  | "flagged"
  | "rejected"
  | "persist_error";

export interface ScanQueueItem {
  readonly jobId: string;
  readonly submissionId: string;
  readonly file: File;
  readonly fileName: string;
  readonly stage: ScanQueueItemStage;
  readonly progressPct: number;
  readonly flags: readonly string[];
  readonly detectedSet: string | null;
  readonly scoreRaw: number | null;
  readonly scorePct: number | null;
  readonly matchedStudentName: string | null;
  readonly rawQrValue: string | null;
  readonly errorMessage: string | null;
  readonly persistError: SubmissionsServiceError | null;
  readonly scanResult: ScanJobResult | null;
  readonly studentMatch: QrMatchResult | null;
  readonly persistedRow: SubmissionRow | null;
  readonly duplicateSyncFailures: readonly DuplicateSyncFailure[];
}

export function isQueueItemActive(stage: ScanQueueItemStage): boolean {
  return stage === "queued" || stage === "scanning" || stage === "persisting";
}

export function hasActiveQueueItems(items: readonly ScanQueueItem[]): boolean {
  return items.some((item) => isQueueItemActive(item.stage));
}

export const QUEUE_STAGE_LABELS: ReadonlyMap<
  ScanQueueItemStage,
  { readonly label: string; readonly pillClass: string }
> = new Map([
  ["queued", { label: "Queued", pillClass: "pill-slate" }],
  ["scanning", { label: "Scanning…", pillClass: "pill-sand" }],
  ["persisting", { label: "Saving…", pillClass: "pill-sand" }],
  ["ok", { label: "OK", pillClass: "pill-olive" }],
  ["flagged", { label: "Flagged", pillClass: "pill-amber" }],
  ["rejected", { label: "Rejected", pillClass: "pill-danger" }],
  ["persist_error", { label: "Save Failed", pillClass: "pill-danger" }],
]);
