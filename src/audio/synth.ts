import { frequency, type Drum, type InstrumentId } from '../engine/music';
import { pluckedString, type StringTone } from './karplus';

const TONES: Record<'guitar' | 'harp' | 'bass', StringTone & { seconds: number }> = {
  guitar: { decay: 3, brightness: 0.75, pick: 0.18, seconds: 2.6 },
  harp: { decay: 4.5, brightness: 0.4, pick: 0.45, seconds: 3.2 },
  bass: { decay: 3.5, brightness: 0.3, pick: 0.25, seconds: 2.8 },
};

export class Synth {
  readonly ctx = new AudioContext({ latencyHint: 'interactive' });
  private master = this.ctx.createGain();
  private notes = new Map<string, AudioBuffer>();
  private tap: MediaStreamAudioDestinationNode | null = null;
  private limiter = this.ctx.createDynamicsCompressor();

  constructor() {
    const { ctx } = this;
    const wet = ctx.createGain();
    const room = ctx.createConvolver();
    room.buffer = this.roomImpulse();
    wet.gain.value = 0.22;
    this.master.connect(this.limiter);
    this.master.connect(room).connect(wet).connect(this.limiter);
    this.limiter.connect(ctx.destination);
  }

  /**
   * Browsers keep sound off until the player clicks something. Waiting for that
   * would freeze the app, so carry on and try again at the next click.
   */
  async resume() {
    if (this.ctx.state === 'running') return;
    const retry = () => void this.ctx.resume();
    addEventListener('pointerdown', retry, { once: true });
    await Promise.race([this.ctx.resume(), new Promise((r) => setTimeout(r, 1000))]);
  }

  setVolume(v: number) {
    this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  /** Delay between scheduling a sound and hearing it, in ms, as the browser reports it. */
  get latencyMs() {
    return (this.ctx.baseLatency + (this.ctx.outputLatency || 0)) * 1000;
  }

  /** The mixed output, for recording. */
  get stream(): MediaStream {
    if (!this.tap) {
      this.tap = this.ctx.createMediaStreamDestination();
      this.limiter.connect(this.tap);
    }
    return this.tap.stream;
  }

  /** Renders notes ahead of time, so the first pluck is not late. */
  prepare(instrument: InstrumentId, midis: number[]) {
    if (instrument === 'bells' || instrument === 'drums') return;
    for (const m of midis) this.stringBuffer(instrument, m);
  }

  play(instrument: InstrumentId, midi: number, velocity: number, drum: Drum) {
    if (instrument === 'drums') this.drum(drum, velocity);
    else if (instrument === 'bells') this.bell(midi, velocity);
    else {
      const src = this.ctx.createBufferSource();
      src.buffer = this.stringBuffer(instrument, midi);
      src.connect(this.level(velocity * 0.7));
      src.start();
    }
  }

  close() {
    return this.ctx.close();
  }

  private level(v: number) {
    const g = this.ctx.createGain();
    g.gain.value = v;
    g.connect(this.master);
    return g;
  }

  private stringBuffer(instrument: 'guitar' | 'harp' | 'bass', midi: number) {
    const key = `${instrument}:${midi}`;
    let b = this.notes.get(key);
    if (!b) {
      const tone = TONES[instrument];
      const data = pluckedString(frequency(midi), this.ctx.sampleRate, tone.seconds, tone);
      b = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate);
      b.copyToChannel(data, 0);
      this.notes.set(key, b);
    }
    return b;
  }

  private bell(midi: number, velocity: number) {
    const now = this.ctx.currentTime;
    // Slightly inharmonic overtones are what make a bell sound like metal.
    for (const [ratio, gain, decay] of [[1, 0.5, 2.4], [2.76, 0.22, 1.2], [5.4, 0.1, 0.5]]) {
      const osc = this.ctx.createOscillator();
      const g = this.level(0);
      osc.frequency.value = frequency(midi) * ratio;
      g.gain.setValueAtTime(gain * velocity, now);
      g.gain.exponentialRampToValueAtTime(1e-4, now + decay);
      osc.connect(g);
      osc.start(now);
      osc.stop(now + decay);
    }
  }

  private drum(kind: Drum, velocity: number) {
    const now = this.ctx.currentTime;
    if (kind !== 'hat') {
      const osc = this.ctx.createOscillator();
      const g = this.level(0);
      const [from, to, len] = kind === 'kick' ? [150, 45, 0.35] : [240, 160, 0.14];
      osc.frequency.setValueAtTime(from, now);
      osc.frequency.exponentialRampToValueAtTime(to, now + len * 0.4);
      g.gain.setValueAtTime(velocity * (kind === 'kick' ? 1 : 0.45), now);
      g.gain.exponentialRampToValueAtTime(1e-4, now + len);
      osc.connect(g);
      osc.start(now);
      osc.stop(now + len);
    }
    if (kind !== 'kick') {
      const len = kind === 'snare' ? 0.18 : 0.07;
      const noise = this.ctx.createBufferSource();
      const buf = this.ctx.createBuffer(1, Math.ceil(this.ctx.sampleRate * len), this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      noise.buffer = buf;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = kind === 'snare' ? 1500 : 7000;
      const g = this.level(0);
      g.gain.setValueAtTime(velocity * 0.5, now);
      g.gain.exponentialRampToValueAtTime(1e-4, now + len);
      noise.connect(hp).connect(g);
      noise.start(now);
    }
  }

  private roomImpulse() {
    const { sampleRate } = this.ctx;
    const b = this.ctx.createBuffer(2, Math.floor(sampleRate * 1.3), sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3.5;
    }
    return b;
  }
}
