import { TRASH, type AirString, type Pluck } from '../engine/instrument';
import type { LessonRun } from '../session/lesson';
import { BONES, type Point } from '../vision/types';
import { Wave } from './wave';

interface Spark {
  x: number; y: number; vx: number; vy: number; born: number; life: number; hue: number;
}

export interface Scene {
  image: CanvasImageSource | null;
  strings: AirString[];
  pitch: (s: AirString) => number;
  label: (s: AirString) => string;
  draft: { a: Point; b: Point } | null;
  draftLabel: string;
  hands: { id: number; landmarks: Point[]; pinching: boolean; pinch: Point; tips: { finger: number }[] }[];
  showTrash: boolean;
  lesson: { run: LessonRun; t: number } | null;
  showLabels: boolean;
}

interface ShownString {
  a: Point;
  b: Point;
  wave: Wave;
  /** Recent shapes, newest first, drawn as fading echoes. */
  echoes: Float32Array[];
  echoAt: number;
  heat: number;
}

interface ShownHand {
  landmarks: Point[];
  pinch: Point;
  pinching: boolean;
  playing: number[];
  seen: number;
}

const HAND_FADE_MS = 160;
const ECHOES = 6;

/** Moves `from` towards `to`. `rate` is how much of the gap closes, 0..1. */
const glide = (from: Point, to: Point, rate: number): Point => ({
  x: from.x + (to.x - from.x) * rate,
  y: from.y + (to.y - from.y) * rate,
});

export const hueOf = (midi: number) => (((midi % 12) + 12) % 12) * 30 + 18;

export class Renderer {
  private shown = new Map<number, ShownString>();
  private shownHands = new Map<number, ShownHand>();
  private shownDraft: { a: Point; b: Point } | null = null;
  private sparks: Spark[] = [];
  private last = 0;
  private ctx: CanvasRenderingContext2D;
  private calm = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  pluck(p: Pluck, midi: number, t: number) {
    const s = this.shown.get(p.id);
    if (s) {
      s.wave.pluck(p.at, (this.calm.matches ? 0.008 : 0.03) * (0.5 + p.velocity));
      s.heat = Math.min(1.3, s.heat + 0.5 + p.velocity * 0.6);
    }
    this.burst(p.point, hueOf(midi), Math.round(14 + p.velocity * 34), 0.5 + p.velocity, t);
  }

