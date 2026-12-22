import {
  DEFAULT_ZG60_LAYOUT,
  type Zg60Layout,
} from "@/domain/zg60Layout";
import type { AnswerChoice, ExamSet } from "@/services/database.types";
import { rotateRgbaImage, type RgbaImageBuffer } from "@/workers/imageOps";

export { rotateRgbaImage };

export interface SyntheticBubbleOverride {
  readonly itemNumber: number; // 1..60
  readonly choice: AnswerChoice;
  readonly fillIntensity: number; // 0 = paper white, 1 = solid black; ~0.38 = smudged/borderline
}

export interface SyntheticLightingGradient {
  readonly topLeftBrightness: number; // e.g. 1.0
  readonly bottomRightBrightness: number; // e.g. 0.45
}

export interface SyntheticZg60Options {
  readonly layout?: Zg60Layout;
  readonly width?: number;
  readonly height?: number;
  /** Map or array of length 60: "A" | "B" | "C" | "D" | "" | multi e.g. "AC" */
  readonly answers?: readonly string[];
  readonly set?: ExamSet | "AMBIGUOUS" | null;
  readonly bubbleOverrides?: readonly SyntheticBubbleOverride[];
  readonly rotationDeg?: 0 | 90 | 180 | 270;
  readonly lightingGradient?: SyntheticLightingGradient;
  readonly omitPageCorner?: "topLeft" | "topRight" | "bottomRight" | "bottomLeft";
  readonly omitBlockCorner?: {
    readonly blockId: string;
    readonly corner: "topLeft" | "topRight" | "bottomRight" | "bottomLeft";
  };
}

export type SyntheticRgbaImage = RgbaImageBuffer;

const CHOICES: readonly AnswerChoice[] = ["A", "B", "C", "D"];

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

function setPixel(
  data: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
  gray: number,
): void {
  const idx = (y * width + x) * 4;
  const g = clampByte(gray);
  data[idx] = g;
  data[idx + 1] = g;
  data[idx + 2] = g;
  data[idx + 3] = 255;
}

function fillRect(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  gray: number,
): void {
  const startX = Math.max(0, Math.floor(x0));
  const endX = Math.min(width - 1, Math.ceil(x1));
  const startY = Math.max(0, Math.floor(y0));
  const endY = Math.min(height - 1, Math.ceil(y1));
  for (let y = startY; y <= endY; y += 1) {
    for (let x = startX; x <= endX; x += 1) {
      setPixel(data, width, x, y, gray);
    }
  }
}

function drawBubble(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  fillIntensity: number,
): void {
  const startX = Math.max(0, Math.floor(cx - rx - 2));
  const endX = Math.min(width - 1, Math.ceil(cx + rx + 2));
  const startY = Math.max(0, Math.floor(cy - ry - 2));
  const endY = Math.min(height - 1, Math.ceil(cy + ry + 2));

  // Paper white = 248, solid ink = 22
  const fillGray = 248 - Math.max(0, Math.min(1, fillIntensity)) * (248 - 22);

  for (let y = startY; y <= endY; y += 1) {
    for (let x = startX; x <= endX; x += 1) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist <= 0.85) {
        if (fillIntensity > 0) {
          setPixel(data, width, x, y, fillGray);
        }
      } else if (dist <= 1.05) {
        // Thin printed bubble outline
        setPixel(data, width, x, y, 165);
      }
    }
  }
}

