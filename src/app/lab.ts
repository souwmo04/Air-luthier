import { GESTURES, handFeatures, type Gesture, type Sample } from '../vision/classifier';
import { HandDetector } from '../vision/detector';
import { pyramid, toGray, trackPoint, type Gray } from '../vision/opticalFlow';
import { BONES, dist, INDEX_TIP, type Point, type RawHand } from '../vision/types';
import { VideoSource } from './video';

export const RESEED = 15;
export interface FlowResult {
  /** Mean distance from MediaPipe's fingertip, in % of image height, by frames since the last reset. */
  flow: (number | null)[];
  /** The same for a point that never moves, to show how much the finger moved. */
  still: (number | null)[];
  flowMs: number;
  detectorMs: number;
  frames: number;
  lost: number;
}

export const CONDITIONS = [
  { id: 'normal', name: 'As filmed', light: 1, size: 1 },
  { id: 'dim', name: 'Half the light', light: 0.5, size: 1 },
  { id: 'dark', name: 'A quarter of the light', light: 0.25, size: 1 },
  { id: 'night', name: 'A tenth of the light', light: 0.1, size: 1 },
  { id: 'far', name: 'Twice as far away', light: 1, size: 0.5 },
  { id: 'farther', name: 'Four times as far away', light: 1, size: 0.25 },
] as const;
export interface ConditionResult {
  name: string;
  frames: number;
  /** Share of frames with at least one hand. */
  found: number;
  ms: number;
}

const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1] ?? 0;
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
type FrameTask = (now: number) => RawHand[];

/** Runs measurements on a camera or video file, one at a time. */
export class Lab {
  private source: VideoSource | null = null;
  private detector: HandDetector | null = null;
  private task: FrameTask | null = null;
  private abort: ((e: Error) => void) | null = null;
  private closed = false;
  private scratch = document.createElement('canvas');
  private ctx = this.scratch.getContext('2d', { willReadFrequently: true })!;

  constructor(private view: HTMLCanvasElement) {}

  async open(from: 'camera' | File) {
    this.cancel();
    const source = from === 'camera' ? await VideoSource.camera() : await VideoSource.file(from);
    try {
      this.detector ??= await HandDetector.create();
    } catch (e) {
      source.stop();
      throw e;
    }
    if (this.closed) return this.release(source);
    this.source?.stop();
    this.source = source;
    this.view.width = 960;
    this.view.height = Math.round(960 / source.aspect);
    source.onFrame((now) => {
      if (this.source !== source) return;
      const hands = this.task ? this.task(now) : this.detect(source.el, now);
      this.draw(hands);
    });
  }

  private detect(image: HTMLVideoElement | HTMLCanvasElement, now: number, adjust = true) {
    return this.detector!.detect(image, this.source!.aspect, now, adjust);
  }

  /** Installs a per-frame task and resolves when it calls `finish`. */
  private run<T>(ms: number, progress: (f: number) => void, frame: FrameTask, finish: () => T): Promise<T> {
    if (!this.source) return Promise.reject(new Error('Open a camera or a video file first.'));
    return new Promise((resolve, reject) => {
      const begin = performance.now();
      const end = () => {
        clearTimeout(guard);
        this.task = null;
        this.abort = null;
      };
      this.abort = (e) => {
        end();
        reject(e);
      };
      // Frames stop when the tab is hidden, so never wait forever.
      const guard = setTimeout(() => this.abort?.(new Error('Video frames stopped arriving. Keep this tab visible and try again.')), ms + 8000);
      this.task = (now) => {
        const hands = frame(now);
        const f = (performance.now() - begin) / ms;
        progress(Math.min(1, f));
        if (f >= 1) {
          end();
          resolve(finish());
        }
        return hands;
      };
    });
  }

  cancel() {
    this.abort?.(new Error('Stopped.'));
  }

  capture(person: string, gesture: Gesture, progress: (f: number) => void): Promise<Sample[]> {
    const samples: Sample[] = [];
    return this.run(4000, progress, (now) => {
      const hands = this.detect(this.source!.el, now);
      for (const h of hands) samples.push({ person, gesture, features: handFeatures(h.landmarks, h.label).map((v) => Math.round(v * 1e4) / 1e4) });
      return hands;
    }, () => samples);
  }