  private burst(at: Point, hue: number, count: number, force: number, t: number) {
    if (this.calm.matches) return;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = (0.05 + Math.random() ** 2 * 0.6) * force;
      this.sparks.push({
        x: at.x, y: at.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 0.12,
        born: t, life: 400 + Math.random() * 900, hue,
      });
    }
    if (this.sparks.length > 700) this.sparks.splice(0, this.sparks.length - 700);
  }

  draw(s: Scene, t: number) {
    const { ctx, canvas } = this;
    const H = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#15100e';
    ctx.fillRect(0, 0, canvas.width, H);
    if (s.image) {
      ctx.save();
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(s.image, 0, 0, canvas.width, H);
      ctx.restore();
      ctx.fillStyle = 'rgba(16, 10, 8, 0.45)';
      ctx.fillRect(0, 0, canvas.width, H);
    }
    // From here on, one unit is the height of the stage.
    ctx.scale(H, H);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const dt = Math.min(0.05, Math.max(0, (t - this.last) / 1000));
    // Camera frames arrive 15 to 30 times a second. Gliding between them makes
    // everything move at the screen's own rate.
    const rate = 1 - Math.exp(-dt / 0.035);

    if (s.showTrash) this.trash();
    this.hands(s.hands, rate, t);
    this.updateStrings(s.strings, rate, dt, t);
    for (const str of s.strings) this.string(str, s, dt, t);
    this.draft(s, rate, dt, t);
    if (s.lesson) this.lesson(s, s.lesson);
    this.drawSparks(t);
    this.last = t;
  }

  private updateStrings(strings: AirString[], rate: number, dt: number, t: number) {
    const live = new Set(strings.map((s) => s.id));
    for (const id of this.shown.keys()) if (!live.has(id)) this.shown.delete(id);
    for (const s of strings) {
      let v = this.shown.get(s.id);
      if (!v) {
        // A finished draft becomes a string without jumping.
        const d = this.shownDraft;
        const near = d && Math.hypot(d.a.x - s.a.x, d.a.y - s.a.y) + Math.hypot(d.b.x - s.b.x, d.b.y - s.b.y) < 0.4;
        v = { a: { ...(near ? d.a : s.a) }, b: { ...(near ? d.b : s.b) }, wave: new Wave(), echoes: [], echoAt: 0, heat: 0 };
        if (near) {
          v.heat = 1;
          v.wave.pluck(0.5, 0.012);
          this.shownDraft = null;
        }
        this.shown.set(s.id, v);
      }
      v.a = glide(v.a, s.a, rate);
      v.b = glide(v.b, s.b, rate);
      v.wave.step(dt);
      v.heat *= Math.exp(-dt * 1.5);
      if (v.wave.energy === 0) v.echoes.length = 0;
      else if (t - v.echoAt > 28) {
        v.echoAt = t;
        v.echoes.unshift(v.wave.y.slice());
        if (v.echoes.length > ECHOES) v.echoes.pop();
      }
    }
  }

  private shape(a: Point, b: Point, wave: Float32Array): Point[] {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    return Array.from(wave, (off, i) => {
      const u = i / (wave.length - 1);
      return { x: a.x + dx * u - (dy / len) * off, y: a.y + dy * u + (dx / len) * off };
    });
  }

  private string(s: AirString, scene: Scene, dt: number, t: number) {
    const v = this.shown.get(s.id)!;
    const { ctx } = this;
    const hue = hueOf(scene.pitch(s));
    const moving = v.wave.energy > 0;
    const points = moving ? this.shape(v.a, v.b, v.wave.y) : [v.a, v.b];
    const heat = Math.min(1, v.heat);
    // A slow shimmer keeps resting strings alive.
    const breath = this.calm.matches ? 0.5 : 0.5 + 0.5 * Math.sin(t / 620 + s.id * 1.7);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // Several faint layers fade out softly; one wide stroke would show its edge.
    for (const w of [1, 0.72, 0.48]) {
      this.line(points, `hsla(${hue}, 100%, 55%, ${0.03 + 0.012 * breath + 0.035 * heat})`, (0.055 + 0.03 * heat) * w);
    }
    this.line(points, `hsla(${hue}, 100%, 58%, ${0.2 + 0.06 * breath + 0.3 * heat})`, 0.016 + 0.01 * heat);
    v.echoes.forEach((e, i) => {
      const fade = 1 - i / ECHOES;
      this.line(this.shape(v.a, v.b, e), `hsla(${hue}, 95%, 72%, ${0.4 * fade})`, 0.0018);
    });
    this.line(points, `hsla(${hue}, 100%, 70%, ${0.55 + 0.4 * heat})`, 0.0065 + 0.003 * heat);
    if (!this.calm.matches) this.glints(v, s.id, hue, t);
    ctx.restore();

    this.line(points, `hsl(${hue}, 100%, ${93 + 5 * heat}%)`, 0.0028 + 0.0012 * heat);
    this.frets(v.a, v.b);
    this.anchor(v.a);
    this.anchor(v.b);
    this.shed(points, hue, heat, dt, t);
    if (scene.showLabels) {
      const top = v.a.y < v.b.y ? v.a : v.b;
      this.text(scene.label(s), top.x, top.y - 0.03, 0.026);
    }
  }

  /** Bright beads of light that run along the string. */
  private glints(v: ShownString, id: number, hue: number, t: number) {
    const { ctx } = this;
    for (let k = 0; k < 2; k++) {
      const u = (t / (3600 + 900 * k) + id * 0.37 + k * 0.5) % 1;
      const i = u * (Wave.N - 1);
      const off = v.wave.y[Math.round(i)];
      const len = Math.hypot(v.b.x - v.a.x, v.b.y - v.a.y) || 1;
      const x = v.a.x + (v.b.x - v.a.x) * u - ((v.b.y - v.a.y) / len) * off;
      const y = v.a.y + (v.b.y - v.a.y) * u + ((v.b.x - v.a.x) / len) * off;
      const fade = Math.sin(Math.PI * u);
      const g = ctx.createRadialGradient(x, y, 0, x, y, 0.024);
      g.addColorStop(0, `hsla(${hue}, 100%, 92%, ${0.85 * fade})`);
      g.addColorStop(0.25, `hsla(${hue}, 100%, 70%, ${0.4 * fade})`);
      g.addColorStop(1, `hsla(${hue}, 100%, 60%, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, 0.024, 0, 7);
      ctx.fill();
    }
  }

  /** Sparks fall from the string: a few at rest, a shower while it rings. */
  private shed(points: Point[], hue: number, heat: number, dt: number, t: number) {
    if (this.calm.matches || Math.random() > dt * (1.6 + 70 * heat * heat)) return;
    const u = Math.random() * (points.length - 1);
    const i = Math.min(points.length - 2, Math.floor(u));
    this.burst(glide(points[i], points[i + 1], u - i), hue, 1 + Math.round(heat * 2), 0.25 + 0.4 * heat, t);
  }

  private frets(a: Point, b: Point) {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.05) return;
    const nx = -(b.y - a.y) / len;
    const ny = (b.x - a.x) / len;
    const { ctx } = this;
    ctx.strokeStyle = 'rgba(255, 250, 235, 0.5)';
    ctx.lineWidth = 0.0018;
    ctx.beginPath();
    // Spaced like guitar frets: each one is a semitone higher.
    for (let n = 1; n <= 12; n++) {
      const u = 1 - 2 ** (-n / 12);
      const x = a.x + (b.x - a.x) * u;
      const y = a.y + (b.y - a.y) * u;
      const size = n === 12 ? 0.017 : 0.01;
      ctx.moveTo(x + nx * 0.006, y + ny * 0.006);
      ctx.lineTo(x + nx * (0.006 + size), y + ny * (0.006 + size));
    }
    ctx.stroke();
  }

  private anchor(p: Point) {
    const { ctx } = this;
    ctx.strokeStyle = '#fffaf0';
    ctx.lineWidth = 0.0028;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 0.007, 0, 7);
    ctx.moveTo(p.x, p.y - 0.018);
    ctx.lineTo(p.x, p.y + 0.018);
    ctx.stroke();
  }

  private draft(s: Scene, rate: number, dt: number, t: number) {
    if (!s.draft) {
      this.shownDraft = null;
      return;
    }
    const prev = this.shownDraft;
    const d = prev ? { a: glide(prev.a, s.draft.a, rate), b: glide(prev.b, s.draft.b, rate) } : { a: { ...s.draft.a }, b: { ...s.draft.b } };
    this.shownDraft = d;
    const { ctx } = this;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    this.line([d.a, d.b], 'rgba(255, 190, 90, 0.22)', 0.03);
    ctx.restore();
    ctx.setLineDash([0.012, 0.012]);
    ctx.lineDashOffset = -t / 9000;
    this.line([d.a, d.b], '#fffaf0', 0.0038);
    ctx.setLineDash([]);
    this.anchor(d.a);
    this.anchor(d.b);
    if (Math.random() < dt * 30) this.burst(Math.random() < 0.5 ? d.a : d.b, 40, 2, 0.35, t);
    if (Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) > 0.1) {
      this.text(s.draftLabel, (d.a.x + d.b.x) / 2, (d.a.y + d.b.y) / 2 - 0.03, 0.036);
    }
  }

  private hands(hands: Scene['hands'], rate: number, t: number) {
    for (const h of hands) {
      const v = this.shownHands.get(h.id);
      if (!v) this.shownHands.set(h.id, { landmarks: h.landmarks, pinch: h.pinch, pinching: h.pinching, playing: h.tips.map((x) => x.finger), seen: t });
      else {
        v.landmarks = v.landmarks.map((p, i) => glide(p, h.landmarks[i], rate));
        v.pinch = glide(v.pinch, h.pinch, rate);
        v.pinching = h.pinching;
        v.playing = h.tips.map((x) => x.finger);
        v.seen = t;
      }
    }
    // A hand missed for a frame or two fades instead of blinking.
    for (const [id, v] of this.shownHands) {
      const left = 1 - (t - v.seen) / HAND_FADE_MS;
      if (left <= 0) this.shownHands.delete(id);
      else this.hand(v, left);
    }
  }

  private hand(h: ShownHand, alpha: number) {
    const { ctx } = this;
    const lm = h.landmarks;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = '#1fd12b';
    ctx.lineWidth = 0.0045;
    ctx.beginPath();
    for (const [a, b] of BONES) {
      ctx.moveTo(lm[a].x, lm[a].y);
      ctx.lineTo(lm[b].x, lm[b].y);
    }
    ctx.stroke();
    ctx.fillStyle = '#d3121b';
    ctx.beginPath();
    for (const p of lm) {
      ctx.moveTo(p.x + 0.0075, p.y);
      ctx.arc(p.x, p.y, 0.0075, 0, 7);
    }
    ctx.fill();
    // White rings mark the fingers that can play; an orange one marks a pinch.
    ctx.strokeStyle = h.pinching ? '#ffa62b' : '#ffffff';
    ctx.lineWidth = 0.0032;
    ctx.beginPath();
    for (const p of h.pinching ? [h.pinch] : h.playing.map((i) => lm[i])) {
      ctx.moveTo(p.x + 0.012, p.y);
      ctx.arc(p.x, p.y, 0.012, 0, 7);
    }
    ctx.stroke();
    if (h.pinching) {
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(h.pinch.x, h.pinch.y, 0, h.pinch.x, h.pinch.y, 0.05);
      g.addColorStop(0, 'rgba(255, 200, 110, 0.9)');
      g.addColorStop(1, 'rgba(255, 140, 30, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(h.pinch.x, h.pinch.y, 0.05, 0, 7);
      ctx.fill();
    }
    ctx.restore();
  }

  private trash() {
    const { ctx } = this;
    ctx.strokeStyle = '#ff7a66';
    ctx.lineWidth = 0.003;
    ctx.fillStyle = 'rgba(255, 90, 70, 0.18)';
    ctx.beginPath();
    ctx.arc(TRASH.x, TRASH.y, TRASH.r - 0.01, 0, 7);
    ctx.fill();
    ctx.stroke();
    this.text('Drop to', TRASH.x, TRASH.y - 0.004, 0.026);
    this.text('delete', TRASH.x, TRASH.y + 0.026, 0.026);
  }

  private lesson(s: Scene, { run, t }: { run: LessonRun; t: number }) {
    const { ctx } = this;
    const LEAD = 2400;
    const HIT = 0.42;
    const x = new Map(s.strings.map((g) => [g.midi, g.a.x]));
    const xs = [...x.values()];
    ctx.setLineDash([0.008, 0.012]);
    this.line([{ x: Math.min(...xs) - 0.06, y: HIT }, { x: Math.max(...xs) + 0.06, y: HIT }], 'rgba(255,244,220,.6)', 0.003);
    ctx.setLineDash([]);
    for (const n of run.targets) {
      const until = n.due - t;
      const nx = x.get(n.midi);
      if (nx === undefined || until > LEAD || until < -500) continue;
      if (n.grade && n.grade !== 'missed') continue;
      ctx.globalAlpha = n.grade ? 0.25 : 1;
      ctx.fillStyle = `hsl(${hueOf(n.midi)}, 90%, 66%)`;
      ctx.strokeStyle = '#fff4dc';
      ctx.lineWidth = 0.003;
      ctx.beginPath();
      ctx.arc(nx, HIT - (until / LEAD) * HIT, 0.022, 0, 7);
      ctx.fill();
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    const beat = 60_000 / run.bpm;
    const count = Math.ceil((run.targets[0].due - t) / beat);
    if (count > 0) this.text(String(count), this.canvas.width / this.canvas.height / 2, 0.2, 0.14);
  }

  private drawSparks(t: number) {
    const { ctx } = this;
    const dt = Math.min(0.05, Math.max(0, (t - this.last) / 1000));
    this.sparks = this.sparks.filter((p) => t - p.born < p.life);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.sparks) {
      p.vy += 0.75 * dt;
      p.vx *= 1 - 0.9 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const left = 1 - (t - p.born) / p.life;
      const speed = Math.hypot(p.vx, p.vy) || 1;
      const len = Math.min(0.022, 0.006 + speed * 0.028);
      const tail = { x: p.x - (p.vx / speed) * len, y: p.y - (p.vy / speed) * len };
      this.line([p, tail], `hsla(${p.hue}, 100%, 60%, ${0.35 * left})`, 0.009);
      this.line([p, tail], `hsla(${p.hue}, 100%, ${72 + 25 * left}%, ${Math.min(1, left * 1.6)})`, 0.0032);
    }
    ctx.restore();
  }

  private line(p: Point[], color: string, width: number) {
    const { ctx } = this;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(p[0].x, p[0].y);
    for (let i = 1; i < p.length; i++) ctx.lineTo(p[i].x, p[i].y);
    ctx.stroke();
  }

  private text(s: string, x: number, y: number, size: number) {
    const { ctx } = this;
    // Browsers handle sub-pixel font sizes badly, so draw text in pixels.
    const H = this.canvas.height;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.font = `600 ${size * H}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = size * H * 0.18;
    ctx.strokeStyle = 'rgba(16, 10, 8, 0.8)';
    ctx.strokeText(s, x * H, y * H);
    ctx.fillStyle = '#fff4dc';
    ctx.fillText(s, x * H, y * H);
    ctx.restore();
  }
}
