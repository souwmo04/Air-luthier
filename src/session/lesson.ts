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
