// Original mono effects. Synthesize a small shared palette once per audio
// context so a rally only needs source and gain nodes on the audio thread.
export const courtRate = 32000;
const tau = Math.PI * 2;
const frames = (seconds: number) => Math.round(seconds * courtRate);
const noise = () => Math.random() * 2 - 1;

// A damped resonator excited by friction or by an impulse from the strings.
// Normalize energy so changing the width doesn't change the mix.
function band(out: Float32Array, hz: number, width: number, level: number, decay: number) {
  const r = Math.exp(-Math.PI * width / courtRate);
  const w = tau * hz / courtRate, a = 2 * r * Math.cos(w), b = r * r;
  let gain = level * Math.sqrt(6 * (1 - b)) * Math.sin(w);
  const fall = Math.exp(-1 / (decay * courtRate));
  let y = 0, prev = 0;
  for (let i = 0; i < out.length; i++) {
    const next = noise() + a * y - b * prev;
    prev = y;
    y = next;
    out[i] += gain * next;
    gain *= fall;
  }
}

function finish(data: Float32Array) {
  // Reflections from the nearby walls, then the opposite end of the court.
  for (const [ms, amplitude] of [[7, 0.27], [17, -0.46], [26, 0.32], [43, 0.18], [65, -0.12]]) {
    const lag = frames(ms / 1000);
    for (let i = data.length - 1; i >= lag; i--) data[i] += amplitude * data[i - lag];
  }
  let peak = 0;
  for (let i = 0; i < data.length; i++) {
    data[i] *= Math.min(1, i / 5, (data.length - 1 - i) / frames(0.04));
    peak = Math.max(peak, Math.abs(data[i]));
  }
  for (let i = 0; i < data.length; i++) data[i] /= peak;
  return data;
}

export function strike(hard: boolean, resonance: number): Float32Array {
  const out = new Float32Array(frames(hard ? 0.49 : 0.35));
  // Short, broadband attack over the deeper ball sound. The hard layer
  // keeps a much brighter string resonance through the room decay.
  band(out, 4700, 3900, hard ? 1.45 : 0.48, 0.004);
  band(out, 395, 255, 0.45, 0.054);
  band(out, 790, 380, 0.56, 0.078);
  band(out, 1010, 105, 0.36, 0.121);
  band(out, resonance, 66, hard ? 0.68 : 0.32, 0.068);
  band(out, 1490, 550, 0.52, 0.121);
  band(out, 2750, 1300, hard ? 0.46 : 0.18, 0.096);
  band(out, 4900, 3200, hard ? 0.35 : 0.12, 0.067);
  return finish(out);
}

export function rubber(hz: number, duration: number, bend: number): Float32Array {
  const out = new Float32Array(frames(duration + 0.24));
  band(out, 165, 125, 0.13, 0.041);
  band(out, 1650, 1800, 0.09, 0.029);
  // Stick-slip chirp. A little pitch instability and a second rubbing
  // surface break up the fundamental, especially as the shoe releases.
  let phase = 0, jitter = 0;
  for (let i = 0; i < frames(duration); i++) {
    const t = i / courtRate, u = t / duration;
    jitter = jitter * 0.91 + noise() * 0.013;
    const pitch = hz * (1 + jitter + bend * (u - 0.5) + 0.036 * Math.sin(tau * 24 * t));
    phase += tau * pitch / courtRate;
    const env = Math.min(1, t / 0.004, (duration - t) / 0.013) * (0.78 + 0.22 * Math.sin(tau * 67 * t));
    out[i] += env * (Math.sin(phase) + 0.26 * Math.sin(1.31 * phase) + 0.14 * Math.sin(2 * phase));
  }
  band(out, hz, 100, 0.25, 0.073);
  return finish(out);
}
