import { Synth } from '../audio/synth';
import { Instrument, type AirString, type Pluck, type Update } from '../engine/instrument';
import { drumOf, lengthFor, noteName, pitchOf, type Tuning } from '../engine/music';
import { Renderer } from '../render/renderer';
import { LessonRun, lessonStrings, type Grade, type Song } from '../session/lesson';
import { Recorder, type Performance } from '../session/performance';
import { calibrate, type PinchLimits } from '../vision/calibration';
import { handFeatures } from '../vision/classifier';
import { HandTracks, pinchScore, realHands, type HandInput, type HandOptions, type TrackedHand } from '../vision/hands';
import { LiveDetector } from '../vision/liveDetector';
import { dist, type Point, type RawHand } from '../vision/types';
import { store } from './storage';
import { VideoSource } from './video';

export type Mode = 'idle' | 'camera' | 'file' | 'mouse';
export interface StudioState {
  mode: Mode;
  loading: string | null;
  tuning: Tuning;
  strings: number;
  canUndo: boolean;
  locked: boolean;
  allFingers: boolean;
  autoLight: boolean;
  /** Pinch and drag with one hand to draw a string. */
  oneHand: boolean;
  sensitivity: number;
  /** How many strings a new session begins with. */
  startWith: number;
  lookaheadMs: number;
  showLabels: boolean;
  /** Text to show while calibrating, with progress 0..1 while recording. */
  calibrating: { text: string; progress: number | null } | null;
  calibrated: boolean;
  calibrationNote: string;
  recording: boolean;
  playing: string | null;
  lesson: { name: string; last: Grade | null } | null;
  result: ReturnType<LessonRun['result']> | null;
  finished: Performance | null;
  video: { url: string; type: string } | null;
  stats: { fps: number; inferenceMs: number; delayMs: number; hands: number; dark: boolean } | null;
}

/** Notes of C pentatonic. Three strings also give one kick, one snare and one hat. */
const STARTERS: Record<number, number[]> = { 0: [], 1: [64], 3: [57, 64, 72], 5: [57, 60, 64, 67, 72] };
export const START_CHOICES = Object.keys(STARTERS).map(Number);

const starter = (aspect: number, count: number): AirString[] => {
  const notes = STARTERS[count] ?? STARTERS[3];
  return notes.map((midi, i) => {
    const length = lengthFor(midi, 'guitar');
    const x = aspect / 2 + (i - (notes.length - 1) / 2) * 0.24;
    return { id: i + 1, a: { x, y: 0.2 }, b: { x, y: 0.2 + length } };
  });
};

const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1] ?? 0;

