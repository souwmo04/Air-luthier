/**
 * A vibrating string: the one-dimensional wave equation with fixed ends. A
 * pluck sends two pulses outwards, which reflect at the ends and fade away.
 */
export class Wave {
  static readonly N = 56;
  readonly y = new Float32Array(Wave.N);
  private v = new Float32Array(Wave.N);
  private spare = 0;
  energy = 0;

  /** @param at position 0..1  @param amount sideways displacement */
  pluck(at: number, amount: number) {
    const centre = Math.min(0.94, Math.max(0.06, at)) * (Wave.N - 1);
    const width = 3.2;
    for (let i = 1; i < Wave.N - 1; i++) this.y[i] += amount * Math.exp(-(((i - centre) / width) ** 2));
    this.energy = 1;
  }

  step(dt: number) {
    if (this.energy === 0) return;
    const { y, v } = this;
    const n = Wave.N;
    // Fixed small steps keep the simulation stable at any frame rate.
    const h = 1 / 480;
    this.spare = Math.min(this.spare + dt, 0.05);
    while (this.spare >= h) {
      this.spare -= h;
      const k = 26_000;
      for (let i = 1; i < n - 1; i++) {
        const bend = y[i - 1] - 2 * y[i] + y[i + 1];
        const drag = v[i - 1] - 2 * v[i] + v[i + 1];
        v[i] += h * (k * bend + 18 * drag - 2.4 * v[i]);
      }
      for (let i = 1; i < n - 1; i++) y[i] += h * v[i];
    }
    let peak = 0;
    for (let i = 1; i < n - 1; i++) peak = Math.max(peak, Math.abs(y[i]));
    this.energy = peak;
    if (peak < 0.0004) {
      y.fill(0);
      v.fill(0);
      this.energy = 0;
    }
  }
}
