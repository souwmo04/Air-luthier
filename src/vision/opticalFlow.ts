import type { Point } from './types';

export interface Gray {
  width: number;
  height: number;
  data: Float32Array;
}

export function toGray(img: { width: number; height: number; data: Uint8ClampedArray }): Gray {
  const out = new Float32Array(img.width * img.height);
  for (let i = 0; i < out.length; i++) {
    out[i] = 0.299 * img.data[i * 4] + 0.587 * img.data[i * 4 + 1] + 0.114 * img.data[i * 4 + 2];
  }
  return { width: img.width, height: img.height, data: out };
}

/** Halves an image, averaging each 2x2 block to limit aliasing. */
function halve(g: Gray): Gray {
  const width = g.width >> 1;
  const height = g.height >> 1;
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * 2 * g.width + x * 2;
      data[y * width + x] = (g.data[i] + g.data[i + 1] + g.data[i + g.width] + g.data[i + g.width + 1]) / 4;
    }
  }
  return { width, height, data };
}

export function pyramid(g: Gray, levels = 4): Gray[] {
  const out = [g];
  while (out.length < levels && Math.min(g.width, g.height) >> out.length >= 24) {
    out.push(halve(out[out.length - 1]));
  }
  return out;
}

function sample(g: Gray, x: number, y: number): number {
  const cx = Math.min(Math.max(x, 0), g.width - 1.001);
  const cy = Math.min(Math.max(y, 0), g.height - 1.001);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const fx = cx - x0;
  const fy = cy - y0;
  const i = y0 * g.width + x0;
  return (
    (g.data[i] * (1 - fx) + g.data[i + 1] * fx) * (1 - fy) +
    (g.data[i + g.width] * (1 - fx) + g.data[i + g.width + 1] * fx) * fy
  );
}
