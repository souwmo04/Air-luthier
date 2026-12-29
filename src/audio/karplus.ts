import { rng } from '../vision/classifier';

export interface StringTone {
  /** Seconds for the note to fade by 60 dB. */
  decay: number;
  /** 0 = dull, 1 = bright. */
  brightness: number;
  /** Where the string is plucked, 0..0.5. */
  pick: number;
}

/**
 * Karplus-Strong plucked string: a burst of noise circulates in a delay line
 * one period long, and a gentle low-pass filter makes it decay like a string.
 */
export function pluckedString(freq: number, rate: number, seconds: number, tone: StringTone): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.floor(rate * seconds));
  const period = rate / freq;
  // The averaging filter delays by half a sample; an all-pass supplies the
  // remaining fraction, without which high notes sound out of tune.
  const n = Math.max(2, Math.floor(period - 0.5 - 0.1));
  const frac = period - 0.5 - n;
  const ap = (1 - frac) / (1 + frac);
  const rand = rng(Math.round(freq * 100));
  const line = new Float32Array(n);
  let lp = 0;
  for (let i = 0; i < n; i++) {
    lp += (0.15 + 0.85 * tone.brightness) * (rand() * 2 - 1 - lp);
    line[i] = lp;
  }
  // Plucking at a point cancels the harmonics that have a node there.
  const shift = Math.max(1, Math.round(n * tone.pick));
  const burst = line.map((v, i) => v - line[(i - shift + n) % n]);
  const mean = burst.reduce((a, v) => a + v, 0) / n;
  for (let i = 0; i < n; i++) line[i] = burst[i] - mean;

  const loss = 10 ** (-3 / (freq * tone.decay));
  let prev = 0;
  let apIn = 0;
  let apOut = 0;
  let peak = 1e-6;
  for (let i = 0; i < out.length; i++) {
    const at = i % n;
    const cur = line[at];
    const avg = loss * 0.5 * (cur + prev);
    prev = cur;
    apOut = ap * avg + apIn - ap * apOut;
    apIn = avg;
    line[at] = apOut;
    out[i] = cur;
    peak = Math.max(peak, Math.abs(cur));
  }
  const fade = Math.min(out.length, Math.floor(rate * 0.05));
  for (let i = 0; i < out.length; i++) {
    const left = out.length - i;
    out[i] = (out[i] / peak) * (left < fade ? left / fade : 1);
  }
  return out;
}
