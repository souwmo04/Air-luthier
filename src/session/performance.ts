import type { AirString, Pluck } from '../engine/instrument';
import { INSTRUMENTS, SCALES, type InstrumentId, type ScaleId, type Tuning } from '../engine/music';

export type Event =
  | { t: number; strings: AirString[] }
  | { t: number; tuning: Tuning }
  | { t: number; pluck: { id: number; at: number; velocity: number } };

export interface Performance {
  name: string;
  aspect: number;
  duration: number;
  events: Event[];
}

export const MAX_MS = 180_000;
const MAX_EVENTS = 5000;
const MAX_STRINGS = 60;
const MAX_JSON = 2_000_000;
const round = (n: number) => Math.round(n * 1000) / 1000;

const copy = (strings: AirString[]): AirString[] =>
  strings.map((s) => ({
    id: s.id,
    a: { x: round(s.a.x), y: round(s.a.y) },
    b: { x: round(s.b.x), y: round(s.b.y) },
    ...(s.midi === undefined ? {} : { midi: s.midi }),
  }));

/** Stores what was played, not video, so a performance is a few kilobytes. */
export class Recorder {
  private events: Event[] = [];
  constructor(private start: number, private aspect: number, strings: AirString[], tuning: Tuning) {
    this.events.push({ t: 0, tuning: { ...tuning } }, { t: 0, strings: copy(strings) });
  }
  private at(t: number) {
    return Math.max(0, Math.round(t - this.start));
  }
  strings(t: number, strings: AirString[]) {
    this.events.push({ t: this.at(t), strings: copy(strings) });
  }
  tuning(t: number, tuning: Tuning) {
    this.events.push({ t: this.at(t), tuning: { ...tuning } });
  }
  pluck(t: number, p: Pluck) {
    this.events.push({ t: this.at(t), pluck: { id: p.id, at: round(p.at), velocity: round(p.velocity) } });
  }
  full(t: number) {
    return t - this.start >= MAX_MS || this.events.length >= MAX_EVENTS;
  }
  finish(t: number, name: string): Performance {
    return { name, aspect: round(this.aspect), duration: this.at(t), events: this.events };
  }
}