  compareFlow(progress: (f: number) => void): Promise<FlowResult> {
    const width = 320;
    const height = Math.round(width / (this.source?.aspect ?? 16 / 9));
    const flow: number[][] = Array.from({ length: RESEED }, () => []);
    const still: number[][] = Array.from({ length: RESEED }, () => []);
    const flowMs: number[] = [];
    const detectorMs: number[] = [];
    let prev: Gray[] | null = null;
    let point: Point | null = null;
    let seed: Point | null = null;
    let last: Point | null = null;
    let since = 0;
    let frames = 0;
    let lost = 0;
    this.scratch.width = width;
    this.scratch.height = height;
    return this.run(12_000, progress, (now) => {
      const el = this.source!.el;
      const t0 = performance.now();
      const hands = this.detect(el, now);
      detectorMs.push(performance.now() - t0);

      const t1 = performance.now();
      this.ctx.filter = 'none';
      this.ctx.drawImage(el, 0, 0, width, height);
      const next = pyramid(toGray(this.ctx.getImageData(0, 0, width, height)));
      const moved: Point | null = prev && point ? trackPoint(prev, next, point) : null;
      if (prev && point) flowMs.push(performance.now() - t1);
      prev = next;
      frames++;

      // Stage space is mirrored; the image is not.
      const tips = hands.map((h) => ({ x: width - h.landmarks[INDEX_TIP].x * height, y: h.landmarks[INDEX_TIP].y * height }));
      const near: Point | undefined = last
        ? tips.sort((a, b) => dist(a, last!) - dist(b, last!))[0]
        : tips[0];
      const jumped = near && last && dist(near, last) > height * 0.3;
      last = near ?? null;
      if (!near || jumped) {
        point = null;
        return hands;
      }
      if (point && !moved) lost++;
      if (!moved || since >= RESEED) {
        point = seed = near;
        since = 0;
        return hands;
      }
      point = moved;
      flow[since].push((100 * dist(moved, near)) / height);
      still[since].push((100 * dist(seed!, near)) / height);
      since++;
      return hands;
    }, () => ({
      flow: flow.map(mean), still: still.map(mean), flowMs: median(flowMs), detectorMs: median(detectorMs), frames, lost,
    }));
  }

  async robustness(progress: (f: number, name: string) => void): Promise<ConditionResult[]> {
    const out: ConditionResult[] = [];
    for (const [i, c] of CONDITIONS.entries()) {
      const source = this.source;
      if (!source) throw new Error('Open a camera or a video file first.');
      // The same clip for each condition makes a video file a fair comparison.
      if (source.kind === 'file') source.el.currentTime = 0;
      const width = 960;
      const height = Math.round(width / source.aspect);
      this.scratch.width = width;
      this.scratch.height = height;
      const ms: number[] = [];
      let found = 0;
      out.push(
        await this.run(7000, (f) => progress((i + f) / CONDITIONS.length, c.name), (now) => {
          const { ctx } = this;
          ctx.filter = 'none';
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, width, height);
          ctx.filter = c.light < 1 ? `brightness(${c.light})` : 'none';
          ctx.drawImage(source.el, (width * (1 - c.size)) / 2, (height * (1 - c.size)) / 2, width * c.size, height * c.size);
          const t0 = performance.now();
          const hands = this.detect(this.scratch, now, false);
          ms.push(performance.now() - t0);
          if (hands.length) found++;
          return hands;
        }, () => ({ name: c.name, frames: ms.length, found: found / Math.max(1, ms.length), ms: median(ms) })),
      );
    }
    return out;
  }

  private draw(hands: RawHand[]) {
    const g = this.view.getContext('2d')!;
    const { width, height } = this.view;
    const el = this.source?.el;
    if (!el) return;
    g.setTransform(-1, 0, 0, 1, width, 0);
    g.drawImage(el, 0, 0, width, height);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.strokeStyle = '#ffb13d';
    g.lineWidth = 3;
    g.beginPath();
    for (const h of hands) {
      for (const [a, b] of BONES) {
        g.moveTo(h.landmarks[a].x * height, h.landmarks[a].y * height);
        g.lineTo(h.landmarks[b].x * height, h.landmarks[b].y * height);
      }
    }
    g.stroke();
  }

  private release(source: VideoSource) {
    source.stop();
    this.detector?.close();
    this.detector = null;
  }

  dispose() {
    this.closed = true;
    this.cancel();
    if (this.source) this.release(this.source);
    this.source = null;
  }
}

/** Reads a dataset file, rejecting anything that is not one. */
export function parseSamples(text: string): Sample[] {
  const data: unknown = JSON.parse(text);
  const ok =
    Array.isArray(data) &&
    data.every((s) =>
      s && typeof s.person === 'string' && GESTURES.includes(s.gesture) &&
      Array.isArray(s.features) && s.features.length === 42 && s.features.every(Number.isFinite),
    );
  if (!ok) throw new Error('That file is not an Air Luthier dataset.');
  return (data as Sample[]).map(({ person, gesture, features }) => ({ person, gesture, features }));
}
