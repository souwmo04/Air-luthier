import { MIDDLE_MCP, palmSize, WRIST, type Point } from './types';

export const GESTURES = ['open', 'pinch', 'point', 'fist'] as const;
export type Gesture = (typeof GESTURES)[number];

export interface Sample {
  person: string;
  gesture: Gesture;
  features: number[];
}

const INPUTS = 42;
const HIDDEN = 24;
const OUT = GESTURES.length;

/**
 * Removes position, size, rotation and left/right from a hand, so the model
 * only sees its shape.
 */
export function handFeatures(lm: Point[], label: 'Left' | 'Right'): number[] {
  const w = lm[WRIST];
  const s = palmSize(lm);
  const angle = Math.atan2(lm[MIDDLE_MCP].y - w.y, lm[MIDDLE_MCP].x - w.x);
  const c = Math.cos(-angle);
  const n = Math.sin(-angle);
  const flip = label === 'Left' ? -1 : 1;
  return lm.flatMap((p) => {
    const x = (p.x - w.x) / s;
    const y = (p.y - w.y) / s;
    return [x * c - y * n, (x * n + y * c) * flip];
  });
}

/** Small seeded generator, so training gives the same result every time. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One-hidden-layer neural network trained with Adam, written from scratch. */
export class GestureNet {
  // Layout: hidden weights, hidden bias, output weights, output bias.
  constructor(public w: Float64Array = new Float64Array(GestureNet.size)) {}

  static readonly size = INPUTS * HIDDEN + HIDDEN + HIDDEN * OUT + OUT;
  private static readonly B1 = INPUTS * HIDDEN;
  private static readonly W2 = GestureNet.B1 + HIDDEN;
  private static readonly B2 = GestureNet.W2 + HIDDEN * OUT;

  private forward(x: number[]) {
    const { w } = this;
    const h = new Float64Array(HIDDEN);
    for (let j = 0; j < HIDDEN; j++) {
      let z = w[GestureNet.B1 + j];
      for (let i = 0; i < INPUTS; i++) z += w[j * INPUTS + i] * x[i];
      h[j] = Math.tanh(z);
    }
    const p = new Float64Array(OUT);
    let max = -Infinity;
    for (let k = 0; k < OUT; k++) {
      let z = w[GestureNet.B2 + k];
      for (let j = 0; j < HIDDEN; j++) z += w[GestureNet.W2 + k * HIDDEN + j] * h[j];
      p[k] = z;
      max = Math.max(max, z);
    }
    let sum = 0;
    for (let k = 0; k < OUT; k++) sum += p[k] = Math.exp(p[k] - max);
    for (let k = 0; k < OUT; k++) p[k] /= sum;
    return { h, p };
  }

  predict(x: number[]): { gesture: Gesture; confidence: number } {
    const { p } = this.forward(x);
    let best = 0;
    for (let k = 1; k < OUT; k++) if (p[k] > p[best]) best = k;
    return { gesture: GESTURES[best], confidence: p[best] };
  }

  static train(samples: Sample[], epochs = 60, seed = 7): GestureNet {
    const rand = rng(seed);
    const net = new GestureNet();
    const w = net.w;
    for (let i = 0; i < w.length; i++) w[i] = (rand() - 0.5) * 0.4;
    const m = new Float64Array(w.length);
    const v = new Float64Array(w.length);
    const g = new Float64Array(w.length);
    const order = samples.map((_, i) => i);
    const batch = 16;
    let step = 0;
    for (let e = 0; e < epochs; e++) {
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      for (let b = 0; b < order.length; b += batch) {
        const ids = order.slice(b, b + batch);
        g.fill(0);
        for (const id of ids) net.backward(samples[id], g, 1 / ids.length);
        step++;
        const c1 = 1 - 0.9 ** step;
        const c2 = 1 - 0.999 ** step;
        for (let i = 0; i < w.length; i++) {
          const gi = g[i] + 1e-4 * w[i];
          m[i] = 0.9 * m[i] + 0.1 * gi;
          v[i] = 0.999 * v[i] + 0.001 * gi * gi;
          w[i] -= (0.01 * m[i]) / c1 / (Math.sqrt(v[i] / c2) + 1e-8);
        }
      }
    }
    return net;
  }

  private backward(s: Sample, g: Float64Array, scale: number) {
    const { h, p } = this.forward(s.features);
    const target = GESTURES.indexOf(s.gesture);
    const dh = new Float64Array(HIDDEN);
    for (let k = 0; k < OUT; k++) {
      const d = (p[k] - (k === target ? 1 : 0)) * scale;
      g[GestureNet.B2 + k] += d;
      for (let j = 0; j < HIDDEN; j++) {
        const at = GestureNet.W2 + k * HIDDEN + j;
        g[at] += d * h[j];
        dh[j] += d * this.w[at];
      }
    }
    for (let j = 0; j < HIDDEN; j++) {
      const d = dh[j] * (1 - h[j] * h[j]);
      g[GestureNet.B1 + j] += d;
      for (let i = 0; i < INPUTS; i++) g[j * INPUTS + i] += d * s.features[i];
    }
  }
}

export interface Evaluation {
  /** confusion[actual][predicted] */
  confusion: number[][];
  accuracy: number;
  perPerson: { person: string; accuracy: number; samples: number }[];
}

/**
 * Leave-one-person-out: train on everyone else, test on the person left out.
 * Returns null with fewer than two people, because a random split of one
 * person's near-identical frames would report misleadingly high accuracy.
 */
export function leaveOnePersonOut(samples: Sample[]): Evaluation | null {
  const people = [...new Set(samples.map((s) => s.person))];
  if (people.length < 2) return null;
  const confusion = GESTURES.map(() => GESTURES.map(() => 0));
  const perPerson = people.map((person) => {
    const net = GestureNet.train(samples.filter((s) => s.person !== person));
    const test = samples.filter((s) => s.person === person);
    let right = 0;
    for (const s of test) {
      const { gesture } = net.predict(s.features);
      confusion[GESTURES.indexOf(s.gesture)][GESTURES.indexOf(gesture)]++;
      if (gesture === s.gesture) right++;
    }
    return { person, accuracy: right / test.length, samples: test.length };
  });
  const correct = confusion.reduce((a, row, i) => a + row[i], 0);
  return { confusion, accuracy: correct / samples.length, perPerson };
}
