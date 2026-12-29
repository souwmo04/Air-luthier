import { HandDetector } from './detector';
import type { RawHand } from './types';

export type ToWorker =
  | { type: 'start'; wasm: string }
  | { type: 'frame'; bitmap: ImageBitmap; aspect: number; t: number; autoLight: boolean };
export type Detection = { hands: RawHand[]; ms: number; light: number };
export type FromWorker = { type: 'ready' } | { type: 'failed'; reason: string } | ({ type: 'hands' } & Detection);

const START_TIMEOUT = 45_000;
/** MediaPipe shrinks its input far below this, so sending more only costs time. */
const WIDTH = 640;

/**
 * Finds hands without holding up the page. The work happens in a background
 * thread, so strings keep moving smoothly between camera frames. Browsers that
 * cannot do this fall back to the page itself.
 */
export class LiveDetector {
  autoLight = true;
  private waiting: ((d: Detection) => void) | null = null;
  private busy = false;

  private constructor(private worker: Worker | null, private local: HandDetector | null) {
    worker?.addEventListener('message', ({ data }: MessageEvent<FromWorker>) => {
      if (data.type === 'hands') this.waiting?.(data);
    });
  }

  get background() {
    return this.worker !== null;
  }

  static async create(): Promise<LiveDetector> {
    try {
      return new LiveDetector(await LiveDetector.startWorker(), null);
    } catch {
      return new LiveDetector(null, await HandDetector.create());
    }
  }

  private static startWorker(): Promise<Worker> {
    const worker = new Worker(new URL('./detector.worker.ts', import.meta.url), { type: 'module' });
    return new Promise<Worker>((resolve, reject) => {
      const fail = (why: string) => {
        clearTimeout(timer);
        worker.terminate();
        reject(new Error(why));
      };
      const timer = setTimeout(() => fail('Timed out'), START_TIMEOUT);
      worker.onerror = (e) => fail(e.message);
      worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
        if (data.type === 'failed') fail(data.reason);
        if (data.type !== 'ready') return;
        clearTimeout(timer);
        worker.onmessage = null;
        resolve(worker);
      };
      worker.postMessage({ type: 'start', wasm: new URL('wasm', document.baseURI).href } satisfies ToWorker);
    });
  }

  /** Resolves to null when the previous frame is still being processed: skipping keeps the delay short. */
  async detect(video: HTMLVideoElement, aspect: number, t: number): Promise<Detection | null> {
    if (this.busy) return null;
    this.busy = true;
    try {
      if (this.local) {
        const begin = performance.now();
        this.local.autoLight = this.autoLight;
        const hands = this.local.detect(video, aspect, t);
        return { hands, ms: performance.now() - begin, light: this.local.light };
      }
      const bitmap = await createImageBitmap(video, {
        resizeWidth: WIDTH, resizeHeight: Math.round(WIDTH / aspect), resizeQuality: 'medium',
      });
      if (!this.worker) {
        bitmap.close();
        return null;
      }
      const result = new Promise<Detection>((r) => (this.waiting = r));
      this.worker.postMessage({ type: 'frame', bitmap, aspect, t, autoLight: this.autoLight } satisfies ToWorker, [bitmap]);
      return await result;
    } catch {
      return null; // the video stopped between frames
    } finally {
      this.busy = false;
    }
  }

  close() {
    this.worker?.terminate();
    this.worker = null;
    this.local?.close();
    this.waiting?.({ hands: [], ms: 0, light: 128 });
  }
}
