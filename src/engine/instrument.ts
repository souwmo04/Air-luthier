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
const GRAB_END = 0.055;
const GRAB_BODY = 0.035;
const MIN_SPEED = 0.35;
const COOLDOWN_MS = 90;
const GRACE_MS = 250;
const STALE_MS = 150;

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
