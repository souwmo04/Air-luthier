import { describe, expect, it } from 'vitest';
import { pluckedString } from '../src/audio/karplus';
import { Instrument, TRASH } from '../src/engine/instrument';
import { MAX_LENGTH, noteName, pitchOf, SCALES, snap } from '../src/engine/music';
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
