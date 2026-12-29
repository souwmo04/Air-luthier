import type { HandInput } from '../vision/hands';
import { dist, type Point } from '../vision/types';
import { MIN_LENGTH } from './music';

export interface AirString {
  id: number;
  a: Point;
  b: Point;
  /** Fixed pitch, used by lessons. Otherwise length decides. */
  midi?: number;
}

export interface Pluck {
  id: number;
  /** Position along the string, 0..1 */
  at: number;
  /** Loudness, 0..1 */
  velocity: number;
  point: Point;
}

export interface Update {
  plucks: Pluck[];
  /** True when strings were added, removed or dropped somewhere new. */
  changed: boolean;
}

export const TRASH = { x: 0.1, y: 0.12, r: 0.1 };
const GRAB_END = 0.08;
const GRAB_BODY = 0.05;
/** One-hand strings must be longer, so a stray pinch does not leave one behind. */
const MIN_SOLO = 0.15;
const MIN_SPEED = 0.25;
/** One finger cannot pluck the same string again this soon... */
const COOLDOWN_MS = 90;
/** ...and neighbouring fingers of the same hand count as one strum. */
const STRUM_MS = 45;
const GRACE_MS = 450;
const STALE_MS = 200;

interface Grab {
  id: number;
  part: 'a' | 'b' | 'body';
  last: Point;
  seen: number;
}

/** Where segment p-q crosses string a-b: fraction along the string, or null. */
export function crossing(p: Point, q: Point, a: Point, b: Point): number | null {
  const rx = q.x - p.x;
  const ry = q.y - p.y;
  const sx = b.x - a.x;
  const sy = b.y - a.y;
  const d = rx * sy - ry * sx;
  if (Math.abs(d) < 1e-9) return null;
  const t = ((a.x - p.x) * sy - (a.y - p.y) * sx) / d;
  const u = ((a.x - p.x) * ry - (a.y - p.y) * rx) / d;
  // Half-open: a finger that stops exactly on the string counts only once.
  return t > 0 && t <= 1 && u >= 0 && u <= 1 ? u : null;
}

