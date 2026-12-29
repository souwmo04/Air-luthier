import type { AirString } from '../engine/instrument';
import type { Tuning } from '../engine/music';
import type { Performance } from '../session/performance';
import type { PinchLimits } from '../vision/calibration';
import { GestureNet, type Sample } from '../vision/classifier';

const PREFIX = 'air-luthier:';

function read<T>(key: string): T | null {
  try {
    const v = localStorage.getItem(PREFIX + key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}

/** Returns false when the browser refuses, for example because storage is full. */
function write(key: string, value: unknown): boolean {
  try {
    if (value === null) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export interface Options {
  allFingers: boolean;
  autoLight: boolean;
  oneHand: boolean;
  sensitivity: number;
}

export const store = {
  limits: () => {
    const l = read<PinchLimits>('pinch-limits');
    return l && Number.isFinite(l.start) && Number.isFinite(l.hold) ? l : null;
  },
  saveLimits: (l: PinchLimits | null) => write('pinch-limits', l),
  options: () => read<Partial<Options>>('options'),
  saveOptions: (o: Options) => write('options', o),
  setup: () => read<{ strings: AirString[]; tuning: Tuning }>('setup'),
  saveSetup: (strings: AirString[], tuning: Tuning) => write('setup', { strings, tuning }),
  performances: () => read<Performance[]>('performances') ?? [],
  savePerformances: (p: Performance[]) => write('performances', p),
  samples: () => read<Sample[]>('samples') ?? [],
  saveSamples: (s: Sample[]) => write('samples', s.length ? s : null),
  model: () => {
    const w = read<number[]>('model');
    return w?.length === GestureNet.size ? new GestureNet(Float64Array.from(w)) : null;
  },
  saveModel: (m: GestureNet | null) => write('model', m && Array.from(m.w)),
};
