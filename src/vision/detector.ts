import type { HandLandmarker } from '@mediapipe/tasks-vision';
import type { RawHand } from './types';

const MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

/** Thin wrapper around MediaPipe: image in, mirrored stage-space hands out. */
export class HandDetector {
  private lastT = 0;
  private boost = false;
  private canvas = document.createElement('canvas');
  private constructor(private lm: HandLandmarker, readonly backend: 'GPU' | 'CPU') {}

  static async create(): Promise<HandDetector> {
    // Loaded on demand, so mouse players never download it.
    const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
    const files = await FilesetResolver.forVisionTasks(new URL('wasm', document.baseURI).href);
    const make = (delegate: 'GPU' | 'CPU') =>
      HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL, delegate },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    try {
      return new HandDetector(await make('GPU'), 'GPU');
    } catch {
      return new HandDetector(await make('CPU'), 'CPU');
    }
  }

  /** For dim rooms: brightens the picture and accepts less certain hands. */
  async setBoost(on: boolean) {
    if (on === this.boost) return;
    this.boost = on;
    const c = on ? 0.3 : 0.5;
    await this.lm.setOptions({ minHandDetectionConfidence: c, minHandPresenceConfidence: c, minTrackingConfidence: c });
  }

  private brighten(video: HTMLVideoElement) {
    this.canvas.width = 960;
    this.canvas.height = Math.round((960 * video.videoHeight) / video.videoWidth);
    const g = this.canvas.getContext('2d')!;
    g.filter = 'brightness(1.8)';
    g.drawImage(video, 0, 0, this.canvas.width, this.canvas.height);
    return this.canvas;
  }

  detect(image: HTMLVideoElement | HTMLCanvasElement, aspect: number, t: number): RawHand[] {
    // MediaPipe rejects timestamps that do not increase.
    this.lastT = Math.max(this.lastT + 1, t);
    const input = this.boost && image instanceof HTMLVideoElement ? this.brighten(image) : image;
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
