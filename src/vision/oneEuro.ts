import type { Point } from './types';

const alpha = (cutoff: number, dt: number) => {
  const r = 2 * Math.PI * cutoff * dt;
  return r / (r + 1);
};

/**
 * One Euro filter (Casiez et al., 2012): smooths hard when the hand is still,
 * which removes jitter, and lightly when it moves fast, which avoids lag.
 */
export class OneEuroPoint {
  private p: Point | null = null;
  private v: Point = { x: 0, y: 0 };
  private t = 0;

  constructor(private minCutoff = 1.8, private beta = 6, private dCutoff = 1.2) {}

  /** @param t time in milliseconds */
  filter(raw: Point, t: number): Point {
    if (!this.p) {
      this.p = { ...raw };
      this.t = t;
      return { ...raw };
    }
    const dt = (t - this.t) / 1000;
    if (dt <= 0) return { ...this.p };
    this.t = t;
    const aD = alpha(this.dCutoff, dt);
    this.v = {
      x: this.v.x + aD * ((raw.x - this.p.x) / dt - this.v.x),
      y: this.v.y + aD * ((raw.y - this.p.y) / dt - this.v.y),
    };
    // One cutoff for both axes keeps the path straight.
    const a = alpha(this.minCutoff + this.beta * Math.hypot(this.v.x, this.v.y), dt);
    this.p = { x: this.p.x + a * (raw.x - this.p.x), y: this.p.y + a * (raw.y - this.p.y) };
    return { ...this.p };
  }

  velocity(): Point {
    return { ...this.v };
  }
}
