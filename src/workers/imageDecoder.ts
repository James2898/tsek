import type { ExifMetadata, ExifOrientation } from "@/domain/omrProtocol";
import { isValidUtcTimestamp } from "@/services/timestamps";

export const MAX_IMAGE_PIXELS = 40_000_000;

export function assertValidImageDimensions(
  width: number,
  height: number,
): void {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new Error(
      `UNREADABLE_FILE: Invalid image dimensions (${String(width)}x${String(height)}).`,
    );
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    throw new Error(
      `UNREADABLE_FILE: Image dimensions (${width}x${height}) exceed maximum supported size (${MAX_IMAGE_PIXELS} pixels).`,
    );
  }
}

export type DetectedImageFormat = "jpeg" | "png" | "webp" | "heic" | "unknown";

export interface DecodedRgbaImage {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
  readonly format: DetectedImageFormat;
  readonly exif: ExifMetadata;
}

export type HeicDecodeAdapter = (
  bytes: Uint8Array,
) => Promise<{
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
}>;

export interface DecodeImageOptions {
  readonly heicDecoder?: HeicDecodeAdapter;
  readonly standardDecoder?: (
    bytes: Uint8Array,
    format: Exclude<DetectedImageFormat, "heic" | "unknown">,
  ) => Promise<{
    readonly width: number;
    readonly height: number;
    readonly rgba: Uint8ClampedArray;
  }>;
  readonly exifOverride?: ExifMetadata;
  readonly useExifrFallback?: boolean;
}

const HEIC_BRANDS: ReadonlySet<string> = new Set([
  "heic",
  "heix",
  "hevc",
  "hevx",
  "heim",
  "heis",
  "hevm",
  "hevs",
  "mif1",
  "msf1",
]);

const MIME_BY_FORMAT = new Map<
  Exclude<DetectedImageFormat, "unknown">,
  string
>([
  ["jpeg", "image/jpeg"],
  ["png", "image/png"],
  ["webp", "image/webp"],
  ["heic", "image/heic"],
]);

/**
 * Cross-realm safe conversion to Uint8Array (LESSON-007: uses ArrayBuffer.isView).
 */
export function toUint8Array(input: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  return new Uint8Array(input);
}

/**
 * Per-invocation Object URL tracker (SEED-004: never globally revokes concurrent previews).
 */
export class ObjectUrlScope {
  private readonly urls: string[] = [];

  createObjectUrl(blob: Blob): string {
    const url = URL.createObjectURL(blob);
    this.urls.push(url);
    return url;
  }

  revokeAll(): void {
    while (this.urls.length > 0) {
      const url = this.urls.pop()!;
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore already-revoked or non-browser environments
      }
    }
  }
}

function readAscii4(bytes: Uint8Array, offset: number): string {
  if (offset + 4 > bytes.byteLength) {
    return "";
  }
  return String.fromCharCode(
    bytes[offset]!,
    bytes[offset + 1]!,
    bytes[offset + 2]!,
    bytes[offset + 3]!,
  );
}

