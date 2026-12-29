/**
 * Stage coordinates: y runs 0..1 top to bottom, x runs 0..aspect left to right,
 * as the player sees themselves (mirrored). Distances are equal on both axes.
 */
export interface Point {
  x: number;
  y: number;
}

export interface Point3 extends Point {
  z: number;
}

export interface RawHand {
  landmarks: Point[]; // 21 points, stage coordinates
  /** The same points in metres, including depth. */
  world?: Point3[];
  label: 'Left' | 'Right';
}

export const WRIST = 0;
export const THUMB_TIP = 4;
export const INDEX_MCP = 5;
export const INDEX_PIP = 6;
export const INDEX_TIP = 8;
export const MIDDLE_MCP = 9;
export const MIDDLE_TIP = 12;
export const PINKY_MCP = 17;
export const FINGER_TIPS = [8, 12, 16, 20];
/** Every fingertip, thumb included. */
export const ALL_TIPS = [THUMB_TIP, ...FINGER_TIPS];

export const BONES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const dist3 = (a: Point3, b: Point3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** The larger of palm length and width, so the size survives a tilted hand. */
export function palmSize(lm: Point[]): number {
  return Math.max(dist(lm[WRIST], lm[MIDDLE_MCP]), dist(lm[INDEX_MCP], lm[PINKY_MCP]) * 1.3, 1e-6);
}
