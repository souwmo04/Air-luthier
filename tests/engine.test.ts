import { describe, expect, it } from 'vitest';
import { pluckedString } from '../src/audio/karplus';
import { Instrument, TRASH } from '../src/engine/instrument';
import { MAX_LENGTH, noteName, pitchOf, SCALES, snap } from '../src/engine/music';
import { Wave } from '../src/render/wave';
import type { HandInput } from '../src/vision/hands';

const pinch = (id: number, x: number, y: number, pinching = true): HandInput => ({ id, pinching, pinch: { x, y }, tips: [] });
const point = (x: number, y: number, id = 1): HandInput => ({
  id, pinching: false, pinch: { x, y }, tips: [{ finger: 8, p: { x, y } }],
});

describe('music', () => {
  it('raises pitch an octave when length halves', () => {
    const t = { instrument: 'guitar', scale: 'chromatic', root: 0 } as const;
    expect(pitchOf(MAX_LENGTH, t)).toBe(45);
    expect(pitchOf(MAX_LENGTH / 2, t)).toBe(57);
  });
  it('always lands on the scale', () => {
    for (let p = 40; p < 80; p += 0.37) {
      const m = snap(p, 'pentatonic', 2);
      expect(SCALES.pentatonic.steps as readonly number[]).toContain((m - 2 + 120) % 12);
      expect(Math.abs(m - p)).toBeLessThanOrEqual(1.5);
    }
  });
  it('names notes', () => expect(noteName(60)).toBe('C4'));
});

