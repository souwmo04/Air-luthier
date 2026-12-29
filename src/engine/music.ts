export const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

export const SCALES = {
  pentatonic: { name: 'Pentatonic', steps: [0, 2, 4, 7, 9] },
  major: { name: 'Major', steps: [0, 2, 4, 5, 7, 9, 11] },
  minor: { name: 'Minor', steps: [0, 2, 3, 5, 7, 8, 10] },
  chromatic: { name: 'Every note', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
} as const;
export type ScaleId = keyof typeof SCALES;

/** `base` is the MIDI note of the longest string. */
export const INSTRUMENTS = {
  guitar: { name: 'Guitar', base: 45 },
  harp: { name: 'Harp', base: 50 },
  bass: { name: 'Bass', base: 28 },
  bells: { name: 'Bells', base: 60 },
  drums: { name: 'Drums', base: 36 },
} as const;
export type InstrumentId = keyof typeof INSTRUMENTS;

export interface Tuning {
  instrument: InstrumentId;
  scale: ScaleId;
  /** 0 = C ... 11 = B */
  root: number;
}

/** Length, in stage heights, of a string that sounds the instrument's base note. */
export const MAX_LENGTH = 1.4;
export const MIN_LENGTH = 0.12;

export const noteName = (midi: number) => NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
export const frequency = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** Moves a pitch to the nearest note of the scale. Ties go down. */
export function snap(pitch: number, scale: ScaleId, root: number): number {
  const steps: readonly number[] = SCALES[scale].steps;
  let best = Math.round(pitch);
  let gap = Infinity;
  for (let m = Math.floor(pitch) - 6; m <= Math.ceil(pitch) + 6; m++) {
    if (!steps.includes((((m - root) % 12) + 12) % 12)) continue;
    const d = Math.abs(m - pitch);
    if (d < gap - 1e-9) {
      gap = d;
      best = m;
    }
  }
  return best;
}

/** A real string's frequency is inversely proportional to its length. */
export function pitchOf(length: number, t: Tuning): number {
  const l = Math.min(Math.max(length, MIN_LENGTH), MAX_LENGTH);
  return snap(INSTRUMENTS[t.instrument].base + 12 * Math.log2(MAX_LENGTH / l), t.scale, t.root);
}

/** The string length that sounds a given note; the inverse of `pitchOf`. */
export const lengthFor = (midi: number, instrument: InstrumentId) =>
  MAX_LENGTH / 2 ** ((midi - INSTRUMENTS[instrument].base) / 12);

export type Drum = 'kick' | 'snare' | 'hat';
export const drumOf = (length: number): Drum => (length > 0.6 ? 'kick' : length > 0.3 ? 'snare' : 'hat');
