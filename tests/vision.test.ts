import { describe, expect, it } from 'vitest';
import { calibrate } from '../src/vision/calibration';
import { GESTURES, GestureNet, handFeatures, leaveOnePersonOut, rng, type Sample } from '../src/vision/classifier';
import { bestPinch, HandTracks, pinchRatio, pinchScore, realHands } from '../src/vision/hands';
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

describe('hand tracks', () => {
  it('keeps identity when labels flip', () => {
    const h = new HandTracks();
    const a = h.update([hand(0.3, 0.6, 0.1, 'Left'), hand(1.2, 0.6, 0.1, 'Right')], 0, opt);
    const b = h.update([hand(1.21, 0.6, 0.1, 'Left'), hand(0.31, 0.6, 0.1, 'Right')], 33, opt);
    expect(b[0].id).toBe(a[1].id);
    expect(b[1].id).toBe(a[0].id);
  });
  it('gives a new identity after a long absence', () => {
    const h = new HandTracks();
    const [a] = h.update([hand(0.3, 0.6, 0.1)], 0, opt);
    const [b] = h.update([hand(0.3, 0.6, 0.1)], 1000, opt);
    expect(b.id).not.toBe(a.id);
  });
  it('uses two thresholds for pinching', () => {
    const h = new HandTracks();
    const at = (gap: number, t: number) => h.update([hand(0.5, 0.6, gap)], t, opt)[0].pinching;
    expect(pinchRatio(hand(0.5, 0.6, 0.033))).toBeCloseTo(0.33, 1);
    expect(at(0.04, 0)).toBe(false);
    at(0.01, 33);
    expect(at(0.01, 66)).toBe(true);
    expect(at(0.04, 99)).toBe(true);
    at(0.08, 132);
    at(0.08, 165);
    expect(at(0.08, 198)).toBe(false);
  });
  it('accepts a loose pinch when the middle finger is far away, but not when it is near', () => {
    const loose = hand(0.5, 0.6, 0.045);
    loose.landmarks[12] = { x: 0.4, y: 0.4 };
    expect(pinchRatio(loose)).toBeGreaterThan(0.32);
    expect(pinchScore(loose)).toBeLessThan(1);
    loose.landmarks[12] = { x: 0.5, y: 0.41 };
    expect(pinchScore(loose)).toBeGreaterThan(1);
  });
  it('accepts the thumb against any outstretched finger, but not a curled one', () => {
    for (const finger of [12, 16, 20]) {
      const h = hand(0.5, 0.6, 0.12);
      const out = { x: 0.62 + finger * 0.002, y: 0.38 };
      h.landmarks[finger] = out;
      h.landmarks[4] = { x: out.x + 0.005, y: out.y };
      expect(bestPinch(h).finger).toBe(finger);
      const tracks = new HandTracks();
      tracks.update([h], 0, opt);
      const [t] = tracks.update([h], 33, opt);
      expect(t.pinching).toBe(true);
      expect(t.pinch.x).toBeCloseTo(out.x + 0.0025, 2);
      // Same touch, but the finger is folded towards the palm.
      h.landmarks[finger] = { x: 0.52, y: 0.57 };
      h.landmarks[4] = { x: 0.525, y: 0.57 };
      expect(bestPinch(h).finger).toBe(8);
      expect(bestPinch(h).score).toBeGreaterThan(1);
    }
  });
  it('lets the thumb and all fingers play when asked', () => {
    const h = hand(0.5, 0.6, 0.12);
    for (const f of [12, 16, 20]) h.landmarks[f] = { x: 0.5 + f * 0.002, y: 0.4 };
    const all = new HandTracks().update([h], 0, { ...opt, allFingers: true })[0];
    expect(all.tips.map((x) => x.finger)).toEqual([4, 8, 12, 16, 20]);
    expect(new HandTracks().update([h], 0, opt)[0].tips.map((x) => x.finger)).toEqual([8]);
  });
  it('keeps up with a moving hand, and adds nothing to a still one', () => {
    const lead = { ...opt, leadMs: 60 };
    const moving = new HandTracks();
    let out = moving.update([hand(0.2, 0.6, 0.1)], 0, lead)[0];
    for (let i = 1; i <= 15; i++) out = moving.update([hand(0.2 + i * 0.03, 0.6, 0.1)], i * 50, lead)[0];
    // 0.03 per 50 ms, so 60 ms ahead is 0.036 further.
    expect(out.landmarks[0].x).toBeGreaterThan(0.65 + 0.02);
    expect(out.landmarks[0].x).toBeLessThan(0.65 + 0.045);
    for (let i = 16; i < 40; i++) out = moving.update([hand(0.65, 0.6, 0.1)], i * 50, lead)[0];
    expect(out.landmarks[0].x).toBeCloseTo(0.65, 3);
  });
  it('ignores a single noisy frame, both ways', () => {
    const h = new HandTracks();
    const at = (gap: number, t: number) => h.update([hand(0.5, 0.6, gap)], t, opt)[0].pinching;
    expect([0.1, 0.01, 0.1, 0.1].map((g, i) => at(g, i * 33))).toEqual([false, false, false, false]);
    at(0.01, 132);
    expect([0.01, 0.1, 0.01, 0.01].map((g, i) => at(g, 165 + i * 33))).toEqual([true, true, true, true]);
  });
  it('holds the pinch point still while the fingers open', () => {
    const h = new HandTracks();
    for (let i = 0; i < 5; i++) h.update([hand(0.5, 0.6, 0.01)], i * 33, opt);
    const [before] = h.update([hand(0.5, 0.6, 0.01)], 165, opt);
    const [opening] = h.update([hand(0.5, 0.6, 0.12)], 198, opt);
    expect(opening.pinching).toBe(true);
    expect(opening.pinch).toEqual(before.pinch);
  });
  it('does not mistake a fist for a pinch, or pluck with a curled finger', () => {
    const fist = hand(0.5, 0.6, 0.01);
    fist.landmarks[6] = { x: 0.5, y: 0.44 };
    fist.landmarks[8] = { x: 0.5, y: 0.51 };
    fist.landmarks[4] = { x: 0.51, y: 0.52 };
    const h = new HandTracks();
    h.update([fist], 0, opt);
    h.update([fist], 33, opt);
    const [r] = h.update([fist], 66, opt);
    expect(r.pinching).toBe(false);
    expect(r.tips).toHaveLength(0);
  });
  it('drops duplicate and tiny false hands but keeps two real ones', () => {
    const real = hand(0.5, 0.6, 0.1);
    const tiny = { ...real, landmarks: hand(1.2, 0.9, 0.1).landmarks.map((p) => ({ x: 1 + p.x * 0.3, y: 0.6 + p.y * 0.3 })) };
    expect(realHands([real, hand(0.51, 0.6, 0.1)])).toHaveLength(1);
    expect(realHands([real, hand(0.8, 0.6, 0.1)])).toHaveLength(2);
    expect(realHands([tiny, real])).toEqual([real]);
    expect(realHands([])).toEqual([]);
  });
});