export function detectImageFormat(
  input: ArrayBuffer | ArrayBufferView,
): DetectedImageFormat {
  const bytes = toUint8Array(input);
  const len = bytes.byteLength;
  if (len < 3) {
    return "unknown";
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    len >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "png";
  }

  // WebP: RIFF....WEBP
  if (
    len >= 12 &&
    readAscii4(bytes, 0) === "RIFF" &&
    readAscii4(bytes, 8) === "WEBP"
  ) {
    return "webp";
  }

  // HEIC/HEIF: ISO BMFF ftyp box (bytes 4-7 == "ftyp") + brand in HEIC_BRANDS
  if (len >= 12 && readAscii4(bytes, 4) === "ftyp") {
    const majorBrand = readAscii4(bytes, 8).toLowerCase();
    if (HEIC_BRANDS.has(majorBrand)) {
      return "heic";
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const boxSize = Math.min(len, view.getUint32(0, false));
    for (let pos = 16; pos + 4 <= boxSize; pos += 4) {
      const compatBrand = readAscii4(bytes, pos).toLowerCase();
      if (HEIC_BRANDS.has(compatBrand)) {
        return "heic";
      }
    }
  }

  return "unknown";
}

function normalizeExifOrientation(raw: unknown): ExifOrientation {
  if (
    typeof raw === "number" &&
    Number.isInteger(raw) &&
    raw >= 1 &&
    raw <= 8
  ) {
    return raw as ExifOrientation;
  }
  return 1;
}

export function formatExifDateTimeToUtc(
  rawDateTime: unknown,
  rawOffset?: unknown,
): string | null {
  if (
    Object.prototype.toString.call(rawDateTime) === "[object Date]" &&
    typeof (rawDateTime as { getTime?: unknown }).getTime === "function"
  ) {
    const ms = (rawDateTime as Date).getTime();
    if (!Number.isFinite(ms)) return null;
    const iso = new Date(ms).toISOString();
    return isValidUtcTimestamp(iso) ? iso : null;
  }

  if (typeof rawDateTime !== "string") {
    return null;
  }

  const trimmed = rawDateTime.trim().replace(/\0+$/, "");
  if (isValidUtcTimestamp(trimmed)) {
    return trimmed;
  }

  // Standard EXIF format: "YYYY:MM:DD HH:MM:SS"
  const match =
    /^(\d{4})[:/-](\d{2})[:/-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(
      trimmed,
    );
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  let offsetSuffix = "Z";
  if (typeof rawOffset === "string") {
    const cleanOff = rawOffset.trim().replace(/\0+$/, "");
    if (/^[+-]\d{2}:\d{2}$/.test(cleanOff)) {
      offsetSuffix = cleanOff;
    } else if (/^[+-]\d{4}$/.test(cleanOff)) {
      offsetSuffix = `${cleanOff.slice(0, 3)}:${cleanOff.slice(3)}`;
    }
  }

  const pad2 = (n: number) => String(n).padStart(2, "0");
  // Verify calendar date via Date.UTC
  const checkMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const checkDate = new Date(checkMs);
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() + 1 !== month ||
    checkDate.getUTCDate() !== day
  ) {
    return null;
  }

  const candidate = `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}${offsetSuffix}`;
  return isValidUtcTimestamp(candidate) ? candidate : null;
}

function readAsciiString(
  bytes: Uint8Array,
  start: number,
  length: number,
): string {
  const end = Math.min(bytes.byteLength, start + length);
  let out = "";
  for (let i = start; i < end; i += 1) {
    const ch = bytes[i]!;
    if (ch === 0) break;
    out += String.fromCharCode(ch);
  }
  return out;
}

/**
 * Pure-TS EXIF parser for JPEG APP1 (Orientation 1..8 + DateTimeOriginal + OffsetTimeOriginal).
 * Never throws on malformed/truncated headers.
 */
export function parseExifMetadata(
  input: ArrayBuffer | ArrayBufferView,
): ExifMetadata {
  const fallback: ExifMetadata = { orientation: 1, capturedAtUtc: null };
  try {
    const bytes = toUint8Array(input);
    if (bytes.byteLength < 12) return fallback;
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return fallback;

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 2;

    while (offset + 4 <= bytes.byteLength) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1]!;
      // SOS or EOI
      if (marker === 0xda || marker === 0xd9) break;
      const segLength = view.getUint16(offset + 2, false);
      if (segLength < 2 || offset + 2 + segLength > bytes.byteLength) break;

      if (marker === 0xe1 && segLength >= 14) {
        const header = readAsciiString(bytes, offset + 4, 6);
        if (header === "Exif") {
          const tiffStart = offset + 10;
          if (tiffStart + 8 > bytes.byteLength) return fallback;
          const byteOrder = readAsciiString(bytes, tiffStart, 2);
          const littleEndian = byteOrder === "II";
          if (!littleEndian && byteOrder !== "MM") return fallback;

          const firstIfdOffset = view.getUint32(tiffStart + 4, littleEndian);
          const ifd0Pos = tiffStart + firstIfdOffset;
          if (ifd0Pos + 2 > bytes.byteLength) return fallback;

          let orientation: ExifOrientation = 1;
          let exifIfdOffset: number | null = null;
          let rawDateTime: string | null = null;
          let rawOffset: string | null = null;

          const entryCount = view.getUint16(ifd0Pos, littleEndian);
          for (let i = 0; i < entryCount; i += 1) {
            const entryPos = ifd0Pos + 2 + i * 12;
            if (entryPos + 12 > bytes.byteLength) break;
            const tag = view.getUint16(entryPos, littleEndian);
            if (tag === 0x0112) {
              orientation = normalizeExifOrientation(
                view.getUint16(entryPos + 8, littleEndian),
              );
            } else if (tag === 0x8769) {
              exifIfdOffset = view.getUint32(entryPos + 8, littleEndian);
            }
          }

          if (exifIfdOffset !== null) {
            const exifPos = tiffStart + exifIfdOffset;
            if (exifPos + 2 <= bytes.byteLength) {
              const exifCount = view.getUint16(exifPos, littleEndian);
              for (let i = 0; i < exifCount; i += 1) {
                const entryPos = exifPos + 2 + i * 12;
                if (entryPos + 12 > bytes.byteLength) break;
                const tag = view.getUint16(entryPos, littleEndian);
                const count = view.getUint32(entryPos + 4, littleEndian);
                const valueOffset = view.getUint32(entryPos + 8, littleEndian);
                if (tag === 0x9003 && count > 0) {
                  const strPos =
                    count <= 4 ? entryPos + 8 : tiffStart + valueOffset;
                  rawDateTime = readAsciiString(bytes, strPos, count);
                } else if (tag === 0x9011 && count > 0) {
                  const strPos =
                    count <= 4 ? entryPos + 8 : tiffStart + valueOffset;
                  rawOffset = readAsciiString(bytes, strPos, count);
                }
              }
            }
          }

          return {
            orientation,
            capturedAtUtc: formatExifDateTimeToUtc(rawDateTime, rawOffset),
          };
        }
      }

      offset += 2 + segLength;
    }
  } catch {
    return fallback;
  }
  return fallback;
}

