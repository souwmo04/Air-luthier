import { DEFAULT_LIMITS, type PinchLimits } from './calibration';
import { OneEuroPoint } from './oneEuro';
import {
  ALL_TIPS, dist, dist3, FINGER_TIPS, INDEX_PIP, INDEX_TIP, mid, MIDDLE_MCP, MIDDLE_TIP, palmSize, THUMB_TIP, WRIST,
  type Point, type RawHand,
} from './types';

/** What the instrument needs to know about one hand (or the mouse). */
export interface HandInput {
  id: number;
  pinching: boolean;
  pinch: Point;
  /** Playing fingertips. Empty while pinching. */
  tips: { finger: number; p: Point }[];
}

export interface TrackedHand extends HandInput {
  landmarks: Point[];
  label: 'Left' | 'Right';
}

export interface HandOptions {
  allFingers: boolean;
  /** Move fingertips this far ahead along their motion, to hide camera delay. */
  lookaheadMs: number;
  /** Move whole hands and pinches this far ahead, so they do not trail behind the video. */
  leadMs?: number;
  /** 1 is normal; higher accepts a looser pinch. */
  sensitivity?: number;
  /** Limits fitted to this player. */
  limits?: PinchLimits;
  /** Optional trained classifier; replaces the distance rule for pinches. */
  isPinch?: (landmarks: Point[], label: 'Left' | 'Right') => boolean | null;
}

/** A change must last this long to count, so one noisy frame is ignored. */
const START_MS = 25;
const END_MS = 55;
/** A hand that vanishes for less than this keeps its identity and its pinch. */
const LOST_AFTER_MS = 450;
const MAX_JUMP = 0.6;

/**
 * Gap between thumb and index finger, relative to palm size. This uses the
 * flat image only: on hand-labelled frames, MediaPipe's depth was too noisy at
 * the fingertips and made it miss real pinches.
 */
export const pinchRatio = (h: RawHand) => dist(h.landmarks[THUMB_TIP], h.landmarks[INDEX_TIP]) / palmSize(h.landmarks);

/**
 * Below 1 the hand looks pinched. Either the fingertips are very close, or they
 * are fairly close and the thumb is much nearer the index than the middle
 * finger. The second cue still works when the tips are placed slightly wrong.
 */
export function pinchScore(h: RawHand): number {
  const gap = pinchRatio(h);
  const palm = palmSize(h.landmarks);
  const versusMiddle = gap / Math.max(dist(h.landmarks[THUMB_TIP], h.landmarks[MIDDLE_TIP]) / palm, 0.05);
  return Math.min(gap / 0.32, Math.max(gap / 0.5, versusMiddle / 0.6));
}

/** How far a fingertip reaches past its middle joint, from the wrist. Below 1 the finger is curled. */
export function reach(h: RawHand, tip: number): number {
  const joint = tip - INDEX_TIP + INDEX_PIP;
  const w = h.world;
  return w
    ? dist3(w[tip], w[WRIST]) / Math.max(dist3(w[joint], w[WRIST]), 1e-6)
    : dist(h.landmarks[tip], h.landmarks[WRIST]) / Math.max(dist(h.landmarks[joint], h.landmarks[WRIST]), 1e-6);
}

/**
 * Which finger the thumb is pinching, and how firmly. The index finger comes
 * first. The others must be outstretched, because the thumb naturally rests on
 * curled fingers while pointing.
 */
export function bestPinch(h: RawHand): { finger: number; score: number } {
  const index = { finger: INDEX_TIP, score: pinchScore(h) };
  if (index.score < 1) return index;
  const palm = palmSize(h.landmarks);
  return FINGER_TIPS.slice(1).reduce((best, finger) => {
    if (reach(h, finger) < 0.95) return best;
    const score = dist(h.landmarks[THUMB_TIP], h.landmarks[finger]) / palm / 0.28;
    return score < best.score && score < 1 ? { finger, score } : best;
  }, index);
}

/** In a fist the thumb also rests near the index fingertip, but that finger is folded into the palm. */
const FOLDED = 0.7;
/** Only a finger that is at least roughly straight can pluck. */
const STRAIGHT = 0.85;

/** Palm size, as a share of picture height, below which a hand is too small to play with. */
const MIN_PALM = 0.085;
/** One player's hands never look this different in size. */
const MIN_RELATIVE = 0.4;

/**
 * Removes false hands. MediaPipe sometimes sees tiny "hands" in clothing, or
 * reports the same hand twice.
 */
export function realHands(raw: RawHand[]): RawHand[] {
  const sizes = raw.map((h) => palmSize(h.landmarks));
  const smallest = Math.max(MIN_PALM, MIN_RELATIVE * Math.max(0, ...sizes));
  const kept: RawHand[] = [];
  raw.forEach((h, i) => {
    if (sizes[i] < smallest) return;
    const same = kept.some((o) => {
      const limit = 0.4 * palmSize(o.landmarks);
      const close = (p: number) => dist(h.landmarks[p], o.landmarks[p]) < limit;
      return close(WRIST) && close(MIDDLE_MCP);
    });
    if (!same) kept.push(h);
  });
  return kept;
}

/** Wrist and knuckles. */
const PALM = [WRIST, 5, MIDDLE_MCP, 13, 17];

interface Slot {
  id: number;
  label: 'Left' | 'Right';
  wrist: Point;
  seen: number;
  pinching: boolean;
  /** When the hand first looked different from `pinching`. */
  changing: number | null;
  /** Last pinch position before the fingers began to open. */
  held: Point | null;
  /** The finger doing the pinching. */
  finger: number;
  palm: { p: Point; v: Point; t: number };
  filters: Map<number, OneEuroPoint>;
}

