import { describe, expect, it } from 'vitest';
import { LessonRun, lessonStrings, SONGS } from '../src/session/lesson';
import { decode, encode, Recorder, validate } from '../src/session/performance';

const tuning = { instrument: 'harp', scale: 'major', root: 0 } as const;
const strings = [{ id: 1, a: { x: 0.1234, y: 0.5 }, b: { x: 1, y: 0.5 } }];

describe('performances', () => {
  const make = () => {
    const r = new Recorder(1000, 16 / 9, strings, tuning);
    r.pluck(1500, { id: 1, at: 0.51234, velocity: 0.8, point: { x: 0, y: 0 } });
    r.strings(1800, []);
    return r.finish(2000, 'Test');
  };
  it('survives a trip through a link', async () => {
    const p = make();
    const text = await encode(p);
    expect(text).toMatch(/^[\w-]+$/);
    expect(await decode(text)).toEqual(p);
    expect(p.events[2]).toEqual({ t: 500, pluck: { id: 1, at: 0.512, velocity: 0.8 } });
  });
  it('rejects damaged or hostile input', async () => {
    await expect(decode('not a performance')).rejects.toThrow();
    const p = make();
    expect(() => validate({ ...p, duration: 1e12 })).toThrow();
    expect(() => validate({ ...p, events: [{ t: 0, strings: [{ id: 1, a: { x: NaN, y: 0 }, b: { x: 0, y: 0 } }] }] })).toThrow();
    expect(() => validate({ ...p, events: [{ t: 0, tuning: { instrument: 'constructor', scale: 'major', root: 0 } }] })).toThrow();
    expect(() => validate(null)).toThrow();
  });
  it('refuses a link that expands to a huge size', async () => {
    const bomb = await encode({ ...make(), name: 'x'.repeat(1_900_000) });
    expect(bomb.length).toBeLessThan(10_000);
    const wide = { ...make(), name: 'x'.repeat(3_000_000) };
    const s = new Blob([JSON.stringify(wide)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const b = btoa(String.fromCharCode(...new Uint8Array(await new Response(s).arrayBuffer())));
    await expect(decode(b)).rejects.toThrow('too large');
  });
});