export function distanceTo(p: Point, a: Point, b: Point): number {
  const l2 = dist(a, b) ** 2;
  if (l2 === 0) return dist(p, a);
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2));
  return dist(p, { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
}

/** Turns hand movement into strings and plucks. Knows nothing about cameras, drawing or sound. */
export class Instrument {
  strings: AirString[] = [];
  /** Playing only: strings cannot be made, moved or deleted. */
  locked = false;
  /** Lets a single hand draw a string by pinching and dragging. */
  oneHand = true;
  draft: { a: Point; b: Point } | null = null;

  private nextId = 1;
  private pair: { h1: number; h2: number; seen: number } | null = null;
  private solo: { hand: number; seen: number } | null = null;
  private grabs = new Map<number, Grab>();
  private wasPinching = new Set<number>();
  /** Hands that just made or moved a string. They must open before making another. */
  private spent = new Set<number>();
  private tips = new Map<string, { p: Point; t: number }>();
  private lastPluck = new Map<string, number>();

  setStrings(strings: AirString[]) {
    this.strings = strings.map((s) => ({ ...s, a: { ...s.a }, b: { ...s.b } }));
    this.nextId = Math.max(0, ...strings.map((s) => s.id)) + 1;
    this.release();
  }

  add(a: Point, b: Point): AirString {
    const s = { id: this.nextId++, a: { ...a }, b: { ...b } };
    this.strings.push(s);
    return s;
  }

  release() {
    this.draft = null;
    this.pair = null;
    this.solo = null;
    this.grabs.clear();
    this.wasPinching.clear();
    this.spent.clear();
    this.tips.clear();
  }

  isGrabbed(id: number) {
    return [...this.grabs.values()].some((g) => g.id === id);
  }

  /** Whether this hand is holding a string. */
  holding(hand: number) {
    return this.grabs.has(hand);
  }

  get dragging() {
    return [...this.grabs.values()].some((g) => g.part === 'body');
  }

  update(hands: HandInput[], t: number): Update {
    let changed = false;
    const byId = new Map(hands.map((h) => [h.id, h]));

    if (!this.locked) {
      changed = this.updatePair(byId, t) || changed;
      changed = this.updateSolo(byId, t) || changed;
      changed = this.updateGrabs(byId, t) || changed;
      if (!this.pair) {
        for (const h of hands) {
          if (h.pinching && !this.wasPinching.has(h.id) && !this.grabs.has(h.id) && !this.spent.has(h.id)) this.tryGrab(h, t);
        }
        const free = hands.filter((h) => h.pinching && !this.grabs.has(h.id) && !this.spent.has(h.id));
        // A second hand joins a string that has barely started; later it is ignored.
        const drawing = this.solo && this.draft && dist(this.draft.a, this.draft.b) >= MIN_SOLO;
        if (free.length >= 2 && !drawing) {
          this.solo = null;
          this.pair = { h1: free[0].id, h2: free[1].id, seen: t };
          this.draft = { a: { ...free[0].pinch }, b: { ...free[1].pinch } };
        } else if (free.length === 1 && this.oneHand && !this.solo && !this.wasPinching.has(free[0].id)) {
          this.solo = { hand: free[0].id, seen: t };
          this.draft = { a: { ...free[0].pinch }, b: { ...free[0].pinch } };
        }
      }
    }
    for (const h of hands) {
      if (h.pinching) this.wasPinching.add(h.id);
      else {
        this.wasPinching.delete(h.id);
        this.spent.delete(h.id);
      }
    }
    return { plucks: this.findPlucks(hands, t), changed };
  }

  private updatePair(byId: Map<number, HandInput>, t: number): boolean {
    if (!this.pair || !this.draft) return false;
    const h1 = byId.get(this.pair.h1);
    const h2 = byId.get(this.pair.h2);
    const opened = (h1 && !h1.pinching) || (h2 && !h2.pinching);
    if (!opened && h1 && h2) {
      this.draft = { a: { ...h1.pinch }, b: { ...h2.pinch } };
      this.pair.seen = t;
      return false;
    }
    // Tracking can drop a hand for a few frames; wait before finishing.
    if (!opened && t - this.pair.seen < GRACE_MS) return false;
    const { a, b } = this.draft;
    this.spent.add(this.pair.h1).add(this.pair.h2);
    this.pair = null;
    this.draft = null;
    if (dist(a, b) < MIN_LENGTH) return false;
    this.add(a, b);
    return true;
  }

  private updateSolo(byId: Map<number, HandInput>, t: number): boolean {
    if (!this.solo || !this.draft) return false;
    const h = byId.get(this.solo.hand);
    if (h?.pinching) {
      this.draft.b = { ...h.pinch };
      this.solo.seen = t;
      return false;
    }
    if (!h && t - this.solo.seen < GRACE_MS) return false;
    const { a, b } = this.draft;
    this.spent.add(this.solo.hand);
    this.solo = null;
    this.draft = null;
    if (dist(a, b) < MIN_SOLO) return false;
    this.add(a, b);
    return true;
  }

  private updateGrabs(byId: Map<number, HandInput>, t: number): boolean {
    let changed = false;
    for (const [hand, g] of this.grabs) {
      const h = byId.get(hand);
      const s = this.strings.find((x) => x.id === g.id);
      if (!s) {
        this.grabs.delete(hand);
        continue;
      }
      if (h?.pinching) {
        const dx = h.pinch.x - g.last.x;
        const dy = h.pinch.y - g.last.y;
        if (g.part !== 'b') s.a = { x: s.a.x + dx, y: s.a.y + dy };
        if (g.part !== 'a') s.b = { x: s.b.x + dx, y: s.b.y + dy };
        g.last = { ...h.pinch };
        g.seen = t;
        continue;
      }
      if (!h && t - g.seen < GRACE_MS) continue;
      this.grabs.delete(hand);
      this.spent.add(hand);
      changed = true;
      const binned = g.part === 'body' && dist(g.last, TRASH) < TRASH.r;
      if (binned || dist(s.a, s.b) < MIN_LENGTH) this.strings = this.strings.filter((x) => x !== s);
    }
    return changed;
  }

  private tryGrab(h: HandInput, t: number) {
    let best: { d: number; g: Grab } | null = null;
    const offer = (d: number, limit: number, id: number, part: Grab['part']) => {
      if (d < limit && (!best || d < best.d)) best = { d, g: { id, part, last: { ...h.pinch }, seen: t } };
    };
    // Ends win over the body, so check them first.
    for (const s of this.strings) {
      offer(dist(h.pinch, s.a), GRAB_END, s.id, 'a');
      offer(dist(h.pinch, s.b), GRAB_END, s.id, 'b');
    }
    if (!best) {
      for (const s of this.strings) {
        if (!this.isGrabbed(s.id)) offer(distanceTo(h.pinch, s.a, s.b), GRAB_BODY, s.id, 'body');
      }
    }
    if (best) this.grabs.set(h.id, (best as { g: Grab }).g);
  }

  private findPlucks(hands: HandInput[], t: number): Pluck[] {
    const plucks: Pluck[] = [];
    const live = new Set<string>();
    for (const h of hands) {
      for (const { finger, p } of h.tips) {
        const key = `${h.id}:${finger}`;
        live.add(key);
        const prev = this.tips.get(key);
        this.tips.set(key, { p: { ...p }, t });
        if (!prev || t <= prev.t || t - prev.t > STALE_MS) continue;
        const speed = dist(p, prev.p) / ((t - prev.t) / 1000);
        if (speed < MIN_SPEED) continue;
        for (const s of this.strings) {
          if (this.isGrabbed(s.id)) continue;
          const at = crossing(prev.p, p, s.a, s.b);
          if (at === null) continue;
          const pluckKey = `${key}:${s.id}`;
          if (t - (this.lastPluck.get(pluckKey) ?? -Infinity) < COOLDOWN_MS) continue;
          const strumKey = `${h.id}/${s.id}`;
          if (t - (this.lastPluck.get(strumKey) ?? -Infinity) < STRUM_MS) continue;
          this.lastPluck.set(pluckKey, t);
          this.lastPluck.set(strumKey, t);
          plucks.push({
            id: s.id,
            at,
            velocity: Math.min(1, 0.25 + (speed - MIN_SPEED) / 3),
            point: { x: s.a.x + at * (s.b.x - s.a.x), y: s.a.y + at * (s.b.y - s.a.y) },
          });
        }
      }
    }
    for (const [key, v] of this.tips) if (!live.has(key) && t - v.t > STALE_MS) this.tips.delete(key);
    return plucks;
  }
}
