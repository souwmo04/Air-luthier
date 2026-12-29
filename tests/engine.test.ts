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
