import { describe, expect, it, vi } from "vitest";
import {
  MAX_IMAGE_PIXELS,
  assertValidImageDimensions,
  decodeImageBuffer,
  detectImageFormat,
  parseExifMetadata,
} from "@/workers/imageDecoder";

function makeHeicBuffer(brand = "heic"): Uint8Array {
  // ISO BMFF box: 4-byte size + "ftyp" + 4-byte major brand
  const buf = new Uint8Array(24);
  buf[3] = 24;
  buf[4] = 0x66; // f
  buf[5] = 0x74; // t
  buf[6] = 0x79; // y
  buf[7] = 0x70; // p
  for (let i = 0; i < 4; i += 1) {
    buf[8 + i] = brand.charCodeAt(i);
  }
  return buf;
}

describe("P4.1 imageDecoder (RED-3 & EXIF/magic bytes)", () => {
  it("RED-3: detects HEIC by magic bytes (ftyp + heic/mif1) and routes through JS HEIC decoder adapter before OpenCV even if renamed", async () => {
    const heicBytes = makeHeicBuffer("heic");
    const mif1Bytes = makeHeicBuffer("mif1");

    expect(detectImageFormat(heicBytes)).toBe("heic");
    expect(detectImageFormat(mif1Bytes)).toBe("heic");

    const heicDecoder = vi.fn(async () => ({
      width: 4,
      height: 4,
      rgba: new Uint8ClampedArray(4 * 4 * 4).fill(255),
    }));
    const standardDecoder = vi.fn();

    const decoded = await decodeImageBuffer(heicBytes, {
      heicDecoder,
      standardDecoder,
    });

    expect(heicDecoder).toHaveBeenCalledTimes(1);
    expect(standardDecoder).not.toHaveBeenCalled();
    expect(decoded.format).toBe("heic");
    expect(decoded.width).toBe(4);
    expect(decoded.height).toBe(4);
  });

  it("detects JPEG, PNG, WebP, and rejects empty/unknown buffers safely", () => {
    expect(detectImageFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(
      "jpeg",
    );
    expect(
      detectImageFormat(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      ),
    ).toBe("png");
    expect(
      detectImageFormat(
        new Uint8Array([
          0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42,
          0x50,
        ]),
      ),
    ).toBe("webp");
    expect(detectImageFormat(new Uint8Array([]))).toBe("unknown");
    expect(detectImageFormat(new Uint8Array([1, 2, 3, 4]))).toBe("unknown");
  });

  it("parseExifMetadata never throws on malformed buffers and defaults to orientation 1 + null timestamp", () => {
    const exif = parseExifMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x02]));
    expect(exif.orientation).toBe(1);
    expect(exif.capturedAtUtc).toBeNull();
  });

  it("assertValidImageDimensions rejects non-positive, non-integer, and oversized pixel allocations with UNREADABLE_FILE", () => {
    expect(() => assertValidImageDimensions(0, 100)).toThrow(/UNREADABLE_FILE/);
    expect(() => assertValidImageDimensions(-10, 100)).toThrow(/UNREADABLE_FILE/);
    expect(() => assertValidImageDimensions(100.5, 100)).toThrow(/UNREADABLE_FILE/);
    expect(() => assertValidImageDimensions(10000, 5000)).toThrow(/UNREADABLE_FILE/);
    expect(10000 * 5000).toBeGreaterThan(MAX_IMAGE_PIXELS);
    expect(() => assertValidImageDimensions(1200, 1553)).not.toThrow();
  });
});