describe('building', () => {
  it('makes a string between two pinches', () => {
    const i = new Instrument();
    i.update([pinch(1, 0.5, 0.5), pinch(2, 0.6, 0.5)], 0);
    i.update([pinch(1, 0.3, 0.5), pinch(2, 1.1, 0.5)], 33);
    expect(i.draft).not.toBeNull();
    const u = i.update([pinch(1, 0.3, 0.5, false), pinch(2, 1.1, 0.5)], 66);
    expect(u.changed).toBe(true);
    expect(i.strings).toHaveLength(1);
    expect(i.strings[0].b.x).toBeCloseTo(1.1);
    i.update([pinch(1, 0.3, 0.5, false), pinch(2, 1.1, 0.5)], 99);
    expect(i.draft).toBeNull();
  });
  it('makes one string when one hand flickers and the other stays pinched', () => {
    const i = new Instrument();
    for (let f = 0; f < 20; f++) i.update([pinch(1, 0.3, 0.5, f % 4 < 2), pinch(2, 1.1, 0.5)], f * 33);
    expect(i.strings).toHaveLength(1);
    i.update([pinch(1, 0.3, 0.8, false), pinch(2, 1.1, 0.8, false)], 700);
    i.update([pinch(1, 0.3, 0.8), pinch(2, 1.1, 0.8)], 733);
    i.update([pinch(1, 0.3, 0.8, false), pinch(2, 1.1, 0.8, false)], 766);
    expect(i.strings).toHaveLength(2);
  });
  it('draws a string with one hand', () => {
    const i = new Instrument();
    i.update([pinch(1, 0.4, 0.5)], 0);
    i.update([pinch(1, 0.9, 0.6)], 33);
    expect(i.update([pinch(1, 0.9, 0.6, false)], 66).changed).toBe(true);
    expect(i.strings).toHaveLength(1);
    expect(i.strings[0]).toMatchObject({ a: { x: 0.4, y: 0.5 }, b: { x: 0.9, y: 0.6 } });
    i.update([pinch(1, 0.2, 0.2)], 99);
    i.update([pinch(1, 0.3, 0.2, false)], 132);
    expect(i.strings).toHaveLength(1); // a stray pinch leaves nothing
  });
  it('switches to two hands when the second pinches early, and ignores it late', () => {
    const i = new Instrument();
    i.update([pinch(1, 0.5, 0.5), pinch(2, 0.6, 0.5, false)], 0);
    i.update([pinch(1, 0.5, 0.5), pinch(2, 0.6, 0.5)], 66);
    i.update([pinch(1, 0.3, 0.5), pinch(2, 1.1, 0.5)], 99);
    i.update([pinch(1, 0.3, 0.5, false), pinch(2, 1.1, 0.5, false)], 132);
    expect(i.strings[0]).toMatchObject({ a: { x: 0.3 }, b: { x: 1.1 } });
    i.update([pinch(1, 0.4, 0.8)], 165);
    i.update([pinch(1, 0.9, 0.8)], 198);
    i.update([pinch(1, 0.9, 0.8), pinch(2, 1.5, 0.2)], 231);
    i.update([pinch(1, 0.9, 0.8, false), pinch(2, 1.5, 0.2)], 264);
    expect(i.strings).toHaveLength(2);
    expect(i.strings[1]).toMatchObject({ a: { x: 0.4 }, b: { x: 0.9 } });
  });
  it('needs both hands when one-hand drawing is off', () => {
    const i = new Instrument();
    i.oneHand = false;
    i.update([pinch(1, 0.4, 0.5)], 0);
    i.update([pinch(1, 0.9, 0.6)], 33);
    i.update([pinch(1, 0.9, 0.6, false)], 66);
    expect(i.strings).toHaveLength(0);
  });
  it('drops strings that are too short', () => {
    const i = new Instrument();
    i.update([pinch(1, 0.5, 0.5), pinch(2, 0.55, 0.5)], 0);
    i.update([pinch(1, 0.5, 0.5, false), pinch(2, 0.55, 0.5)], 33);
    expect(i.strings).toHaveLength(0);
  });
  it('survives a hand vanishing briefly', () => {
    const i = new Instrument();
    i.update([pinch(1, 0.3, 0.5), pinch(2, 1, 0.5)], 0);
    i.update([pinch(1, 0.3, 0.5)], 100);
    expect(i.strings).toHaveLength(0);
    expect(i.draft).not.toBeNull();
    i.update([pinch(1, 0.3, 0.5)], 400);
    expect(i.strings).toHaveLength(0); // still waiting for the lost hand
    i.update([pinch(1, 0.3, 0.5)], 500);
    expect(i.strings).toHaveLength(1);
  });
  it('moves one end, moves the whole string, and bins it', () => {
    const i = new Instrument();
    i.add({ x: 0.4, y: 0.6 }, { x: 1.2, y: 0.6 });
    i.update([pinch(1, 1.21, 0.6)], 0);
    i.update([pinch(1, 1.31, 0.7)], 33);
    i.update([pinch(1, 1.31, 0.7, false)], 66);
    expect(i.strings[0].b).toEqual({ x: expect.closeTo(1.3), y: expect.closeTo(0.7) });
    expect(i.strings[0].a).toEqual({ x: 0.4, y: 0.6 });
    i.update([pinch(1, 0.85, 0.65)], 99);
    expect(i.dragging).toBe(true);
    i.update([pinch(1, TRASH.x, TRASH.y)], 132);
    i.update([pinch(1, TRASH.x, TRASH.y, false)], 165);
    expect(i.strings).toHaveLength(0);
  });
  it('cannot be edited while locked', () => {
    const i = new Instrument();
    i.locked = true;
    i.update([pinch(1, 0.3, 0.5), pinch(2, 1, 0.5)], 0);
    i.update([pinch(1, 0.3, 0.5, false), pinch(2, 1, 0.5, false)], 33);
    expect(i.strings).toHaveLength(0);
  });
});

