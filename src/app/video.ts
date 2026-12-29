/** A camera or a video file, delivering each new frame once. */
export class VideoSource {
  readonly el = document.createElement('video');
  readonly kind: 'camera' | 'file';
  private url: string | null = null;
  private stopped = false;

  private constructor(kind: 'camera' | 'file') {
    this.kind = kind;
    this.el.muted = true;
    this.el.playsInline = true;
  }

  static async camera(): Promise<VideoSource> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot open a camera here.');
    const v = new VideoSource('camera');
    v.el.srcObject = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 }, facingMode: 'user' },
    });
    await v.el.play();
    return v;
  }

  static async file(file: File): Promise<VideoSource> {
    const v = new VideoSource('file');
    v.url = URL.createObjectURL(file);
    v.el.src = v.url;
    v.el.loop = true;
    try {
      await v.el.play();
    } catch {
      v.stop();
      throw new Error('This browser cannot play that video file.');
    }
    return v;
  }

  get aspect() {
    return this.el.videoWidth / this.el.videoHeight || 16 / 9;
  }

  /** `captured` is when the camera took the frame, if known, else when it was shown. */
  onFrame(cb: (now: number, captured: number) => void) {
    const { el } = this;
    if ('requestVideoFrameCallback' in el) {
      const next = (now: number, meta: VideoFrameCallbackMetadata) => {
        if (this.stopped) return;
        cb(now, meta.captureTime ?? now);
        el.requestVideoFrameCallback(next);
      };
      el.requestVideoFrameCallback(next);
      return;
    }
    let seen = -1;
    const poll = (now: number) => {
      if (this.stopped) return;
      const v = el as HTMLVideoElement;
      if (v.currentTime !== seen) {
        seen = v.currentTime;
        cb(now, now);
      }
      requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
  }

  stop() {
    this.stopped = true;
    this.el.pause();
    (this.el.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop());
    this.el.srcObject = null;
    if (this.url) {
      this.el.removeAttribute('src');
      this.el.load();
      URL.revokeObjectURL(this.url);
    }
  }
}

export function cameraMessage(e: unknown): string {
  const name = e instanceof DOMException ? e.name : '';
  if (name === 'NotAllowedError') return 'Camera access is blocked. Allow it in your browser’s site settings, or play with the mouse.';
  if (name === 'NotFoundError') return 'No camera was found. Connect one, use a video file, or play with the mouse.';
  if (name === 'NotReadableError') return 'Another app is using the camera. Close it and try again.';
  return e instanceof Error ? e.message : 'Something went wrong while starting.';
}