export async function extractExifMetadataAsync(
  input: ArrayBuffer | ArrayBufferView,
): Promise<ExifMetadata> {
  const bytes = toUint8Array(input);
  const parsed = parseExifMetadata(bytes);
  if (parsed.orientation !== 1 || parsed.capturedAtUtc !== null) {
    return parsed;
  }
  try {
    const exifr = await import("exifr");
    const raw = (await exifr.parse(bytes, [
      "Orientation",
      "DateTimeOriginal",
      "OffsetTimeOriginal",
    ])) as Record<string, unknown> | undefined;
    if (!raw || typeof raw !== "object") {
      return parsed;
    }
    const orientation = normalizeExifOrientation(
      Object.hasOwn(raw, "Orientation") ? raw.Orientation : 1,
    );
    const dt = Object.hasOwn(raw, "DateTimeOriginal")
      ? raw.DateTimeOriginal
      : null;
    const off = Object.hasOwn(raw, "OffsetTimeOriginal")
      ? raw.OffsetTimeOriginal
      : null;
    return {
      orientation,
      capturedAtUtc: formatExifDateTimeToUtc(dt, off),
    };
  } catch {
    return parsed;
  }
}

export function applyExifOrientation(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  orientation: ExifOrientation,
): { readonly width: number; readonly height: number; readonly rgba: Uint8ClampedArray } {
  assertValidImageDimensions(width, height);
  if (rgba.byteLength < width * height * 4) {
    throw new Error("UNREADABLE_FILE: RGBA pixel buffer is truncated.");
  }
  if (orientation === 1) {
    return { width, height, rgba };
  }

  const swapDims = orientation >= 5 && orientation <= 8;
  const outW = swapDims ? height : width;
  const outH = swapDims ? width : height;
  const out = new Uint8ClampedArray(outW * outH * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let nx = x;
      let ny = y;
      switch (orientation) {
        case 2:
          nx = width - 1 - x;
          ny = y;
          break;
        case 3:
          nx = width - 1 - x;
          ny = height - 1 - y;
          break;
        case 4:
          nx = x;
          ny = height - 1 - y;
          break;
        case 5:
          nx = y;
          ny = x;
          break;
        case 6:
          nx = height - 1 - y;
          ny = x;
          break;
        case 7:
          nx = height - 1 - y;
          ny = width - 1 - x;
          break;
        case 8:
          nx = y;
          ny = width - 1 - x;
          break;
      }
      const srcIdx = (y * width + x) * 4;
      const dstIdx = (ny * outW + nx) * 4;
      out[dstIdx] = rgba[srcIdx]!;
      out[dstIdx + 1] = rgba[srcIdx + 1]!;
      out[dstIdx + 2] = rgba[srcIdx + 2]!;
      out[dstIdx + 3] = rgba[srcIdx + 3]!;
    }
  }

  return { width: outW, height: outH, rgba: out };
}

