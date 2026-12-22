export interface RgbaImageBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export function rotateRgbaImage(
  img: RgbaImageBuffer,
  rotationDeg: 0 | 90 | 180 | 270,
): RgbaImageBuffer {
  if (rotationDeg === 0) {
    return img;
  }
  const { width, height, data } = img;
  const outWidth = rotationDeg === 90 || rotationDeg === 270 ? height : width;
  const outHeight = rotationDeg === 90 || rotationDeg === 270 ? width : height;
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let nx = x;
      let ny = y;
      if (rotationDeg === 90) {
        nx = height - 1 - y;
        ny = x;
      } else if (rotationDeg === 180) {
        nx = width - 1 - x;
        ny = height - 1 - y;
      } else if (rotationDeg === 270) {
        nx = y;
        ny = width - 1 - x;
      }
      const srcIdx = (y * width + x) * 4;
      const dstIdx = (ny * outWidth + nx) * 4;
      out[dstIdx] = data[srcIdx]!;
      out[dstIdx + 1] = data[srcIdx + 1]!;
      out[dstIdx + 2] = data[srcIdx + 2]!;
      out[dstIdx + 3] = data[srcIdx + 3]!;
    }
  }

  return { width: outWidth, height: outHeight, data: out };
}