/** Gives each detected hand a stable identity, smooths it and detects pinches. */
export class HandTracks {
  private slots: Slot[] = [];
  private nextId = 1;

  reset() {
    this.slots = [];
  }

  private palmVelocity(s: Slot, h: RawHand, t: number): Point {
    const c = PALM.reduce((sum, i) => ({ x: sum.x + h.landmarks[i].x / PALM.length, y: sum.y + h.landmarks[i].y / PALM.length }), { x: 0, y: 0 });
    // The One Euro velocity is measured from its own lagging output, so it reads
    // too high here. This one compares measured positions.
    const m = s.palm;
    const dt = t - m.t;
    if (dt > 0 && dt < 250) {
      const k = 1 - Math.exp(-dt / 60);
      m.v = { x: m.v.x + k * (((c.x - m.p.x) / dt) * 1000 - m.v.x), y: m.v.y + k * (((c.y - m.p.y) / dt) * 1000 - m.v.y) };
    } else if (dt >= 250) m.v = { x: 0, y: 0 };
    m.p = c;
    m.t = t;
    return m.v;
  }

  private pinchWith(h: RawHand, finger: number) {
    if (finger === INDEX_TIP) return { finger, score: pinchScore(h) };
    return { finger, score: dist(h.landmarks[THUMB_TIP], h.landmarks[finger]) / palmSize(h.landmarks) / 0.28 };
  }

  update(detected: RawHand[], t: number, opt: HandOptions): TrackedHand[] {
    const raw = realHands(detected);
    this.slots = this.slots.filter((s) => t - s.seen <= LOST_AFTER_MS);

    // Closest pairs first. The left/right label only nudges the choice because
    // it can flicker when hands cross.
    const pairs = raw
      .flatMap((h, hi) =>
        this.slots.map((s) => {
          const d = dist(h.landmarks[WRIST], s.wrist);
          return { hi, s, d, cost: d + (h.label === s.label ? 0 : 0.08) };
        }),
      )
      .filter((p) => p.d < MAX_JUMP)
      .sort((a, b) => a.cost - b.cost);
    const slotOf = new Map<number, Slot>();
    const used = new Set<Slot>();
    for (const { hi, s } of pairs) {
      if (slotOf.has(hi) || used.has(s)) continue;
      slotOf.set(hi, s);
      used.add(s);
    }

    return raw.map((h, hi) => {
      let s = slotOf.get(hi);
      if (!s) {
        s = {
          id: this.nextId++, label: h.label, wrist: h.landmarks[WRIST],
          seen: t, pinching: false, changing: null, held: null, finger: INDEX_TIP, palm: { p: { x: 0, y: 0 }, v: { x: 0, y: 0 }, t: -Infinity }, filters: new Map(),
        };
        this.slots.push(s);
      }
      s.wrist = h.landmarks[WRIST];
      s.seen = t;
      s.label = h.label;

      const learned = opt.isPinch?.(h.landmarks, h.label) ?? null;
      // Two thresholds stop a borderline pinch from flickering.
      const limits = opt.limits ?? DEFAULT_LIMITS;
      const limit = (s.pinching ? limits.hold : limits.start) * (opt.sensitivity ?? 1);
      const now = s.pinching ? this.pinchWith(h, s.finger) : bestPinch(h);
      const other = now.finger !== INDEX_TIP;
      const looks = other
        ? now.score < (s.pinching ? DEFAULT_LIMITS.hold : DEFAULT_LIMITS.start) * Math.min(1, opt.sensitivity ?? 1)
        : (learned ?? (now.score < limit && (s.pinching || reach(h, INDEX_TIP) > FOLDED)));
      if (!s.pinching && looks) s.finger = now.finger;
      if (looks === s.pinching) s.changing = null;
      else {
        s.changing ??= t;
        if (t - s.changing >= (looks ? START_MS : END_MS)) {
          s.pinching = looks;
          s.changing = null;
        }
      }

      const smooth = (i: number) => {
        let f = s.filters.get(i);
        if (!f) s.filters.set(i, (f = new OneEuroPoint()));
        const p = f.filter(h.landmarks[i], t);
        const v = f.velocity();
        const k = opt.lookaheadMs / 1000;
        return { p, ahead: { x: p.x + v.x * k, y: p.y + v.y * k } };
      };
      const tips = ALL_TIPS.map((finger) => ({ finger, ...smooth(finger) }));
      const at = (finger: number) => tips[ALL_TIPS.indexOf(finger)];
      const playing = (opt.allFingers ? tips : [at(INDEX_TIP)]).filter(({ finger }) => reach(h, finger) > STRAIGHT);
      // The palm moves as one piece, so its speed is steadier than a fingertip's.
      const palm = this.palmVelocity(s, h, t);
      const lead = (opt.leadMs ?? 0) / 1000;
      const shift = (p: Point): Point => ({ x: p.x + palm.x * lead, y: p.y + palm.y * lead });
      // Opening the fingers moves their midpoint, so hold the last firm position.
      const point = mid(at(THUMB_TIP).p, at(s.finger).p);
      if (!(s.pinching && s.changing !== null && s.held)) s.held = point;
      return {
        id: s.id,
        label: h.label,
        landmarks: lead ? h.landmarks.map(shift) : h.landmarks,
        pinching: s.pinching,
        pinch: shift(s.held!),
        tips: s.pinching ? [] : playing.map(({ finger, ahead }) => ({ finger, p: ahead })),
      };
    });
  }
}
