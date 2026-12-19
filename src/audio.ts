/// <reference types="vite/client" />
// All sound is synthesised with the Web Audio API; there are no audio files.
import SamplesWorker from './samples.worker?worker&inline';
import { courtRate } from './courtSound';
import { SPLIT_TIME } from './sim/motion';
import type { Idx, PlayerState } from './sim/sim';

export class Sound {
  private strikes: AudioBuffer[] = [];
  private shoes: AudioBuffer[] = [];
  private lastStrike = -1;
  private lastShoe = -1;
  private feet = [0, 1].map(() => ({ stride: 0, split: 0, next: 0 }));
  private nextChirp = 0;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  volume = 0.8;
  voice = true;
  private voicePick: SpeechSynthesisVoice | null = null;

  /** Must be called from a user gesture (browsers block audio until then). */
  unlock(): void {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      const comp = this.ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(this.ctx.destination);
      const ctx = this.ctx;
      const worker = new SamplesWorker();
      worker.onmessage = ({ data }) => {
        const buffer = (samples: Float32Array, rate = courtRate) => {
          const b = ctx.createBuffer(1, samples.length, rate);
          b.getChannelData(0).set(samples);
          return b;
        };
        this.strikes = data.strikes.map((samples: Float32Array) => buffer(samples));
        this.shoes = data.shoes.map((samples: Float32Array) => buffer(samples));
        this.noise = buffer(data.noise, ctx.sampleRate);
        worker.terminate();
      };
      worker.postMessage(ctx.sampleRate);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  /** Sound is actually coming out (the browser has allowed it). */
  running(): boolean {
    return !!this.ctx && this.ctx.state === 'running';
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  private tone(freq: number, dur: number, gain: number, type: OscillatorType = 'sine', slideTo?: number): void {
    if (!this.ctx || !this.master || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.onended = () => { o.disconnect(); g.disconnect(); };
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private burst(dur: number, gain: number, freq: number, q: number, type: BiquadFilterType = 'bandpass', attack = 0): void {
    if (!this.ctx || !this.master || !this.noise || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(attack ? 0 : gain, t);
    if (attack) g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.onended = () => { s.disconnect(); f.disconnect(); g.disconnect(); };
    s.connect(f).connect(g).connect(this.master);
    s.start(t, Math.random() * 0.5, dur + 0.05);
  }

  private play(buffer: AudioBuffer, gain: number, rate: number, delay = 0): void {
    if (!this.ctx || !this.master || this.ctx.state !== 'running' || this.volume <= 0 || gain < 0.001) return;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const level = this.ctx.createGain();
    level.gain.value = gain;
    source.onended = () => { source.disconnect(); level.disconnect(); };
    source.connect(level).connect(this.master);
    source.start(this.ctx.currentTime + delay);
  }

  hit(speed: number): void {
    if (!this.strikes.length) return;
    // Equal-power crossfade from touch shots to the sharp drive layer.
    const k = Math.min(1, Math.max(0, (speed - 8) / 29));
    const angle = k * k * (3 - 2 * k) * Math.PI / 2;
    const gain = 0.29 + k * 0.61;
    const rate = 0.91 + k * 0.1 + Math.random() * 0.08;
    this.lastStrike = (this.lastStrike + 1 + Math.floor(Math.random() * 2)) % 3;
    this.play(this.strikes[this.lastStrike], gain * Math.cos(angle), rate);
    this.play(this.strikes[3 + this.lastStrike], gain * Math.sin(angle), rate);
  }

  /** Ball on a plaster wall: a hollow thock. */
  wall(speed: number): void {
    const k = Math.min(1, speed / 30);
    this.tone(225 + k * 55, 0.11, 0.045 + k * 0.11, 'sine', 126);
    this.burst(0.105, 0.085 + k * 0.24, 810, 1.1);
    this.burst(0.056, 0.035 + k * 0.12, 2250, 1.5);
  }

  floor(speed: number): void {
    const k = Math.min(1, speed / 10);
    this.tone(140, 0.105, 0.045 + k * 0.11, 'sine', 78);
    this.burst(0.078, 0.045 + k * 0.13, 620, 0.8);
  }

  /** The tin: a loud metallic rattle nobody mistakes for a good shot. */
  tin(): void {
    for (const [f, g, d] of [[523, 0.3, 0.5], [811, 0.22, 0.4], [1307, 0.18, 0.3], [2093, 0.1, 0.22]] as const) this.tone(f, d, g, 'square', f * 0.97);
    this.burst(0.18, 0.5, 3200, 2);
  }

  body(): void {
    this.tone(110, 0.12, 0.5, 'sine', 60);
    this.burst(0.06, 0.2, 300, 0.6, 'lowpass');
  }

  /** Trigger on planted feet, including remote strides, without sending extra events. */
  footwork(i: Idx, p: PlayerState): void {
    const foot = this.feet[i];
    const phase = p.stride ?? 0;
    const plant = p.shuffling ? 0 : 0.23;
    // Compare support legs across the cycle wrap, including backward steps.
    const step = ((phase + 1 - plant) % 1 < 0.5) !== ((foot.stride + 1 - plant) % 1 < 0.5);
    const landing = foot.split > SPLIT_TIME * 0.52 && p.split <= SPLIT_TIME * 0.52;
    foot.stride = phase;
    foot.split = p.split;
    const speed = Math.hypot(p.vx, p.vz);
    if (p.lunge || p.brake > 0) return;
    if (landing && speed < 1.7) this.squeak(i, 0.52);
    else if (step && speed > 1.15 && Math.random() < (p.shuffling ? 0.56 : 0.33)) {
      this.squeak(i, Math.min(0.77, 0.32 + 0.09 * speed));
    }
  }

  squeak(i: Idx, strength = 1): void {
    if (!this.ctx || !this.shoes.length) return;
    const t = this.ctx.currentTime, foot = this.feet[i];
    // Keep both players from stacking chirps. Cuts and lunges get first
    // access after a short gap, even during a rapid shuffle.
    const gap = strength < 1 ? 0.1 : 0;
    if (t < foot.next + gap || t < this.nextChirp + gap) return;
    const pair = strength === 1 && Math.random() < 0.33;
    foot.next = t + (pair ? 0.42 : 0.31);
    this.nextChirp = t + (pair ? 0.32 : 0.17);
    this.lastShoe = (this.lastShoe + 1 + Math.floor(Math.random() * 5)) % this.shoes.length;
    const gain = (0.07 + Math.random() * 0.045) * strength;
    this.play(this.shoes[this.lastShoe], gain, 0.91 + 0.17 * Math.random());
    if (pair) this.play(this.shoes[(this.lastShoe + 1) % 3], gain * 0.69, 1.02, 0.089 + Math.random() * 0.055);
  }

  swish(): void {
    this.burst(0.11, 0.035, 1750, 0.75, 'bandpass', 0.04);
  }

  applause(seconds: number): void {
    if (!this.ctx) return;
    const n = Math.floor(seconds * 55);
    for (let i = 0; i < n; i++) {
      const when = (i / n) * seconds * 1000 + Math.random() * 40;
      const env = Math.sin((Math.PI * i) / n);
      window.setTimeout(() => this.burst(0.02, 0.08 * env + 0.01, 1400 + Math.random() * 1800, 1.5), when);
    }
  }

  click(): void {
    this.tone(660, 0.04, 0.08, 'triangle');
  }

  /** The Marker's calls, spoken (Appendix 2 of the rules). */
  say(text: string): void {
    if (!this.voice || !('speechSynthesis' in window) || this.volume <= 0) return;
    try {
      if (!this.voicePick) {
        const vs = speechSynthesis.getVoices();
        this.voicePick = vs.find((v) => /en-GB/i.test(v.lang)) ?? vs.find((v) => /^en/i.test(v.lang)) ?? null;
      }
      const u = new SpeechSynthesisUtterance(text.replace(/–/g, ' ').replace(/-all/g, ' all'));
      if (this.voicePick) u.voice = this.voicePick;
      u.rate = 1.12;
      u.volume = Math.min(1, this.volume);
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    } catch {
      /* speech is optional */
    }
  }

  hush(): void {
    try {
      if ('speechSynthesis' in window) speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
  }
}
