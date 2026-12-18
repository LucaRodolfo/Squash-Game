// All sound is synthesised with the Web Audio API; there are no audio files.
export class Sound {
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
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, len);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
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
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private burst(dur: number, gain: number, freq: number, q: number, type: BiquadFilterType = 'bandpass'): void {
    if (!this.ctx || !this.master || !this.noise || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, Math.random() * 0.5, dur + 0.05);
  }

  /** Racket on ball: a sharp pop, brighter and louder for harder shots. */
  hit(speed: number): void {
    const k = Math.min(1, speed / 38);
    this.burst(0.05, 0.35 + k * 0.5, 1800 + k * 1600, 1.2);
    this.tone(260 + k * 160, 0.07, 0.25 + k * 0.3, 'triangle', 120);
  }

  /** Ball on a plaster wall: a hollow thock. */
  wall(speed: number): void {
    const k = Math.min(1, speed / 30);
    this.tone(150 + k * 50, 0.09, 0.3 + k * 0.5, 'sine', 70);
    this.burst(0.04, 0.12 + k * 0.3, 700, 0.8);
  }

  floor(speed: number): void {
    const k = Math.min(1, speed / 10);
    this.tone(95, 0.07, 0.2 + k * 0.4, 'sine', 55);
    this.burst(0.03, 0.05 + k * 0.12, 400, 0.7);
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

  squeak(): void {
    this.tone(2100 + Math.random() * 700, 0.07, 0.035, 'sawtooth', 2900 + Math.random() * 500);
  }

  swish(): void {
    this.burst(0.11, 0.1, 2400, 0.9, 'highpass');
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
