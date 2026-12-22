import type {
  BubbleConfidenceEntry,
  DetectedSetToken,
  ParsedSheetFlag,
  PerBubbleConfidenceMap,
  RejectedSheetFlag,
} from "@/domain/omrProtocol";
import {
  DEFAULT_ZG60_LAYOUT,
  validateZg60Layout,
  type Point2D,
  type Zg60BlockSpec,
  type Zg60Layout,
} from "@/domain/zg60Layout";
import {
  WARPED_SHEET_MAX_BYTES,
  type AnswerChoice,
  type ExamSet,
} from "@/services/database.types";
import { rotateRgbaImage } from "@/workers/imageOps";

export interface DeletableMat {
  delete(): void;
}

/**
 * Tracks every allocated OpenCV cv.Mat handle in a scan invocation and releases
 * them in reverse order inside a finally block (AC-8 / RED-4).
 */
export class MatScope {
  private readonly mats: DeletableMat[] = [];

  track<T extends DeletableMat>(mat: T): T {
    this.mats.push(mat);
    return mat;
  }

  dispose(): void {
    while (this.mats.length > 0) {
      const mat = this.mats.pop();
      if (mat && typeof mat.delete === "function") {
        try {
          mat.delete();
        } catch {
          // Guard per-handle cleanup so all remaining mats still release
        }
      }
    }
  }
}