/** Connects camera, instrument, sound, drawing and sessions. */
export class Studio {
  state: StudioState;
  private instrument = new Instrument();
  private tracks = new HandTracks();
  private hands: TrackedHand[] = [];
  private renderer: Renderer;
  private synth: Synth | null = null;
  private source: VideoSource | null = null;
  private detector: LiveDetector | null = null;
  private aspect = 16 / 9;
  private listeners = new Set<() => void>();
  private raf = 0;
  private lastFrame = performance.now();
  private closed = false;
  private startId = 0;
  private undoStack: AirString[][] = [];
  private committed: AirString[] = [];
  private recorder: Recorder | null = null;
  private media: MediaRecorder | null = null;
  private lesson: { run: LessonRun; start: number; keep: AirString[] } | null = null;
  private replay: { p: Performance; start: number; next: number; keep: AirString[]; tuning: Tuning; aspect: number } | null = null;
  private model = store.model();
  private limits: PinchLimits | null = store.limits();
  private calibration: { start: number; pinching: number[]; playing: number[] } | null = null;
  private mouse: { p: Point; down: boolean; anchor: Point | null } | null = null;
  private meter = { since: 0, frames: 0, inference: [] as number[], delay: [] as number[] };

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new Renderer(canvas);
    const options = store.options();
    this.state = {
      mode: 'idle', loading: null, strings: 0, canUndo: false, locked: false, allFingers: options?.allFingers ?? true, startWith: options?.startWith ?? 3,
      autoLight: options?.autoLight ?? true, oneHand: options?.oneHand ?? true, sensitivity: options?.sensitivity ?? 1,
      lookaheadMs: 0, showLabels: true, recording: false, playing: null, lesson: null, result: null,
      calibrating: null, calibrated: this.limits !== null, calibrationNote: '',
      finished: null, video: null, stats: null,
      tuning: store.tuning() ?? { instrument: 'guitar', scale: 'pentatonic', root: 0 },
    };
    this.instrument.setStrings(starter(this.aspect, this.state.startWith));
    this.instrument.oneHand = this.state.oneHand;
    this.commit(false);
    this.resize();
    canvas.addEventListener('pointerdown', this.onPointer);
    canvas.addEventListener('pointermove', this.onPointer);
    canvas.addEventListener('pointerup', this.onPointer);
    canvas.addEventListener('pointercancel', this.onPointer);
    this.raf = requestAnimationFrame(this.frame);
  }

  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  private set(patch: Partial<StudioState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  /** Must run from a click, because browsers block sound until then. */
  private async sound() {
    this.synth ??= new Synth();
    this.prepareNotes();
    await this.synth.resume();
    return this.synth;
  }

  async start(mode: 'camera' | 'mouse' | File) {
    const id = ++this.startId;
    this.stopSource();
    const sound = this.sound();
    if (mode === 'mouse') {
      await sound;
      this.set({ mode: 'mouse', loading: null });
      return;
    }
    let source: VideoSource | null = null;
    try {
      this.set({ mode: 'idle', loading: mode === 'camera' ? 'Waiting for the camera…' : 'Opening the video…' });
      source = mode === 'camera' ? await VideoSource.camera() : await VideoSource.file(mode);
      this.set({ loading: 'Loading hand tracking (about 20 MB the first time)…' });
      this.detector ??= await LiveDetector.create();
      this.detector.autoLight = this.state.autoLight;
      await sound;
      // The player may have left or chosen something else while this loaded.
      if (id !== this.startId || this.closed) return source.stop();
      this.source = source;
      this.aspect = source.aspect;
      this.recentre();
      this.resize();
      this.meter = { since: performance.now(), frames: 0, inference: [], delay: [] };
      source.onFrame(this.onVideo);
      this.set({ mode: source.kind, loading: null });
    } catch (e) {
      source?.stop();
      if (id === this.startId) this.set({ mode: 'idle', loading: null });
      throw e;
    }
  }

  stop() {
    this.startId++;
    this.stopRecording();
    this.stopReplay();
    this.stopLesson();
    this.stopSource();
    this.set({ mode: 'idle', loading: null, stats: null });
  }

  private stopSource() {
    this.cancelCalibration();
    this.source?.stop();
    this.source = null;
    this.hands = [];
    this.mouse = null;
    this.tracks.reset();
    this.instrument.release();
  }

  private resize() {
    const { canvas } = this.renderer;
    canvas.width = 1280;
    canvas.height = Math.round(1280 / this.aspect);
  }

  // Input ------------------------------------------------------------------

  /** A frame that arrived while another was being processed. Only the newest is kept. */
  private nextFrame: { now: number; captured: number } | null = null;
  private tracking = false;
  private lead = 30;

  private onVideo = async (now: number, captured: number) => {
    this.nextFrame = { now, captured };
    if (this.tracking) return;
    this.tracking = true;
    try {
      while (this.nextFrame && this.source) {
        const f: { now: number; captured: number } = this.nextFrame;
        this.nextFrame = null;
        await this.trackFrame(f.now, f.captured);
      }
    } finally {
      this.nextFrame = null;
      this.tracking = false;
    }
  };

  private async trackFrame(now: number, captured: number) {
    const { source, detector } = this;
    if (!source || !detector) return;
    const found = await detector.detect(source.el, this.aspect, now);
    // The player may have left while the frame was being processed.
    if (!found || this.source !== source) return;
    const raw = found.hands;
    const done = performance.now();
    // Most of the measured delay, since guessing the full distance overshoots.
    this.lead += (Math.min(90, (done - now) * 0.7) - this.lead) * 0.1;
    const options: HandOptions = { allFingers: this.state.allFingers, lookaheadMs: this.state.lookaheadMs, sensitivity: this.state.sensitivity, limits: this.limits ?? undefined, leadMs: this.lead };
    if (this.model) {
      const m = this.model;
      options.isPinch = (lm, label) => {
        const r = m.predict(handFeatures(lm, label));
        return r.confidence < 0.6 ? null : r.gesture === 'pinch';
      };
    }
    this.hands = this.tracks.update(raw, now, options);
    if (this.calibration) this.stepCalibration(raw, now);
    else if (!this.replay) this.apply(this.instrument.update(this.hands, now));

    const m = this.meter;
    m.frames++;
    m.inference.push(found.ms);
    m.delay.push(performance.now() - captured + (this.synth?.latencyMs ?? 0));
    if (done - m.since > 500) {
      this.set({
        stats: {
          fps: (m.frames * 1000) / (done - m.since), inferenceMs: median(m.inference),
          delayMs: median(m.delay), hands: this.hands.length, dark: found.light < 45,
        },
      });
      this.meter = { since: done, frames: 0, inference: [], delay: [] };
    }
  }

  // Calibration ------------------------------------------------------------

  startCalibration() {
    this.instrument.release();
    this.calibration = { start: performance.now(), pinching: [], playing: [] };
    this.set({ calibrating: { text: 'Show one hand and get ready to pinch', progress: null }, calibrationNote: '' });
  }

  cancelCalibration() {
    if (!this.calibration) return;
    this.calibration = null;
    this.set({ calibrating: null });
  }

  resetCalibration() {
    this.limits = null;
    store.saveLimits(null);
    this.set({ calibrated: false, calibrationNote: 'Back to the standard settings.' });
  }

  /** Two poses, each with time to get ready and then three seconds of recording. */
  private stepCalibration(raw: RawHand[], now: number) {
    const c = this.calibration;
    if (!c) return;
    const READY = 2000;
    const RECORD = 3000;
    const t = now - c.start;
    const second = t >= READY + RECORD;
    const at = second ? t - READY - RECORD : t;
    if (at < READY) {
      this.set({ calibrating: { text: second ? 'Now get ready to point and wave' : 'Show one hand and get ready to pinch', progress: null } });
      return;
    }
    if (at < READY + RECORD) {
      // A second, resting hand would blur the difference between the poses.
      const hands = realHands(raw);
      if (hands.length === 1) (second ? c.playing : c.pinching).push(pinchScore(hands[0]));
      this.set({
        calibrating: {
          text: second ? 'Point and wave, as if playing. Do not pinch' : 'Hold a pinch and move your hand around',
          progress: (at - READY) / RECORD,
        },
      });
      return;
    }
    this.calibration = null;
    this.instrument.release();
    const r = calibrate(c.pinching, c.playing);
    if (!r) {
      const few = Math.min(c.pinching.length, c.playing.length) < 20;
      this.set({
        calibrating: null,
        calibrationNote: few
          ? 'One hand was not clearly visible for long enough. Keep the other hand out of view, move closer, and try again.'
          : 'The two poses looked too alike, so nothing was changed. Add light, face your palm to the camera, and try again.',
      });
      return;
    }
    this.limits = r.limits;
    store.saveLimits(r.limits);
    this.set({
      calibrating: null, calibrated: true,
      calibrationNote: `Fitted to your hand. In a quick check it recognised ${Math.round(r.found * 100)}% of pinch frames and mistook ${Math.round(r.mistaken * 100)}% of the others.`,
    });
  }

  /** The mouse acts as a hand; pressing on empty space pins a second one there. */
  private onPointer = (e: PointerEvent) => {
    if (this.state.mode !== 'mouse' || this.replay) return;
    const box = this.renderer.canvas.getBoundingClientRect();
    const p = { x: ((e.clientX - box.left) / box.width) * this.aspect, y: (e.clientY - box.top) / box.height };
    const t = performance.now();
    const editing = !this.instrument.locked;
    const down = editing && e.type !== 'pointerup' && e.type !== 'pointercancel' && (e.buttons & 1) === 1;
    const pressed = down && !this.mouse?.down;
    if (e.type === 'pointerdown') this.renderer.canvas.setPointerCapture(e.pointerId);
    const cursor: HandInput = { id: -1, pinching: down, pinch: p, tips: down ? [] : [{ finger: 8, p }] };
    let anchor = down ? (this.mouse?.anchor ?? null) : null;
    if (pressed) {
      this.apply(this.instrument.update([cursor], t));
      if (!this.instrument.holding(-1)) anchor = p;
    }
    this.mouse = { p, down, anchor };
    const hands = anchor ? [cursor, { id: -2, pinching: true, pinch: anchor, tips: [] }] : [cursor];
    this.apply(this.instrument.update(hands, t));
  };

  private apply(u: Update) {
    if (u.changed) this.commit(true);
    for (const p of u.plucks) this.sounded(p);
  }

  private pitch = (s: AirString) => s.midi ?? pitchOf(dist(s.a, s.b), this.state.tuning);

  private sounded(p: Pluck) {
    const s = this.instrument.strings.find((x) => x.id === p.id);
    if (!s) return;
    const t = performance.now();
    const midi = this.pitch(s);
    const { instrument } = this.state.tuning;
    this.synth?.play(s.midi !== undefined && instrument === 'drums' ? 'guitar' : instrument, midi, p.velocity, drumOf(dist(s.a, s.b)));
    this.renderer.pluck(p, midi, t);
    this.recorder?.pluck(t, p);
    if (this.lesson) {
      const grade = this.lesson.run.hit(midi, t - this.lesson.start);
      if (grade) this.set({ lesson: { name: this.lesson.run.song.name, last: grade } });
    }
  }

  // Strings ----------------------------------------------------------------

  private commit(undoable: boolean) {
    if (undoable && !this.lesson && !this.replay) {
      this.undoStack.push(this.committed);
      if (this.undoStack.length > 50) this.undoStack.shift();
    }
    this.committed = this.instrument.strings.map((s) => ({ ...s, a: { ...s.a }, b: { ...s.b } }));
    this.recorder?.strings(performance.now(), this.committed);
    this.prepareNotes();
    this.set({ strings: this.committed.length, canUndo: this.undoStack.length > 0 });
  }

  private prepareNotes() {
    this.synth?.prepare(this.state.tuning.instrument, this.instrument.strings.map(this.pitch));
  }

  undo() {
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.instrument.setStrings(prev);
    this.commit(false);
  }

  clear() {
    this.instrument.setStrings([]);
    this.commit(true);
  }

  /** Replaces the strings with a simple set, and remembers the size for next time. */
  startWith(count: number) {
    this.set({ startWith: count });
    this.saveOptions();
    this.instrument.setStrings(starter(this.aspect, count));
    this.commit(true);
  }

  /** Cameras differ in shape, so an untouched starting set is placed again to stay centred. */
  private recentre() {
    if (this.undoStack.length || this.lesson || this.replay) return;
    this.instrument.setStrings(starter(this.aspect, this.state.startWith));
    this.commit(false);
  }

  private saveOptions() {
    const { allFingers, autoLight, oneHand, sensitivity, startWith } = this.state;
    store.saveOptions({ allFingers, autoLight, oneHand, sensitivity, startWith });
  }

  setTuning(patch: Partial<Tuning>) {
    this.set({ tuning: { ...this.state.tuning, ...patch } });
    this.recorder?.tuning(performance.now(), this.state.tuning);
    this.prepareNotes();
    if (!this.lesson && !this.replay) store.saveTuning(this.state.tuning);
  }

  setOption(patch: Partial<Pick<StudioState, 'locked' | 'allFingers' | 'autoLight' | 'oneHand' | 'sensitivity' | 'lookaheadMs' | 'showLabels'>>) {
    if (patch.locked !== undefined) {
      this.instrument.locked = patch.locked || !!this.lesson;
      this.instrument.release();
    }
    if (patch.autoLight !== undefined && this.detector) this.detector.autoLight = patch.autoLight;
    if (patch.oneHand !== undefined) {
      this.instrument.oneHand = patch.oneHand;
      this.instrument.release();
    }
    this.set(patch);
    this.saveOptions();
  }

  setVolume(v: number) {
    this.synth?.setVolume(v);
  }

  // Sessions ---------------------------------------------------------------

  startRecording(withVideo: boolean) {
    this.stopReplay();
    if (this.state.video) URL.revokeObjectURL(this.state.video.url);
    this.recorder = new Recorder(performance.now(), this.aspect, this.instrument.strings, this.state.tuning);
    if (withVideo && this.synth && typeof MediaRecorder !== 'undefined') {
      const type = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm'].find((x) =>
        MediaRecorder.isTypeSupported(x),
      );
      const picture = this.renderer.canvas.captureStream(30);
      const media = new MediaRecorder(
        new MediaStream([...picture.getTracks(), ...this.synth.stream.getAudioTracks()]),
        { mimeType: type, videoBitsPerSecond: 6_000_000 },
      );
      const parts: Blob[] = [];
      media.ondataavailable = (e) => e.data.size && parts.push(e.data);
      media.onstop = () => {
        picture.getTracks().forEach((t) => t.stop());
        if (this.closed) return;
        const blob = new Blob(parts, { type: media.mimeType });
        this.set({ video: { url: URL.createObjectURL(blob), type: media.mimeType.includes('mp4') ? 'mp4' : 'webm' } });
      };
      media.start(1000);
      this.media = media;
    }
    this.set({ recording: true, finished: null, video: null });
  }

  stopRecording() {
    if (!this.recorder) return;
    const when = new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    const finished = this.recorder.finish(performance.now(), when);
    this.recorder = null;
    this.media?.stop();
    this.media = null;
    this.set({ recording: false, finished });
  }

  async play(p: Performance) {
    this.stopRecording();
    this.stopLesson();
    this.stopReplay();
    await this.sound();
    this.replay = {
      p, start: performance.now() + 300, next: 0, keep: this.instrument.strings, tuning: this.state.tuning, aspect: this.aspect,
    };
    if (!this.source) {
      this.aspect = p.aspect;
      this.resize();
    }
    this.instrument.release();
    this.set({ playing: p.name, result: null });
  }

  stopReplay() {
    const r = this.replay;
    if (!r) return;
    this.replay = null;
    this.instrument.setStrings(r.keep);
    if (!this.source) {
      this.aspect = r.aspect;
      this.resize();
    }
    this.set({ playing: null, tuning: r.tuning });
  }

  private stepReplay(t: number) {
    const r = this.replay;
    if (!r) return;
    const at = t - r.start;
    while (r.next < r.p.events.length && r.p.events[r.next].t <= at) {
      const e = r.p.events[r.next++];
      if ('strings' in e) {
        this.instrument.setStrings(e.strings);
        this.prepareNotes();
      } else if ('tuning' in e) this.set({ tuning: e.tuning });
      else {
        const s = this.instrument.strings.find((x) => x.id === e.pluck.id);
        if (s) {
          const u = e.pluck.at;
          this.sounded({ ...e.pluck, point: { x: s.a.x + u * (s.b.x - s.a.x), y: s.a.y + u * (s.b.y - s.a.y) } });
        }
      }
    }
    if (at > r.p.duration + 1200) this.stopReplay();
  }

  startLesson(song: Song, bpm: number) {
    this.stopRecording();
    this.stopReplay();
    this.stopLesson();
    this.lesson = { run: new LessonRun(song, bpm), start: performance.now(), keep: this.instrument.strings };
    this.instrument.setStrings(lessonStrings(song, this.aspect));
    this.instrument.locked = true;
    this.prepareNotes();
    this.set({ lesson: { name: song.name, last: null }, result: null });
  }

  stopLesson() {
    if (!this.lesson) return;
    const { run, keep } = this.lesson;
    this.lesson = null;
    this.instrument.setStrings(keep);
    this.instrument.locked = this.state.locked;
    this.set({ lesson: null, result: run.done ? run.result() : null });
  }

  // Drawing ----------------------------------------------------------------

  private frame = (t: number) => {
    if (this.closed) return;
    // Hand tracking shares the graphics card, so fast screens must not take all
    // of it. The margin keeps 60 Hz screens at their full rate.
    if (t - this.lastFrame < 1000 / 60 - 4) {
      this.raf = requestAnimationFrame(this.frame);
      return;
    }
    // Browsers stop drawing hidden tabs. Pause the clock too, or every missed
    // note would sound at once on return.
    const gap = t - this.lastFrame;
    if (gap > 500) {
      if (this.replay) this.replay.start += gap;
      if (this.lesson) this.lesson.start += gap;
    }
    this.lastFrame = t;
    this.stepReplay(t);
    if (this.lesson) {
      const at = t - this.lesson.start;
      this.lesson.run.tick(at);
      if (this.lesson.run.done && at > this.lesson.run.length) this.stopLesson();
    }
    if (this.recorder?.full(t)) this.stopRecording();
    const { draft } = this.instrument;
    this.renderer.draw(
      {
        image: this.source?.el ?? null,
        strings: this.instrument.strings,
        pitch: this.pitch,
        label: this.label,
        draft,
        draftLabel: draft ? this.label({ id: 0, ...draft }) : '',
        hands: this.hands,
        showTrash: this.instrument.dragging,
        lesson: this.lesson ? { run: this.lesson.run, t: t - this.lesson.start } : null,
        showLabels: this.state.showLabels,
      },
      t,
    );
    this.raf = requestAnimationFrame(this.frame);
  };

  private label = (s: AirString) =>
    this.state.tuning.instrument === 'drums' && s.midi === undefined
      ? drumOf(dist(s.a, s.b))
      : noteName(this.pitch(s));

  dispose() {
    this.closed = true;
    this.startId++;
    cancelAnimationFrame(this.raf);
    if (this.media?.state === 'recording') this.media.stop();
    this.stopSource();
    this.detector?.close();
    void this.synth?.close();
    if (this.state.video) URL.revokeObjectURL(this.state.video.url);
    const { canvas } = this.renderer;
    for (const n of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) {
      canvas.removeEventListener(n, this.onPointer);
    }
  }
}
