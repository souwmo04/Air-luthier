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

/**
 * Pyramidal Lucas-Kanade: follows one point (in pixels) from `prev` to `next`.
 * Large motion is found on the small images first and refined on larger ones.
 * Returns null where the patch has too little texture or leaves the image.
 */
export function trackPoint(prev: Gray[], next: Gray[], p: Point, radius = 7, iterations = 12): Point | null {
  let dx = 0;
  let dy = 0;
  const n = (2 * radius + 1) ** 2;
  const patch = new Float32Array(n);
  const gx = new Float32Array(n);
  const gy = new Float32Array(n);

  for (let level = prev.length - 1; level >= 0; level--) {
    const a = prev[level];
    const b = next[level];
    const s = 1 / 2 ** level;
    // Pixel centres shift by half a pixel at each halving.
    const px = (p.x + 0.5) * s - 0.5;
    const py = (p.y + 0.5) * s - 0.5;
    let xx = 0;
    let xy = 0;
    let yy = 0;
    let k = 0;
    for (let j = -radius; j <= radius; j++) {
      for (let i = -radius; i <= radius; i++, k++) {
        const x = px + i;
        const y = py + j;
        patch[k] = sample(a, x, y);
        gx[k] = (sample(a, x + 1, y) - sample(a, x - 1, y)) / 2;
        gy[k] = (sample(a, x, y + 1) - sample(a, x, y - 1)) / 2;
        xx += gx[k] * gx[k];
        xy += gx[k] * gy[k];
        yy += gy[k] * gy[k];
      }
    }
    const det = xx * yy - xy * xy;
    const minEigen = (xx + yy - Math.sqrt((xx - yy) ** 2 + 4 * xy * xy)) / 2 / n;
    if (minEigen < 0.5) {
      if (level === 0) return null;
      dx *= 2;
      dy *= 2;
      continue;
    }
    for (let it = 0; it < iterations; it++) {
      let ex = 0;
      let ey = 0;
      k = 0;
      for (let j = -radius; j <= radius; j++) {
        for (let i = -radius; i <= radius; i++, k++) {
          const diff = patch[k] - sample(b, px + i + dx, py + j + dy);
          ex += diff * gx[k];
          ey += diff * gy[k];
        }
      }
      const ux = (yy * ex - xy * ey) / det;
      const uy = (xx * ey - xy * ex) / det;
      dx += ux;
      dy += uy;
      if (ux * ux + uy * uy < 1e-4) break;
    }
    if (level > 0) {
      dx *= 2;
      dy *= 2;
    }
  }
  const out = { x: p.x + dx, y: p.y + dy };
  const inside = out.x >= 0 && out.y >= 0 && out.x < prev[0].width && out.y < prev[0].height;
  return inside ? out : null;
}