describe('plucking', () => {
  const ready = () => {
    const i = new Instrument();
    i.add({ x: 0.2, y: 0.5 }, { x: 1.2, y: 0.5 });
    return i;
  };
  it('fires once per crossing, louder when faster', () => {
    const i = ready();
    i.update([point(0.7, 0.48)], 0);
    const soft = i.update([point(0.7, 0.51)], 33).plucks;
    expect(soft).toHaveLength(1);
    expect(soft[0].at).toBeCloseTo(0.5);
    expect(i.update([point(0.7, 0.55)], 66).plucks).toHaveLength(0);
    const loud = i.update([point(0.7, 0.4)], 199).plucks;
    expect(loud[0].velocity).toBeGreaterThan(soft[0].velocity);
  });
  it('hears fingers that cross together as one strum', () => {
    const i = ready();
    const fingers = (y: number): HandInput => ({
      ...point(0.7, y), tips: [8, 12, 16].map((finger, k) => ({ finger, p: { x: 0.6 + k * 0.05, y } })),
    });
    i.update([fingers(0.4)], 0);
    expect(i.update([fingers(0.6)], 33).plucks).toHaveLength(1);
  });
  it('catches a finger that jumps right over the string between frames', () => {
    const i = ready();
    i.update([point(0.7, 0.2)], 0);
    expect(i.update([point(0.7, 0.8)], 33).plucks).toHaveLength(1);
  });
  it('stays silent for slow drift, a miss, a pinch and reappearing hands', () => {
    const i = ready();
    i.update([point(0.7, 0.499)], 0);
    expect(i.update([point(0.7, 0.505)], 33).plucks).toHaveLength(0);
    i.update([point(1.4, 0.4, 2)], 66);
    expect(i.update([point(1.4, 0.6, 2)], 99).plucks).toHaveLength(0);
    i.update([pinch(3, 0.7, 0.2)], 132);
    expect(i.update([pinch(3, 0.7, 0.8)], 165).plucks).toHaveLength(0);
    i.update([point(0.7, 0.2, 4)], 200);
    expect(i.update([point(0.7, 0.8, 4)], 600).plucks).toHaveLength(0);
  });
});

describe('string motion', () => {
  it.each([1 / 144, 1 / 60, 1 / 20])('stays bounded, keeps its ends still and settles at a %f s step', (dt) => {
    const w = new Wave();
    for (let k = 0; k < 5; k++) w.pluck(0.3, 0.03);
    let peak = 0;
    for (let t = 0; t < 8; t += dt) {
      w.step(dt);
      peak = Math.max(peak, ...w.y.map(Math.abs));
      expect(w.y[0]).toBe(0);
      expect(w.y[Wave.N - 1]).toBe(0);
    }
    expect(peak).toBeLessThan(0.3);
    expect(w.energy).toBe(0);
  });
});

describe('string synthesis', () => {
  // Finds the period by autocorrelation with sub-sample interpolation.
  const measure = (x: Float32Array, rate: number, near: number) => {
    const from = Math.floor(rate * 0.1);
    const corr = (lag: number) => {
      let s = 0;
      for (let i = 0; i < 6000; i++) s += x[from + i] * x[from + i + lag];
      return s;
    };
    const guess = rate / near;
    let best = Math.floor(guess * 0.9);
    for (let l = best; l <= guess * 1.1; l++) if (corr(l) > corr(best)) best = l;
    const [a, b, c] = [corr(best - 1), corr(best), corr(best + 1)];
    return rate / (best + (a - c) / (2 * (a - 2 * b + c)));
  };
  it.each([82.4, 220, 440, 880])('is in tune at %f Hz', (f) => {
    const x = pluckedString(f, 44100, 1, { decay: 3, brightness: 0.7, pick: 0.2 });
    const cents = 1200 * Math.log2(measure(x, 44100, f) / f);
    expect(Math.abs(cents)).toBeLessThan(8);
  });
  it('fades out and never clips', () => {
    const x = pluckedString(220, 44100, 2, { decay: 2, brightness: 0.7, pick: 0.2 });
    const rms = (a: number) => Math.sqrt(x.slice(a, a + 4000).reduce((s, v) => s + v * v, 0) / 4000);
    expect(rms(60000)).toBeLessThan(rms(1000) * 0.5);
    expect(Math.max(...x.slice(0, 20000).map(Math.abs))).toBeLessThanOrEqual(1);
  });
});