describe('calibration', () => {
  const r = rng(5);
  const around = (mean: number, spread: number, n = 80) => Array.from({ length: n }, () => mean + (r() - 0.5) * spread);
  it('fits a player whose pinches the standard limits miss', () => {
    const c = calibrate(around(1.3, 0.3), around(2.4, 0.6))!;
    expect(c.limits.start).toBeGreaterThan(1.45);
    expect(c.limits.start).toBeLessThan(2.1);
    expect(c.limits.hold).toBeGreaterThan(c.limits.start);
    expect(c).toMatchObject({ found: 1, mistaken: 0 });
  });
  it('becomes stricter for a player whose open hand looks pinched', () => {
    expect(calibrate(around(0.4, 0.2), around(0.95, 0.2))!.limits.start).toBeLessThan(0.86);
  });
  it('changes nothing when the poses look alike or the hand was not seen', () => {
    expect(calibrate(around(1, 0.8), around(1.05, 0.8))).toBeNull();
    expect(calibrate(around(0.4, 0.1, 5), around(2, 0.1))).toBeNull();
    expect(calibrate([], [])).toBeNull();
  });
});

describe('gesture classifier', () => {
  it('ignores position, size, rotation and handedness', () => {
    const base = hand(0.5, 0.6, 0.05).landmarks;
    const turned = base.map((p) => {
      const x = p.x * 1.7;
      const y = p.y * 1.7;
      return { x: x * Math.cos(0.6) - y * Math.sin(0.6) + 0.3, y: x * Math.sin(0.6) + y * Math.cos(0.6) };
    });
    const mirrored = base.map((p) => ({ x: 1 - p.x, y: p.y }));
    const f = handFeatures(base, 'Right');
    handFeatures(turned, 'Right').forEach((v, i) => expect(v).toBeCloseTo(f[i], 5));
    handFeatures(mirrored, 'Left').forEach((v, i) => expect(v).toBeCloseTo(f[i], 5));
  });

  const r = rng(3);
  const samples: Sample[] = ['p1', 'p2', 'p3'].flatMap((person) =>
    GESTURES.flatMap((gesture, g) =>
      Array.from({ length: 30 }, () => ({
        person, gesture, features: Array.from({ length: 42 }, (_, i) => (i % 4 === g ? 1 : 0) + (r() - 0.5)),
      })),
    ),
  );
  it('learns separable classes and tests on unseen people', () => {
    const e = leaveOnePersonOut(samples)!;
    expect(e.accuracy).toBeGreaterThan(0.95);
    expect(e.perPerson).toHaveLength(3);
    expect(e.confusion.flat().reduce((a, b) => a + b)).toBe(360);
  });
  it('refuses to evaluate on one person', () => {
    expect(leaveOnePersonOut(samples.filter((s) => s.person === 'p1'))).toBeNull();
  });
  it('trains the same way every time', () => {
    expect(GestureNet.train(samples, 2).w).toEqual(GestureNet.train(samples, 2).w);
  });
});

describe('optical flow', () => {
  const image = (dx: number, dy: number): Gray => {
    const data = new Float32Array(160 * 120);
    for (let y = 0; y < 120; y++)
      for (let x = 0; x < 160; x++) {
        const u = x - dx;
        const v = y - dy;
        data[y * 160 + x] =
          128 + 40 * Math.sin(u / 6) * Math.cos(v / 7) + 30 * Math.sin((u + v) / 15) + 25 * Math.cos(u / 21 - v / 17);
      }
    return { width: 160, height: 120, data };
  };
  it.each([[0.4, -0.3], [3, 2], [9, -7]])('recovers a shift of (%f, %f) pixels', (dx, dy) => {
    const p = trackPoint(pyramid(image(0, 0)), pyramid(image(dx, dy)), { x: 80, y: 60 })!;
    expect(p.x).toBeCloseTo(80 + dx, 0);
    expect(p.y).toBeCloseTo(60 + dy, 0);
    expect(Math.hypot(p.x - 80 - dx, p.y - 60 - dy)).toBeLessThan(0.3);
  });
  it('gives up on a blank wall', () => {
    const flat: Gray = { width: 160, height: 120, data: new Float32Array(160 * 120).fill(90) };
    expect(trackPoint(pyramid(flat), pyramid(flat), { x: 80, y: 60 })).toBeNull();
  });
});
