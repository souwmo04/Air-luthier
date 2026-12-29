import { TRASH, type AirString, type Pluck } from '../engine/instrument';
import type { LessonRun } from '../session/lesson';
import { BONES, FINGER_TIPS, THUMB_TIP, type Point } from '../vision/types';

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
  hands: { landmarks: Point[]; pinching: boolean; pinch: Point }[];
  showTrash: boolean;
  lesson: { run: LessonRun; t: number } | null;
  showLabels: boolean;
}

export const hueOf = (midi: number) => (((midi % 12) + 12) % 12) * 30 + 18;

export class Renderer {
  private energy = new Map<number, { t: number; amp: number; at: number }>();
  private sparks: Spark[] = [];
  private last = 0;
  private ctx: CanvasRenderingContext2D;
  private calm = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  pluck(p: Pluck, midi: number, t: number) {
    this.energy.set(p.id, { t, amp: p.velocity, at: p.at });
    if (this.calm.matches) return;
    const n = Math.round(10 + p.velocity * 26);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = (0.08 + Math.random() * 0.5) * (0.5 + p.velocity);
      this.sparks.push({
        x: p.point.x, y: p.point.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 0.15,
        born: t, life: 350 + Math.random() * 600, hue: hueOf(midi),
      });
    }
    if (this.sparks.length > 500) this.sparks.splice(0, this.sparks.length - 500);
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

    if (s.showTrash) this.trash();
    for (const h of s.hands) this.hand(h);
    for (const str of s.strings) this.string(str, s, t);
    if (s.draft) {
      ctx.setLineDash([0.012, 0.014]);
      this.line([s.draft.a, s.draft.b], '#fff4dc', 0.004);
      ctx.setLineDash([]);
      this.text(s.draftLabel, (s.draft.a.x + s.draft.b.x) / 2, (s.draft.a.y + s.draft.b.y) / 2 - 0.03, 0.036);
    }
    for (const h of s.hands) if (h.pinching) this.pinchRing(h.pinch);
    if (s.lesson) this.lesson(s, s.lesson);
    this.drawSparks(t);
    this.last = t;
  }

  private string(s: AirString, scene: Scene, t: number) {
    const { ctx } = this;
    const midi = scene.pitch(s);
    const hue = hueOf(midi);
    const e = this.energy.get(s.id);
    const age = e ? (t - e.t) / 1000 : 9;
    const live = e ? e.amp * Math.exp(-age * 2.6) : 0;
    const dx = s.b.x - s.a.x;
    const dy = s.b.y - s.a.y;
    const len = Math.hypot(dx, dy) || 1;
    const points: Point[] = [];
    const steps = live > 0.01 ? 36 : 1;
    const swing = this.calm.matches ? 0.008 : 0.034;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      let off = 0;
      if (live > 0.01 && e) {
        // Overtones depend on where the string was plucked and fade first.
        for (let m = 1; m <= 4; m++) {
          off +=
            (Math.sin(m * Math.PI * e.at) / m) * Math.sin(m * Math.PI * u) *
            Math.cos(2 * Math.PI * 7 * m * age) * Math.exp(-age * (m - 1) * 1.5);
        }
        off *= live * swing;
      }
      points.push({ x: s.a.x + dx * u - (dy / len) * off, y: s.a.y + dy * u + (dx / len) * off });
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    if (live > 0.01) {
      this.line(points, `hsla(${hue}, 95%, 55%, ${0.16 * live + 0.03})`, 0.05);
      this.line(points, `hsla(${hue}, 95%, 60%, ${0.45 * live})`, 0.018);
    }
    this.line(points, `hsla(${hue}, 80%, 60%, 0.3)`, 0.011);
    ctx.restore();
    this.line(points, `hsl(${hue}, 85%, ${74 + 20 * live}%)`, 0.0035 + 0.002 * live);
    for (const p of [s.a, s.b]) {
      ctx.fillStyle = `hsl(${hue}, 70%, 82%)`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 0.008, 0, 7);
      ctx.fill();
    }
    if (scene.showLabels) {
      const top = s.a.y < s.b.y ? s.a : s.b;
      this.text(scene.label(s), top.x, top.y - 0.022, 0.026);
    }
  }

  private hand(h: Scene['hands'][number]) {
    const { ctx } = this;
    const lm = h.landmarks;
    ctx.strokeStyle = 'rgba(255, 236, 205, 0.4)';
    ctx.lineWidth = 0.003;
    ctx.beginPath();
    for (const [a, b] of BONES) {
      ctx.moveTo(lm[a].x, lm[a].y);
      ctx.lineTo(lm[b].x, lm[b].y);
    }
    ctx.stroke();
    for (const i of [THUMB_TIP, ...FINGER_TIPS]) {
      const main = i === THUMB_TIP || i === FINGER_TIPS[0];
      ctx.fillStyle = main ? (h.pinching ? '#ffb13d' : '#fff4dc') : 'rgba(255, 236, 205, 0.5)';
      ctx.beginPath();
      ctx.arc(lm[i].x, lm[i].y, main ? 0.009 : 0.005, 0, 7);
      ctx.fill();
    }
  }

  /** Shows that a pinch was recognised, and exactly where. */
  private pinchRing(p: Point) {
    const { ctx } = this;
    ctx.strokeStyle = '#ffb13d';
    ctx.lineWidth = 0.004;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 0.024, 0, 7);
    ctx.stroke();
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
    const dt = Math.min(0.05, (t - this.last) / 1000);
    this.sparks = this.sparks.filter((p) => t - p.born < p.life);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.sparks) {
      p.vy += 0.7 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const left = 1 - (t - p.born) / p.life;
      this.line([p, { x: p.x - p.vx * 0.02, y: p.y - p.vy * 0.02 }], `hsla(${p.hue}, 95%, 78%, ${left})`, 0.0035 * left);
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
