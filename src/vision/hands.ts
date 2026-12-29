import { OneEuroPoint } from './oneEuro';
import {
  dist, FINGER_TIPS, INDEX_TIP, mid, palmSize, THUMB_TIP, WRIST, type Point, type RawHand,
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
  /** Optional trained classifier; replaces the distance rule for pinches. */
  isPinch?: (landmarks: Point[], label: 'Left' | 'Right') => boolean | null;
}

const PINCH_ON = 0.26;
const PINCH_OFF = 0.42;
const LOST_AFTER_MS = 220;
const MAX_JUMP = 0.45;

export const pinchRatio = (lm: Point[]) => dist(lm[THUMB_TIP], lm[INDEX_TIP]) / palmSize(lm);

interface Slot {
  id: number;
  label: 'Left' | 'Right';
  wrist: Point;
  seen: number;
  pinching: boolean;
  filters: Map<number, OneEuroPoint>;
}

/** Gives each detected hand a stable identity, smooths it and detects pinches. */
export class HandTracks {
  private slots: Slot[] = [];
  private nextId = 1;

  reset() {
    this.slots = [];
  }

  update(raw: RawHand[], t: number, opt: HandOptions): TrackedHand[] {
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
          seen: t, pinching: false, filters: new Map(),
        };
        this.slots.push(s);
      }
      s.wrist = h.landmarks[WRIST];
      s.seen = t;
      s.label = h.label;

      const learned = opt.isPinch?.(h.landmarks, h.label) ?? null;
      const ratio = pinchRatio(h.landmarks);
      // Two thresholds stop a borderline pinch from flickering.
      s.pinching = learned ?? (s.pinching ? ratio < PINCH_OFF : ratio < PINCH_ON);

      const smooth = (i: number) => {
        let f = s.filters.get(i);
        if (!f) s.filters.set(i, (f = new OneEuroPoint()));
        const p = f.filter(h.landmarks[i], t);
        const v = f.velocity();
        const k = opt.lookaheadMs / 1000;
        return { p, ahead: { x: p.x + v.x * k, y: p.y + v.y * k } };
      };
      const thumb = smooth(THUMB_TIP).p;
      const tips = FINGER_TIPS.map((finger) => ({ finger, ...smooth(finger) }));
      const playing = opt.allFingers ? tips : tips.slice(0, 1);
      return {
        id: s.id,
        label: h.label,
        landmarks: h.landmarks,
        pinching: s.pinching,
        pinch: mid(thumb, tips[0].p),
        tips: s.pinching ? [] : playing.map(({ finger, ahead }) => ({ finger, p: ahead })),
      };
    });
  }
}