export interface PipelineRgbaInput {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export type QrDecoderFn = (
  image: PipelineRgbaInput,
  stage: 1 | 2 | 3,
) => Promise<string | null> | string | null;

export type JpegEncoderFn = (
  image: PipelineRgbaInput,
  layout: Zg60Layout,
) => Promise<ArrayBuffer> | ArrayBuffer;

export interface OmrPipelineOptions {
  readonly layout?: Zg60Layout;
  readonly qrDecoder?: QrDecoderFn;
  readonly jpegEncoder?: JpegEncoderFn;
  readonly matFactory?: (label: string) => DeletableMat;
  readonly throwAfterAlloc?: boolean;
  readonly isCanceled?: () => boolean;
  readonly onProgress?: (progressPct: number) => void;
}

export type OmrPipelineResult =
  | {
      readonly outcome: "parsed";
      readonly answers: string[];
      readonly perBubbleConfidence: PerBubbleConfidenceMap;
      readonly lowConfidenceItems: number[];
      readonly detectedSet: DetectedSetToken;
      readonly rawQrValue: string | null;
      readonly qrDecodeStage: 1 | 2 | 3 | null;
      readonly sheetFlags: ParsedSheetFlag[];
      readonly detectedRotationDeg: 0 | 90 | 180 | 270;
      readonly warpedJpegBuffer: ArrayBuffer;
      readonly warpedWidth: number;
      readonly warpedHeight: number;
    }
  | {
      readonly outcome: "rejected";
      readonly rejectionFlag: RejectedSheetFlag;
      readonly message: string;
    };

const CHOICES: readonly AnswerChoice[] = ["A", "B", "C", "D"];
const SETS: readonly ExamSet[] = ["A", "B", "C", "D"];

function clamp01(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

function toGrayscale(img: PipelineRgbaInput): Uint8Array {
  const { width, height, data } = img;
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
    gray[i] = Math.round(
      data[p]! * 0.299 + data[p + 1]! * 0.587 + data[p + 2]! * 0.114,
    );
  }
  return gray;
}

function sampleGrayMeanRect(
  gray: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const sx = Math.max(0, Math.floor(x0));
  const ex = Math.min(width - 1, Math.ceil(x1));
  const sy = Math.max(0, Math.floor(y0));
  const ey = Math.min(height - 1, Math.ceil(y1));
  if (ex < sx || ey < sy) return 255;

  let sum = 0;
  let count = 0;
  for (let y = sy; y <= ey; y += 1) {
    const rowOff = y * width;
    for (let x = sx; x <= ex; x += 1) {
      sum += gray[rowOff + x]!;
      count += 1;
    }
  }
  return count > 0 ? sum / count : 255;
}

interface DetectedMark {
  readonly cx: number;
  readonly cy: number;
  readonly contrast: number;
  readonly darkMean: number;
  readonly bgMean: number;
}

/**
 * Finds a dark registration mark inside a search window around expected (expX, expY).
 * Computes dark-vs-background contrast relative to the local region so uneven lighting
 * does not break detection.
 */
function findRegistrationMark(
  gray: Uint8Array,
  width: number,
  height: number,
  expX: number,
  expY: number,
  markW: number,
  markH: number,
  searchPadX: number,
  searchPadY: number,
): DetectedMark | null {
  const sx = Math.max(0, Math.floor(expX - searchPadX));
  const ex = Math.min(width - 1, Math.ceil(expX + searchPadX));
  const sy = Math.max(0, Math.floor(expY - searchPadY));
  const ey = Math.min(height - 1, Math.ceil(expY + searchPadY));
  if (ex <= sx || ey <= sy) return null;

  // Estimate local background (85th percentile) and darkest pixels (10th percentile)
  const hist = new Uint32Array(256);
  let total = 0;
  for (let y = sy; y <= ey; y += 1) {
    const rowOff = y * width;
    for (let x = sx; x <= ex; x += 1) {
      hist[gray[rowOff + x]!]! += 1;
      total += 1;
    }
  }
  if (total === 0) return null;

  const percentile = (p: number): number => {
    const target = Math.floor(total * p);
    let acc = 0;
    for (let v = 0; v < 256; v += 1) {
      acc += hist[v]!;
      if (acc >= target) return v;
    }
    return 255;
  };

  const bgMean = percentile(0.85);
  const darkP10 = percentile(0.05);
  const contrast = (bgMean - darkP10) / Math.max(1, bgMean);

  const threshold = darkP10 + (bgMean - darkP10) * 0.4;
  let sumX = 0;
  let sumY = 0;
  let darkSum = 0;
  let darkCount = 0;

  for (let y = sy; y <= ey; y += 1) {
    const rowOff = y * width;
    for (let x = sx; x <= ex; x += 1) {
      const val = gray[rowOff + x]!;
      if (val <= threshold) {
        sumX += x;
        sumY += y;
        darkSum += val;
        darkCount += 1;
      }
    }
  }

  const expectedArea = Math.max(4, markW * markH);
  if (darkCount < expectedArea * 0.2) {
    return null;
  }

  return {
    cx: sumX / darkCount,
    cy: sumY / darkCount,
    contrast,
    darkMean: darkSum / darkCount,
    bgMean,
  };
}

/**
 * Solves an 8x8 linear system for projective homography mapping dst (x, y) -> src (u, v).
 */
function computeInverseHomography(
  srcPts: readonly [Point2D, Point2D, Point2D, Point2D],
  dstPts: readonly [Point2D, Point2D, Point2D, Point2D],
): Float64Array | null {
  // Build 8x9 augmented matrix mapping dst -> src
  const a: number[][] = [];
  for (let i = 0; i < 4; i += 1) {
    const dx = dstPts[i]!.x;
    const dy = dstPts[i]!.y;
    const sx = srcPts[i]!.x;
    const sy = srcPts[i]!.y;
    a.push([dx, dy, 1, 0, 0, 0, -dx * sx, -dy * sx, sx]);
    a.push([0, 0, 0, dx, dy, 1, -dx * sy, -dy * sy, sy]);
  }

  // Gaussian elimination with partial pivoting
  for (let col = 0; col < 8; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(a[col]![col]!);
    for (let r = col + 1; r < 8; r += 1) {
      const val = Math.abs(a[r]![col]!);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = r;
      }
    }
    if (maxAbs < 1e-10) {
      return null;
    }
    if (pivotRow !== col) {
      const tmp = a[col]!;
      a[col] = a[pivotRow]!;
      a[pivotRow] = tmp;
    }
    const pivot = a[col]![col]!;
    for (let c = col; c < 9; c += 1) {
      a[col]![c]! /= pivot;
    }
    for (let r = 0; r < 8; r += 1) {
      if (r === col) continue;
      const factor = a[r]![col]!;
      if (factor === 0) continue;
      for (let c = col; c < 9; c += 1) {
        a[r]![c]! -= factor * a[col]![c]!;
      }
    }
  }

  const h = new Float64Array(9);
  for (let i = 0; i < 8; i += 1) {
    h[i] = a[i]![8]!;
  }
  h[8] = 1;
  return h;
}

