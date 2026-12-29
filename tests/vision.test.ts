import { describe, expect, it } from 'vitest';
import { GESTURES, GestureNet, handFeatures, leaveOnePersonOut, rng, type Sample } from '../src/vision/classifier';
import { HandTracks, pinchRatio } from '../src/vision/hands';
import { OneEuroPoint } from '../src/vision/oneEuro';
import { pyramid, trackPoint, type Gray } from '../src/vision/opticalFlow';
import type { Point, RawHand } from '../src/vision/types';

function hand(x: number, y: number, gap: number, label: 'Left' | 'Right' = 'Right'): RawHand {
  const lm: Point[] = Array.from({ length: 21 }, (_, i) => ({ x: x + (i % 5) * 0.01, y: y - 0.02 * Math.ceil(i / 4) }));
  lm[0] = { x, y };
  lm[5] = { x: x - 0.03, y: y - 0.1 };
  lm[9] = { x, y: y - 0.1 };
  lm[17] = { x: x + 0.04, y: y - 0.09 };
  lm[8] = { x, y: y - 0.18 };
  lm[4] = { x: x + gap, y: y - 0.18 };
  return { landmarks: lm, label };
}
const opt = { allFingers: false, lookaheadMs: 0 };

describe('One Euro filter', () => {
  it('reduces jitter on a still point', () => {
    const f = new OneEuroPoint();
    const r = rng(1);
    let raw = 0;
    let smooth = 0;
    for (let i = 0; i < 300; i++) {
      const n = (r() - 0.5) * 0.01;
      const p = f.filter({ x: 0.5 + n, y: 0.5 }, i * 33);
      if (i > 30) {
        raw += n * n;
        smooth += (p.x - 0.5) ** 2;
      }
    }
    expect(smooth).toBeLessThan(raw * 0.5);
  });
  it('keeps up with fast movement', () => {
    const f = new OneEuroPoint();
    let p = { x: 0, y: 0 };
    for (let i = 0; i <= 20; i++) p = f.filter({ x: i * 0.066, y: 0 }, i * 33);
    expect(20 * 0.066 - p.x).toBeLessThan(0.066); // under one frame behind
  });
});