export function renderSyntheticZg60Sheet(
  options: SyntheticZg60Options = {},
): SyntheticRgbaImage {
  const layout = options.layout ?? DEFAULT_ZG60_LAYOUT;
  const width = options.width ?? Math.round(layout.canonicalSize.widthPx / 2);
  const height = options.height ?? Math.round(layout.canonicalSize.heightPx / 2);
  const data = new Uint8ClampedArray(width * height * 4);

  // Fill white paper background (248)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 248;
    data[i + 1] = 248;
    data[i + 2] = 248;
    data[i + 3] = 255;
  }

  // 1. Page corner registration marks
  const pageCorners = [
    ["topLeft", layout.pageCornerMarks.topLeft],
    ["topRight", layout.pageCornerMarks.topRight],
    ["bottomRight", layout.pageCornerMarks.bottomRight],
    ["bottomLeft", layout.pageCornerMarks.bottomLeft],
  ] as const;

  for (const [cornerName, rect] of pageCorners) {
    if (options.omitPageCorner === cornerName) {
      continue;
    }
    fillRect(
      data,
      width,
      height,
      rect.x * width,
      rect.y * height,
      (rect.x + rect.width) * width,
      (rect.y + rect.height) * height,
      15,
    );
  }

  // 2. Set A-D header bubbles
  const setTargets = new Set<ExamSet>();
  if (options.set === "AMBIGUOUS") {
    setTargets.add("A");
    setTargets.add("B");
  } else if (options.set) {
    setTargets.add(options.set);
  }
  for (const setKey of layout.sets) {
    const box = layout.setBoxes[setKey];
    drawBubble(
      data,
      width,
      height,
      box.cx * width,
      box.cy * height,
      box.rx * width,
      box.ry * height,
      setTargets.has(setKey) ? 0.95 : 0,
    );
  }

  // 3. Build override map for smudged/borderline bubbles
  const overrideMap = new Map<string, number>();
  for (const ov of options.bubbleOverrides ?? []) {
    overrideMap.set(`${ov.itemNumber}:${ov.choice}`, ov.fillIntensity);
  }

  // 4. Render 12 blocks with 4 corner marks each + 5 questions × 4 bubbles
  const blockMarkHalfW = Math.max(3, Math.round(width * 0.009));
  const blockMarkHalfH = Math.max(3, Math.round(height * 0.007));

  for (const block of layout.blocks) {
    const corners = [
      ["topLeft", block.cornerMarks.topLeft],
      ["topRight", block.cornerMarks.topRight],
      ["bottomRight", block.cornerMarks.bottomRight],
      ["bottomLeft", block.cornerMarks.bottomLeft],
    ] as const;

    for (const [cornerName, pt] of corners) {
      if (
        options.omitBlockCorner?.blockId === block.blockId &&
        options.omitBlockCorner.corner === cornerName
      ) {
        continue;
      }
      const px = pt.x * width;
      const py = pt.y * height;
      fillRect(
        data,
        width,
        height,
        px - blockMarkHalfW,
        py - blockMarkHalfH,
        px + blockMarkHalfW,
        py + blockMarkHalfH,
        18,
      );
    }

    const bx0 = block.cornerMarks.topLeft.x * width;
    const by0 = block.cornerMarks.topLeft.y * height;
    const bw = (block.cornerMarks.topRight.x - block.cornerMarks.topLeft.x) * width;
    const bh = (block.cornerMarks.bottomLeft.y - block.cornerMarks.topLeft.y) * height;

    for (const q of block.questions) {
      const answerStr = (options.answers?.[q.itemNumber - 1] ?? "").toUpperCase();
      for (const choice of CHOICES) {
        const bSpec = q.bubbles[choice];
        const overrideKey = `${q.itemNumber}:${choice}`;
        let intensity = answerStr.includes(choice) ? 0.95 : 0;
        if (overrideMap.has(overrideKey)) {
          intensity = overrideMap.get(overrideKey)!;
        }
        drawBubble(
          data,
          width,
          height,
          bx0 + bSpec.cx * bw,
          by0 + bSpec.cy * bh,
          bSpec.r * bw,
          bSpec.r * bh,
          intensity,
        );
      }
    }
  }

  // 5. Apply optional uneven linear lighting gradient across the sheet (RED-7)
  if (options.lightingGradient) {
    const { topLeftBrightness, bottomRightBrightness } = options.lightingGradient;
    for (let y = 0; y < height; y += 1) {
      const fy = y / Math.max(1, height - 1);
      for (let x = 0; x < width; x += 1) {
        const fx = x / Math.max(1, width - 1);
        const t = (fx + fy) * 0.5;
        const factor =
          topLeftBrightness + (bottomRightBrightness - topLeftBrightness) * t;
        const idx = (y * width + x) * 4;
        data[idx] = clampByte(data[idx]! * factor);
        data[idx + 1] = clampByte(data[idx + 1]! * factor);
        data[idx + 2] = clampByte(data[idx + 2]! * factor);
      }
    }
  }

  const baseImage: SyntheticRgbaImage = { width, height, data };
  return rotateRgbaImage(baseImage, options.rotationDeg ?? 0);
}