function warpRgbaPerspective(
  src: PipelineRgbaInput,
  srcPts: readonly [Point2D, Point2D, Point2D, Point2D],
  dstPts: readonly [Point2D, Point2D, Point2D, Point2D],
  outWidth: number,
  outHeight: number,
): PipelineRgbaInput | null {
  const h = computeInverseHomography(srcPts, dstPts);
  if (!h) return null;

  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  const { width: sw, height: sh, data: sdata } = src;
  const h0 = h[0]!,
    h1 = h[1]!,
    h2 = h[2]!,
    h3 = h[3]!,
    h4 = h[4]!,
    h5 = h[5]!,
    h6 = h[6]!,
    h7 = h[7]!,
    h8 = h[8]!;

  for (let y = 0; y < outHeight; y += 1) {
    const rowOff = y * outWidth;
    for (let x = 0; x < outWidth; x += 1) {
      const denom = h6 * x + h7 * y + h8;
      if (Math.abs(denom) < 1e-8) continue;
      const u = (h0 * x + h1 * y + h2) / denom;
      const v = (h3 * x + h4 * y + h5) / denom;

      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      const dstIdx = (rowOff + x) * 4;

      if (x0 < 0 || y0 < 0 || x0 >= sw - 1 || y0 >= sh - 1) {
        const cx = Math.max(0, Math.min(sw - 1, Math.round(u)));
        const cy = Math.max(0, Math.min(sh - 1, Math.round(v)));
        const sIdx = (cy * sw + cx) * 4;
        out[dstIdx] = sdata[sIdx]!;
        out[dstIdx + 1] = sdata[sIdx + 1]!;
        out[dstIdx + 2] = sdata[sIdx + 2]!;
        out[dstIdx + 3] = 255;
        continue;
      }

      const fx = u - x0;
      const fy = v - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * sw + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + sw * 4;
      const i11 = i01 + 4;

      out[dstIdx] = Math.round(
        sdata[i00]! * w00 +
          sdata[i10]! * w10 +
          sdata[i01]! * w01 +
          sdata[i11]! * w11,
      );
      out[dstIdx + 1] = Math.round(
        sdata[i00 + 1]! * w00 +
          sdata[i10 + 1]! * w10 +
          sdata[i01 + 1]! * w01 +
          sdata[i11 + 1]! * w11,
      );
      out[dstIdx + 2] = Math.round(
        sdata[i00 + 2]! * w00 +
          sdata[i10 + 2]! * w10 +
          sdata[i01 + 2]! * w01 +
          sdata[i11 + 2]! * w11,
      );
      out[dstIdx + 3] = 255;
    }
  }

  return { width: outWidth, height: outHeight, data: out };
}

function warpGrayPerspective(
  gray: Uint8Array,
  sw: number,
  sh: number,
  srcPts: readonly [Point2D, Point2D, Point2D, Point2D],
  outWidth: number,
  outHeight: number,
): Uint8Array | null {
  const dstPts: readonly [Point2D, Point2D, Point2D, Point2D] = [
    { x: 0, y: 0 },
    { x: outWidth - 1, y: 0 },
    { x: outWidth - 1, y: outHeight - 1 },
    { x: 0, y: outHeight - 1 },
  ];
  const h = computeInverseHomography(srcPts, dstPts);
  if (!h) return null;

  const out = new Uint8Array(outWidth * outHeight);
  const h0 = h[0]!,
    h1 = h[1]!,
    h2 = h[2]!,
    h3 = h[3]!,
    h4 = h[4]!,
    h5 = h[5]!,
    h6 = h[6]!,
    h7 = h[7]!,
    h8 = h[8]!;

  for (let y = 0; y < outHeight; y += 1) {
    const rowOff = y * outWidth;
    for (let x = 0; x < outWidth; x += 1) {
      const denom = h6 * x + h7 * y + h8;
      if (Math.abs(denom) < 1e-8) continue;
      const u = (h0 * x + h1 * y + h2) / denom;
      const v = (h3 * x + h4 * y + h5) / denom;
      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      if (x0 < 0 || y0 < 0 || x0 >= sw - 1 || y0 >= sh - 1) {
        const cx = Math.max(0, Math.min(sw - 1, Math.round(u)));
        const cy = Math.max(0, Math.min(sh - 1, Math.round(v)));
        out[rowOff + x] = gray[cy * sw + cx]!;
        continue;
      }
      const fx = u - x0;
      const fy = v - y0;
      const i00 = y0 * sw + x0;
      const val =
        gray[i00]! * (1 - fx) * (1 - fy) +
        gray[i00 + 1]! * fx * (1 - fy) +
        gray[i00 + sw]! * (1 - fx) * fy +
        gray[i00 + sw + 1]! * fx * fy;
      out[rowOff + x] = Math.round(val);
    }
  }
  return out;
}

/**
 * Scores how well a candidate upright orientation matches the layout's asymmetric
 * 12-block registration mark template (blocks occupy y: 0.26..0.91, non-symmetric under 180°).
 */
