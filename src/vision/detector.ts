import type { HandLandmarker } from '@mediapipe/tasks-vision';
import type { RawHand } from './types';

const MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export type Picture = HTMLVideoElement | HTMLCanvasElement | ImageBitmap;
type Canvas = HTMLCanvasElement | OffscreenCanvas;

const makeCanvas = (): Canvas =>
  typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
const context = (c: Canvas, reads = false) =>
  c.getContext('2d', { willReadFrequently: reads }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Wraps MediaPipe: image in, mirrored stage-space hands out. Works on the page or in a worker. */
export class HandDetector {
  private lastT = 0;
  /** Brightens dim video before looking for hands. */
  autoLight = true;
  /** Average brightness of the picture, 0..255. */
  light = 128;
  private measured = -Infinity;
  private canvas = makeCanvas();
  private probe = makeCanvas();
  private constructor(private lm: HandLandmarker, readonly backend: 'GPU' | 'CPU') {}

  /** @param asModule needed inside a module worker, which cannot load classic scripts */
  static async create(wasm = new URL('wasm', document.baseURI).href, asModule = false): Promise<HandDetector> {
    // Loaded on demand, so mouse players never download it.
    const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
    const files = await FilesetResolver.forVisionTasks(wasm, asModule);
    const make = (delegate: 'GPU' | 'CPU') =>
      HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL, delegate },
        runningMode: 'VIDEO',
        numHands: 2,
        // Low, because false hands are filtered out afterwards by size.
        minHandDetectionConfidence: 0.3,
        minHandPresenceConfidence: 0.3,
        minTrackingConfidence: 0.3,
      });
    try {
      return new HandDetector(await make('GPU'), 'GPU');
    } catch {
      return new HandDetector(await make('CPU'), 'CPU');
    }
  }

  /** Samples a thumbnail twice a second; the light in a room changes slowly. */
  private measure(image: Picture, t: number) {
    if (t - this.measured < 500) return;
    this.measured = t;
    this.probe.width = 32;
    this.probe.height = 18;
    const g = context(this.probe, true);
    g.drawImage(image, 0, 0, 32, 18);
    const d = g.getImageData(0, 0, 32, 18).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    this.light = sum / (32 * 18);
  }

  private brighten(image: Picture, aspect: number, gain: number) {
    const width = image instanceof ImageBitmap ? image.width : 960;
    const height = Math.round(width / aspect);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const g = context(this.canvas);
    g.filter = `brightness(${gain.toFixed(2)})`;
    g.drawImage(image, 0, 0, width, height);
    return this.canvas;
  }

  /** @param adjust set to false to see exactly what MediaPipe makes of a picture */
  detect(image: Picture, aspect: number, t: number, adjust = true): RawHand[] {
    // MediaPipe rejects timestamps that do not increase.
    this.lastT = Math.max(this.lastT + 1, t);
    let input: Picture | Canvas = image;
    if (adjust) {
      this.measure(image, t);
      const gain = Math.min(2.2, 150 / Math.max(this.light, 1));
      if (this.autoLight && gain > 1.15) input = this.brighten(image, aspect, gain);
    }
    const r = this.lm.detectForVideo(input, this.lastT);
    return r.landmarks.map((points, i) => ({
      landmarks: points.map((p) => ({ x: (1 - p.x) * aspect, y: p.y })),
      world: r.worldLandmarks[i]?.map(({ x, y, z }) => ({ x, y, z })),
      label: r.handedness[i]?.[0]?.categoryName === 'Left' ? 'Left' : 'Right',
    }));
  }

  close() {
    this.lm.close();
  }
}