async function decodeWithBrowserBitmap(
  bytes: Uint8Array,
  format: Exclude<DetectedImageFormat, "unknown">,
): Promise<{
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
}> {
  if (
    typeof createImageBitmap !== "function" ||
    typeof OffscreenCanvas === "undefined"
  ) {
    throw new Error("UNREADABLE_FILE: Browser bitmap decoder unavailable.");
  }
  const mime = MIME_BY_FORMAT.get(format) ?? "application/octet-stream";
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mime });
  // Use imageOrientation: "none" so our explicit EXIF orientation step stays deterministic
  const bitmap = await createImageBitmap(blob, { imageOrientation: "none" });
  try {
    assertValidImageDimensions(bitmap.width, bitmap.height);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("UNREADABLE_FILE: Unable to acquire 2D canvas context.");
    }
    ctx.drawImage(bitmap, 0, 0);
    const imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    return {
      width: bitmap.width,
      height: bitmap.height,
      rgba: imageData.data,
    };
  } finally {
    bitmap.close();
  }
}

export async function decodeImageBuffer(
  input: ArrayBuffer | ArrayBufferView,
  options: DecodeImageOptions = {},
): Promise<DecodedRgbaImage> {
  const bytes = toUint8Array(input);
  if (bytes.byteLength === 0) {
    throw new Error("UNREADABLE_FILE: Image buffer is empty.");
  }

  const format = detectImageFormat(bytes);
  if (format === "unknown") {
    throw new Error("UNREADABLE_FILE: Unsupported or corrupted image header.");
  }

  const exif =
    options.exifOverride ??
    (options.useExifrFallback
      ? await extractExifMetadataAsync(bytes)
      : parseExifMetadata(bytes));

  let rawDecoded: {
    readonly width: number;
    readonly height: number;
    readonly rgba: Uint8ClampedArray;
  };

  if (format === "heic") {
    if (!options.heicDecoder) {
      throw new Error(
        "HEIC_MAIN_THREAD_REQUIRED: No HEIC decoder configured in this context.",
      );
    }
    rawDecoded = await options.heicDecoder(bytes);
  } else if (options.standardDecoder) {
    rawDecoded = await options.standardDecoder(bytes, format);
  } else {
    rawDecoded = await decodeWithBrowserBitmap(bytes, format);
  }

  if (
    rawDecoded.width <= 0 ||
    rawDecoded.height <= 0 ||
    rawDecoded.rgba.byteLength < rawDecoded.width * rawDecoded.height * 4
  ) {
    throw new Error("UNREADABLE_FILE: Decoded pixel buffer is invalid.");
  }

  const oriented = applyExifOrientation(
    rawDecoded.rgba,
    rawDecoded.width,
    rawDecoded.height,
    exif.orientation,
  );

  return {
    width: oriented.width,
    height: oriented.height,
    rgba: oriented.rgba,
    format,
    exif,
  };
}