function scoreOrientationCandidate(
  gray: Uint8Array,
  width: number,
  height: number,
  layout: Zg60Layout,
): number {
  const halfW = Math.max(2, width * 0.01);
  const halfH = Math.max(2, height * 0.008);
  let score = 0;

  for (const block of layout.blocks) {
    const pts = [
      block.cornerMarks.topLeft,
      block.cornerMarks.topRight,
      block.cornerMarks.bottomRight,
      block.cornerMarks.bottomLeft,
    ];
    for (const pt of pts) {
      const px = pt.x * width;
      const py = pt.y * height;
      const inner = sampleGrayMeanRect(
        gray,
        width,
        height,
        px - halfW,
        py - halfH,
        px + halfW,
        py + halfH,
      );
      const outer = sampleGrayMeanRect(
        gray,
        width,
        height,
        px - halfW * 3,
        py - halfH * 3,
        px + halfW * 3,
        py + halfH * 3,
      );
      const localContrast = (outer - inner) / Math.max(1, outer);
      if (localContrast > 0.08) {
        score += localContrast;
      }
    }
  }
  return score;
}

/**
 * Measures locally normalized bubble fill ratio [0..1] against the paper ring around
 * the bubble and the local dark ink reference (handles uneven lighting gradients cleanly).
 */
function sampleBubbleFillRatio(
  gray: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  darkToPaperRatio: number,
): number {
  const innerRx = Math.max(1.5, rx * 0.65);
  const innerRy = Math.max(1.5, ry * 0.65);
  const ringInner = 1.25;
  const ringOuter = 1.65;

  const sx = Math.max(0, Math.floor(cx - rx * ringOuter));
  const ex = Math.min(width - 1, Math.ceil(cx + rx * ringOuter));
  const sy = Math.max(0, Math.floor(cy - ry * ringOuter));
  const ey = Math.min(height - 1, Math.ceil(cy + ry * ringOuter));

  let innerSum = 0;
  let innerCount = 0;
  const ringVals: number[] = [];

  for (let y = sy; y <= ey; y += 1) {
    const rowOff = y * width;
    for (let x = sx; x <= ex; x += 1) {
      const dxIn = (x - cx) / innerRx;
      const dyIn = (y - cy) / innerRy;
      if (dxIn * dxIn + dyIn * dyIn <= 1) {
        innerSum += gray[rowOff + x]!;
        innerCount += 1;
        continue;
      }
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const d2 = dx * dx + dy * dy;
      if (d2 >= ringInner * ringInner && d2 <= ringOuter * ringOuter) {
        ringVals.push(gray[rowOff + x]!);
      }
    }
  }

  if (innerCount === 0 || ringVals.length === 0) {
    return 0;
  }

  // Use 80th percentile of surrounding ring as local paper brightness (immune to neighboring outlines)
  ringVals.sort((a, b) => a - b);
  const localPaper = ringVals[Math.floor(ringVals.length * 0.8)]!;
  const innerMean = innerSum / innerCount;
  const expectedDark = localPaper * darkToPaperRatio;
  const span = Math.max(18, localPaper - expectedDark);

  return clamp01((localPaper - innerMean) / span);
}

function cropRgba(
  img: PipelineRgbaInput,
  x0: number,
  y0: number,
  cropW: number,
  cropH: number,
): PipelineRgbaInput {
  const sx = Math.max(0, Math.floor(x0));
  const sy = Math.max(0, Math.floor(y0));
  const w = Math.max(1, Math.min(img.width - sx, Math.ceil(cropW)));
  const h = Math.max(1, Math.min(img.height - sy, Math.ceil(cropH)));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const srcStart = ((sy + y) * img.width + sx) * 4;
    out.set(img.data.subarray(srcStart, srcStart + w * 4), y * w * 4);
  }
  return { width: w, height: h, data: out };
}

function upscaleAndStretchRgba(
  img: PipelineRgbaInput,
  scale: number,
): PipelineRgbaInput {
  const outW = img.width * scale;
  const outH = img.height * scale;
  const out = new Uint8ClampedArray(outW * outH * 4);

  let minLuma = 255;
  let maxLuma = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    const l = Math.round(
      img.data[i]! * 0.299 +
        img.data[i + 1]! * 0.587 +
        img.data[i + 2]! * 0.114,
    );
    if (l < minLuma) minLuma = l;
    if (l > maxLuma) maxLuma = l;
  }
  const range = Math.max(1, maxLuma - minLuma);

  for (let y = 0; y < outH; y += 1) {
    const sy = Math.min(img.height - 1, Math.floor(y / scale));
    for (let x = 0; x < outW; x += 1) {
      const sx = Math.min(img.width - 1, Math.floor(x / scale));
      const sIdx = (sy * img.width + sx) * 4;
      const dIdx = (y * outW + x) * 4;
      const l = Math.round(
        img.data[sIdx]! * 0.299 +
          img.data[sIdx + 1]! * 0.587 +
          img.data[sIdx + 2]! * 0.114,
      );
      const stretched = Math.max(
        0,
        Math.min(255, Math.round(((l - minLuma) / range) * 255)),
      );
      out[dIdx] = stretched;
      out[dIdx + 1] = stretched;
      out[dIdx + 2] = stretched;
      out[dIdx + 3] = 255;
    }
  }

  return { width: outW, height: outH, data: out };
}

