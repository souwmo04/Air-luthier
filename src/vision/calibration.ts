export interface PinchLimits {
  /** A pinch starts below this score... */
  start: number;
  /** ...and ends above this one. */
  hold: number;
}

export const DEFAULT_LIMITS: PinchLimits = { start: 1, hold: 1.5 };

export interface Calibration {
  limits: PinchLimits;
  /** Share of pinch frames recognised, on frames not used to choose the limits. */
  found: number;
  /** Share of playing frames mistaken for a pinch, on the same basis. */
  mistaken: number;
}

const MIN_FRAMES = 20;

/**
 * Fits the pinch limits to one player. The first half of each recording
 * chooses them and the second half checks them. Returns null when the two
 * poses cannot be told apart, so the defaults stay in use.
 */
export function calibrate(pinching: number[], playing: number[]): Calibration | null {
  if (pinching.length < MIN_FRAMES || playing.length < MIN_FRAMES) return null;
  const half = <T,>(a: T[]) => [a.slice(0, a.length >> 1), a.slice(a.length >> 1)] as const;
  const [p1, p2] = half(pinching);
  const [o1, o2] = half(playing);
  const below = (a: number[], limit: number) => a.filter((v) => v < limit).length / a.length;

  const steps = Array.from({ length: 91 }, (_, i) => 0.4 + i * 0.02);
  // A false pinch spoils playing more than a late one, so it costs more.
  const value = (limit: number) => below(p1, limit) - 1.5 * below(o1, limit);
  const best = Math.max(...steps.map(value));
  const good = steps.filter((s) => value(s) >= best - 1e-9);
  // The middle of the best range leaves the most room on both sides.
  const start = good[good.length >> 1];

  const found = below(p2, start);
  const mistaken = below(o2, start);
  if (found < 0.7 || mistaken > 0.15) return null;
  const nearest = [...playing].sort((a, b) => a - b)[Math.floor(playing.length * 0.1)];
  const hold = Math.max(start * 1.12, Math.min(start * 1.5, nearest));
  return { limits: { start, hold }, found, mistaken };
}
