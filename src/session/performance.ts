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

async function pump(data: Uint8Array<ArrayBuffer>, through: GenericTransformStream, limit: number) {
  const reader = new Blob([data]).stream().pipeThrough(through).getReader() as ReadableStreamDefaultReader<Uint8Array>;
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    // A tiny link could otherwise expand to fill memory.
    if (size > limit) {
      await reader.cancel();
      throw new Error('This performance is too large.');
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Packs a performance into text that fits in a link. */
export async function encode(p: Performance): Promise<string> {
  const bytes = await pump(new TextEncoder().encode(JSON.stringify(p)), new CompressionStream('deflate-raw'), MAX_JSON);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function decode(text: string): Promise<Performance> {
  const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  const json = await pump(bytes, new DecompressionStream('deflate-raw'), MAX_JSON);
  return validate(JSON.parse(new TextDecoder().decode(json)));
}

/** Links come from strangers, so everything is checked and rebuilt field by field. */
export function validate(input: unknown): Performance {
  const bad = () => new Error('This performance link is damaged.');
  const obj = (v: unknown): Record<string, unknown> => {
    if (typeof v !== 'object' || v === null) throw bad();
    return v as Record<string, unknown>;
  };
  const num = (v: unknown, lo: number, hi: number): number => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw bad();
    return v;
  };
  const list = (v: unknown, max: number): unknown[] => {
    if (!Array.isArray(v) || v.length > max) throw bad();
    return v;
  };
  const point = (v: unknown) => {
    const o = obj(v);
    return { x: num(o.x, -5, 10), y: num(o.y, -5, 10) };
  };
  const p = obj(input);
  const duration = num(p.duration, 0, MAX_MS + 1000);
  const events = list(p.events, MAX_EVENTS + 100).map((e): Event => {
    const o = obj(e);
    const t = num(o.t, 0, duration + 1000);
    if ('strings' in o) {
      return {
        t,
        strings: list(o.strings, MAX_STRINGS).map((v) => {
          const s = obj(v);
          return {
            id: num(s.id, 0, 1e6), a: point(s.a), b: point(s.b),
            ...(s.midi === undefined ? {} : { midi: num(s.midi, 0, 127) }),
          };
        }),
      };
    }
    if ('tuning' in o) {
      const u = obj(o.tuning);
      if (!Object.hasOwn(INSTRUMENTS, String(u.instrument)) || !Object.hasOwn(SCALES, String(u.scale))) throw bad();
      return {
        t,
        tuning: {
          instrument: u.instrument as InstrumentId, scale: u.scale as ScaleId, root: Math.round(num(u.root, 0, 11)),
        },
      };
    }
    const k = obj(o.pluck);
    return { t, pluck: { id: num(k.id, 0, 1e6), at: num(k.at, 0, 1), velocity: num(k.velocity, 0, 1) } };
  });
  return {
    name: String(p.name ?? 'Untitled').slice(0, 60),
    aspect: num(p.aspect, 0.3, 4),
    duration,
    events: events.sort((a, b) => a.t - b.t),
  };
}