async function defaultEncodeWarpedJpeg(
  image: PipelineRgbaInput,
  layout: Zg60Layout,
): Promise<ArrayBuffer> {
  if (typeof OffscreenCanvas === "undefined") {
    throw new Error("OffscreenCanvas unavailable for JPEG encoding.");
  }
  const canvas = new OffscreenCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Unable to acquire 2D context for warped JPEG encoding.");
  }
  const copy = new Uint8ClampedArray(image.data.length);
  copy.set(image.data);
  const imgData = new ImageData(copy, image.width, image.height);
  ctx.putImageData(imgData, 0, 0);

  let bestBuf: ArrayBuffer | null = null;
  for (const quality of layout.thresholds.jpegQualitySteps) {
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    const buf = await blob.arrayBuffer();
    bestBuf = buf;
    if (
      buf.byteLength <= layout.thresholds.jpegTargetMaxBytes &&
      buf.byteLength <= WARPED_SHEET_MAX_BYTES
    ) {
      return buf;
    }
  }
  if (!bestBuf || bestBuf.byteLength > WARPED_SHEET_MAX_BYTES) {
    throw new Error("Encoded warped JPEG exceeds 2 MB storage limit.");
  }
  return bestBuf;
}

export async function runOmrPipeline(
  image: PipelineRgbaInput,
  options: OmrPipelineOptions = {},
): Promise<OmrPipelineResult> {
  const layout = options.layout ?? DEFAULT_ZG60_LAYOUT;
  const validation = validateZg60Layout(layout);
  if (!validation.ok) {
    return {
      outcome: "rejected",
      rejectionFlag: "MARKS_NOT_FOUND",
      message: `Invalid layout specification: ${validation.errors.join("; ")}`,
    };
  }

  const scope = new MatScope();
  try {
    if (options.matFactory) {
      scope.track(options.matFactory("srcMat"));
      scope.track(options.matFactory("grayMat"));
    }

    if (options.throwAfterAlloc) {
      throw new Error("Simulated pipeline error after cv.Mat allocation.");
    }

    if (options.isCanceled?.()) {
      return {
        outcome: "rejected",
        rejectionFlag: "UNREADABLE_FILE",
        message: "Scan job canceled.",
      };
    }

    // 1. Auto-orientation detection across 0°, 90°, 180°, 270° (AC-11 / RED-6)
    const candidateRotations: readonly (0 | 90 | 180 | 270)[] =
      image.width > image.height
        ? [90, 270]
        : image.height > image.width
          ? [0, 180]
          : [0, 90, 180, 270];

    let bestRotation: 0 | 90 | 180 | 270 = candidateRotations[0]!;
    let bestOriented: PipelineRgbaInput = image;
    let bestGray: Uint8Array | null = null;
    let bestScore = -1;

    for (const rot of candidateRotations) {
      // To undo a sheet that was rotated by `rot` clockwise, rotate by (360 - rot) % 360
      const undoRot = ((360 - rot) % 360) as 0 | 90 | 180 | 270;
      const candidateImg = rotateRgbaImage(image, undoRot);
      const candidateGray = toGrayscale(candidateImg);
      const score = scoreOrientationCandidate(
        candidateGray,
        candidateImg.width,
        candidateImg.height,
        layout,
      );
      if (score > bestScore) {
        bestScore = score;
        bestRotation = rot;
        bestOriented = candidateImg;
        bestGray = candidateGray;
      }
    }

    const orientedGray = bestGray ?? toGrayscale(bestOriented);
    const ow = bestOriented.width;
    const oh = bestOriented.height;

    // 2. Detect 4 page corner registration marks (AC-10 / RED-8)
    const pageMarkSpecs = [
      layout.pageCornerMarks.topLeft,
      layout.pageCornerMarks.topRight,
      layout.pageCornerMarks.bottomRight,
      layout.pageCornerMarks.bottomLeft,
    ] as const;

    const detectedPageMarks: DetectedMark[] = [];
    for (const spec of pageMarkSpecs) {
      const expX = (spec.x + spec.width / 2) * ow;
      const expY = (spec.y + spec.height / 2) * oh;
      const markW = spec.width * ow;
      const markH = spec.height * oh;
      const mark = findRegistrationMark(
        orientedGray,
        ow,
        oh,
        expX,
        expY,
        markW,
        markH,
        markW * 2.2,
        markH * 2.2,
      );
      if (!mark || mark.contrast < layout.thresholds.minMarkContrast) {
        return {
          outcome: "rejected",
          rejectionFlag: "MARKS_NOT_FOUND",
          message: "One or more page corner registration marks could not be detected.",
        };
      }
      detectedPageMarks.push(mark);
    }

    if (options.matFactory) {
      scope.track(options.matFactory("warpedPageMat"));
    }

    // 3. Warp full page to canonical dimensions (clean image, zero baked overlays)
    const canonW = layout.canonicalSize.widthPx;
    const canonH = layout.canonicalSize.heightPx;
    const srcPagePts: readonly [Point2D, Point2D, Point2D, Point2D] = [
      { x: detectedPageMarks[0]!.cx, y: detectedPageMarks[0]!.cy },
      { x: detectedPageMarks[1]!.cx, y: detectedPageMarks[1]!.cy },
      { x: detectedPageMarks[2]!.cx, y: detectedPageMarks[2]!.cy },
      { x: detectedPageMarks[3]!.cx, y: detectedPageMarks[3]!.cy },
    ];
    const dstPagePts: readonly [Point2D, Point2D, Point2D, Point2D] = [
      {
        x:
          (layout.pageCornerMarks.topLeft.x +
            layout.pageCornerMarks.topLeft.width / 2) *
          canonW,
        y:
          (layout.pageCornerMarks.topLeft.y +
            layout.pageCornerMarks.topLeft.height / 2) *
          canonH,
      },
      {
        x:
          (layout.pageCornerMarks.topRight.x +
            layout.pageCornerMarks.topRight.width / 2) *
          canonW,
        y:
          (layout.pageCornerMarks.topRight.y +
            layout.pageCornerMarks.topRight.height / 2) *
          canonH,
      },
      {
        x:
          (layout.pageCornerMarks.bottomRight.x +
            layout.pageCornerMarks.bottomRight.width / 2) *
          canonW,
        y:
          (layout.pageCornerMarks.bottomRight.y +
            layout.pageCornerMarks.bottomRight.height / 2) *
          canonH,
      },
      {
        x:
          (layout.pageCornerMarks.bottomLeft.x +
            layout.pageCornerMarks.bottomLeft.width / 2) *
          canonW,
        y:
          (layout.pageCornerMarks.bottomLeft.y +
            layout.pageCornerMarks.bottomLeft.height / 2) *
          canonH,
      },
    ];

    const warpedPage = warpRgbaPerspective(
      bestOriented,
      srcPagePts,
      dstPagePts,
      canonW,
      canonH,
    );
    if (!warpedPage) {
      return {
        outcome: "rejected",
        rejectionFlag: "MARKS_NOT_FOUND",
        message: "Failed to compute page perspective homography.",
      };
    }

    const warpedGray = toGrayscale(warpedPage);
    options.onProgress?.(40);

    // Estimate dark-to-paper ratio from the 4 page corner marks (illumination-invariant)
    let ratioSum = 0;
    for (const pm of detectedPageMarks) {
      ratioSum += pm.darkMean / Math.max(1, pm.bgMean);
    }
    const pageDarkToPaperRatio = Math.max(
      0.02,
      Math.min(0.4, ratioSum / detectedPageMarks.length),
    );

    // 4. 12 independent block-level homographies & bubble sampling (AC-12, AC-13, AC-14)
    const answers = Array.from<string>({ length: 60 }).fill("");
    const perBubbleConfidence: PerBubbleConfidenceMap = {};
    const lowConfidenceItems: number[] = [];

    const blockMarkW = Math.max(6, canonW * 0.018);
    const blockMarkH = Math.max(6, canonH * 0.014);

    for (const block of layout.blocks) {
      if (options.isCanceled?.()) {
        return {
          outcome: "rejected",
          rejectionFlag: "UNREADABLE_FILE",
          message: "Scan job canceled.",
        };
      }

      const blockResult = decodeBlock(
        warpedGray,
        canonW,
        canonH,
        block,
        layout,
        blockMarkW,
        blockMarkH,
        pageDarkToPaperRatio,
        scope,
        options.matFactory,
      );
      if (!blockResult.ok) {
        return {
          outcome: "rejected",
          rejectionFlag: "MARKS_NOT_FOUND",
          message: blockResult.message,
        };
      }

      for (const item of blockResult.items) {
        answers[item.itemNumber - 1] = item.answer;
        perBubbleConfidence[String(item.itemNumber)] = item.confidence;
        if (item.lowConfidence) {
          lowConfidenceItems.push(item.itemNumber);
        }
      }
    }

    lowConfidenceItems.sort((a, b) => a - b);
    options.onProgress?.(65);

    // 5. Set A–D header bubble detection (AC-15)
    const detectedSet = detectSetHeader(
      warpedGray,
      canonW,
      canonH,
      layout,
      pageDarkToPaperRatio,
    );

    // 6. Multi-stage QR decode: 1) full warped sheet, 2) cropped qrRegion, 3) 2x upscaled & contrast-stretched crop (AC-16)
    let rawQrValue: string | null = null;
    let qrDecodeStage: 1 | 2 | 3 | null = null;
    if (options.qrDecoder) {
      const stage1 = await options.qrDecoder(warpedPage, 1);
      if (typeof stage1 === "string" && stage1.trim().length > 0) {
        rawQrValue = stage1.trim();
        qrDecodeStage = 1;
      } else {
        const qrCrop = cropRgba(
          warpedPage,
          layout.qrRegion.x * canonW,
          layout.qrRegion.y * canonH,
          layout.qrRegion.width * canonW,
          layout.qrRegion.height * canonH,
        );
        const stage2 = await options.qrDecoder(qrCrop, 2);
        if (typeof stage2 === "string" && stage2.trim().length > 0) {
          rawQrValue = stage2.trim();
          qrDecodeStage = 2;
        } else {
          const upscaled = upscaleAndStretchRgba(qrCrop, 2);
          const stage3 = await options.qrDecoder(upscaled, 3);
          if (typeof stage3 === "string" && stage3.trim().length > 0) {
            rawQrValue = stage3.trim();
            qrDecodeStage = 3;
          }
        }
      }
    }

    const sheetFlags: ParsedSheetFlag[] = [];
    if (rawQrValue === null) {
      sheetFlags.push("QR_UNREADABLE");
    }

    // 7. Encode clean compressed warped JPEG (AC-18)
    const jpegEncoder = options.jpegEncoder ?? defaultEncodeWarpedJpeg;
    const warpedJpegBuffer = await jpegEncoder(warpedPage, layout);
    options.onProgress?.(80);

    return {
      outcome: "parsed",
      answers,
      perBubbleConfidence,
      lowConfidenceItems,
      detectedSet,
      rawQrValue,
      qrDecodeStage,
      sheetFlags,
      detectedRotationDeg: bestRotation,
      warpedJpegBuffer,
      warpedWidth: canonW,
      warpedHeight: canonH,
    };
  } finally {
    scope.dispose();
  }
}

