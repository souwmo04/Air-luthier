import { MIDDLE_MCP, palmSize, WRIST, type Point } from './types';

export const GESTURES = ['open', 'pinch', 'point', 'fist'] as const;
export type Gesture = (typeof GESTURES)[number];

export interface Sample {
  person: string;
  gesture: Gesture;
  features: number[];
}

const INPUTS = 42;
const HIDDEN = 24;
const OUT = GESTURES.length;

/**
 * Removes position, size, rotation and left/right from a hand, so the model
 * only sees its shape.
 */
export function handFeatures(lm: Point[], label: 'Left' | 'Right'): number[] {
  const w = lm[WRIST];
  const s = palmSize(lm);
  const angle = Math.atan2(lm[MIDDLE_MCP].y - w.y, lm[MIDDLE_MCP].x - w.x);
  const c = Math.cos(-angle);
  const n = Math.sin(-angle);
  const flip = label === 'Left' ? -1 : 1;
  return lm.flatMap((p) => {
    const x = (p.x - w.x) / s;
    const y = (p.y - w.y) / s;
    return [x * c - y * n, (x * n + y * c) * flip];
  });
}
