import type { AirString } from '../engine/instrument';

export interface Song {
  id: string;
  name: string;
  /** [MIDI note, beats] */
  notes: [number, number][];
}

const seq = (text: string): [number, number][] => {
  const midi: Record<string, number> = { C: 60, D: 62, E: 64, F: 65, G: 67, A: 69 };
  return text.split(' ').map((n) => [midi[n[0]], Number(n.slice(1) || 1)]);
};

export const SONGS: Song[] = [
  { id: 'mary', name: 'Mary Had a Little Lamb', notes: seq('E D C D E E E2 D D D2 E G G2 E D C D E E E E D D E D C4') },
  { id: 'twinkle', name: 'Twinkle Twinkle Little Star', notes: seq('C C G G A A G2 F F E E D D C2') },
  { id: 'ode', name: 'Ode to Joy', notes: seq('E E F G G F E D C C D E E1.5 D0.5 D2 E E F G G F E D C C D E D1.5 C0.5 C2') },
];

export const COUNT_IN = 4;
const PERFECT = 110;
const GOOD = 230;
export const WINDOW = 380;

export type Grade = 'perfect' | 'good' | 'off' | 'missed';
export interface Target {
  midi: number;
  /** Milliseconds after the lesson starts. */
  due: number;
  grade?: Grade;
  error?: number;
}

/** Vertical harp strings, one per note, with physically correct relative lengths. */
export function lessonStrings(song: Song, aspect: number): AirString[] {
  const notes = [...new Set(song.notes.map(([m]) => m))].sort((a, b) => a - b);
  const width = Math.min(aspect * 0.7, 0.2 * (notes.length - 1));
  const left = (aspect - width) / 2;
  return notes.map((midi, i) => {
    const x = left + (width * i) / Math.max(1, notes.length - 1);
    const length = 0.62 / 2 ** ((midi - notes[0]) / 12);
    return { id: i + 1, midi, a: { x, y: 0.28 }, b: { x, y: 0.28 + length } };
  });
}

/** Grades each pluck by how close it was to its beat. */
export class LessonRun {
  readonly targets: Target[];
  readonly length: number;
  extra = 0;

  constructor(readonly song: Song, readonly bpm: number) {
    const beat = 60_000 / bpm;
    let at = COUNT_IN * beat;
    this.targets = song.notes.map(([midi, beats]) => {
      const due = at;
      at += beats * beat;
      return { midi, due };
    });
    this.length = at;
  }

  hit(midi: number, t: number): Grade | null {
    this.tick(t);
    const next = this.targets.find((n) => !n.grade && n.midi === midi && Math.abs(n.due - t) <= WINDOW);
    if (!next) {
      if (t > this.targets[0].due - WINDOW) this.extra++;
      return null;
    }
    next.error = t - next.due;
    const e = Math.abs(next.error);
    return (next.grade = e <= PERFECT ? 'perfect' : e <= GOOD ? 'good' : 'off');
  }

  tick(t: number) {
    for (const n of this.targets) if (!n.grade && t > n.due + WINDOW) n.grade = 'missed';
  }

  get done() {
    return this.targets.every((n) => n.grade);
  }

  result() {
    const count = (g: Grade) => this.targets.filter((n) => n.grade === g).length;
    const perfect = count('perfect');
    const good = count('good');
    const off = count('off');
    const errors = this.targets.flatMap((n) => (n.error === undefined ? [] : [n.error]));
    return {
      perfect, good, off, missed: count('missed'), extra: this.extra,
      score: Math.round((100 * (perfect + good * 0.7 + off * 0.3)) / this.targets.length),
      /** Positive means playing late on average. */
      averageError: errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : 0,
    };
  }
}