function decodeBlock(
  warpedGray: Uint8Array,
  canonW: number,
  canonH: number,
  block: Zg60BlockSpec,
  layout: Zg60Layout,
  blockMarkW: number,
  blockMarkH: number,
  fallbackDarkRatio: number,
  scope: MatScope,
  matFactory?: (label: string) => DeletableMat,
):
  | {
      readonly ok: true;
      readonly items: ReadonlyArray<{
        readonly itemNumber: number;
        readonly answer: string;
        readonly confidence: BubbleConfidenceEntry;
        readonly lowConfidence: boolean;
      }>;
    }
  | { readonly ok: false; readonly message: string } {
  const cornerPts = [
    block.cornerMarks.topLeft,
    block.cornerMarks.topRight,
    block.cornerMarks.bottomRight,
    block.cornerMarks.bottomLeft,
  ] as const;

  const detected: DetectedMark[] = [];
  for (const pt of cornerPts) {
    const expX = pt.x * canonW;
    const expY = pt.y * canonH;
    const mark = findRegistrationMark(
      warpedGray,
      canonW,
      canonH,
      expX,
      expY,
      blockMarkW,
      blockMarkH,
      blockMarkW * 1.15,
      blockMarkH * 1.15,
    );
    if (!mark || mark.contrast < layout.thresholds.minMarkContrast) {
      return {
        ok: false,
        message: `Missing registration mark in block ${block.blockId}.`,
      };
    }
    detected.push(mark);
  }

  if (matFactory) {
    scope.track(matFactory(`blockMat:${block.blockId}`));
  }

  const bw = block.canonicalSize.widthPx;
  const bh = block.canonicalSize.heightPx;
  const blockGray = warpGrayPerspective(
    warpedGray,
    canonW,
    canonH,
    [
      { x: detected[0]!.cx, y: detected[0]!.cy },
      { x: detected[1]!.cx, y: detected[1]!.cy },
      { x: detected[2]!.cx, y: detected[2]!.cy },
      { x: detected[3]!.cx, y: detected[3]!.cy },
    ],
    bw,
    bh,
  );
  if (!blockGray) {
    return {
      ok: false,
      message: `Failed to compute perspective homography for block ${block.blockId}.`,
    };
  }

  // Block-local dark-to-paper ratio from this block's own 4 corner marks
  let ratioSum = 0;
  for (const dm of detected) {
    ratioSum += dm.darkMean / Math.max(1, dm.bgMean);
  }
  const blockDarkRatio = Math.max(
    0.02,
    Math.min(0.45, ratioSum / detected.length || fallbackDarkRatio),
  );

  const {
    blankFillMaxRatio,
    shadedFillMinRatio,
    multiFillSecondMinRatio,
    lowConfidenceMarginMin,
  } = layout.thresholds;

  const items: Array<{
    readonly itemNumber: number;
    readonly answer: string;
    readonly confidence: BubbleConfidenceEntry;
    readonly lowConfidence: boolean;
  }> = [];

  for (const q of block.questions) {
    const fills: Record<AnswerChoice, number> = { A: 0, B: 0, C: 0, D: 0 };
    for (const choice of CHOICES) {
      const b = q.bubbles[choice];
      const ratio = sampleBubbleFillRatio(
        blockGray,
        bw,
        bh,
        b.cx * bw,
        b.cy * bh,
        b.r * bw,
        b.r * bh,
        blockDarkRatio,
      );
      fills[choice] = Math.round(clamp01(ratio) * 1000) / 1000;
    }

    const sorted = [...CHOICES]
      .map((c) => ({ choice: c, fill: fills[c] }))
      .sort((a, b) => b.fill - a.fill);

    const top1 = sorted[0]!;
    const top2 = sorted[1]!;

    const shadedChoices = CHOICES.filter((c) => fills[c] >= shadedFillMinRatio);
    const multiChoices = CHOICES.filter(
      (c) => fills[c] >= multiFillSecondMinRatio,
    );
    const hasAmbiguous = CHOICES.some(
      (c) => fills[c] > blankFillMaxRatio && fills[c] < shadedFillMinRatio,
    );

    let answer = "";
    let lowConfidence = false;

    if (multiChoices.length >= 2) {
      answer = multiChoices.join("");
      lowConfidence = hasAmbiguous;
    } else if (shadedChoices.length === 1) {
      answer = shadedChoices[0]!;
      if (hasAmbiguous || top1.fill - top2.fill < lowConfidenceMarginMin) {
        lowConfidence = true;
      }
    } else if (hasAmbiguous) {
      // Borderline/smudged bubble inside ambiguous band: flag LOW_CONFIDENCE (RED-9)
      answer = "";
      lowConfidence = true;
    } else {
      answer = "";
      lowConfidence = false;
    }

    items.push({
      itemNumber: q.itemNumber,
      answer,
      confidence: {
        A: fills.A,
        B: fills.B,
        C: fills.C,
        D: fills.D,
      },
      lowConfidence,
    });
  }

  return { ok: true, items };
}

function detectSetHeader(
  warpedGray: Uint8Array,
  canonW: number,
  canonH: number,
  layout: Zg60Layout,
  darkToPaperRatio: number,
): DetectedSetToken {
  const fills: Record<ExamSet, number> = { A: 0, B: 0, C: 0, D: 0 };
  for (const s of SETS) {
    const box = layout.setBoxes[s];
    fills[s] = sampleBubbleFillRatio(
      warpedGray,
      canonW,
      canonH,
      box.cx * canonW,
      box.cy * canonH,
      box.rx * canonW,
      box.ry * canonH,
      darkToPaperRatio,
    );
  }

  const { blankFillMaxRatio, shadedFillMinRatio, lowConfidenceMarginMin } =
    layout.thresholds;

  const shaded = SETS.filter((s) => fills[s] >= shadedFillMinRatio);
  const ambiguous = SETS.filter(
    (s) => fills[s] > blankFillMaxRatio && fills[s] < shadedFillMinRatio,
  );

  if (shaded.length === 0 && ambiguous.length === 0) {
    return null;
  }
  if (shaded.length === 1 && ambiguous.length === 0) {
    const sorted = SETS.map((s) => fills[s]).sort((a, b) => b - a);
    if (sorted[0]! - sorted[1]! >= lowConfidenceMarginMin) {
      return shaded[0]!;
    }
  }
  return "AMBIGUOUS";
}
