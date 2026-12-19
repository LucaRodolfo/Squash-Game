import { Sim, type PlayerState, type SimEvent } from '../sim/sim';
import { POINT_BREAK } from '../sim/constants';
import type { V3 } from '../sim/math';

type Hit = Extract<SimEvent, { type: 'hit' }>;
type Frame = { time: number; p: V3; v: V3; players: PlayerState[] };
const capacity = 300;
const lead = 0.18;
const replaySpeed = 0.38;

/** Keep only the current shot and a short wind-up. No pixels or input history are recorded. */
export class ShotReplay {
  private frames: Frame[] = [];
  private first = 0;
  private count = 0;
  private hit?: Hit;
  private impact = 0;
  private cursor = 0;
  private contactShown = false;
  private picture?: Sim;
  private elapsed = 0;
  private duration = 0;
  active = false;
  get progress(): number { return this.active ? this.elapsed / this.duration : 0; }

  clear(): void {
    this.active = false;
    this.count = this.first = 0;
    this.hit = undefined;
  }

  private at(i: number): Frame { return this.frames[(this.first + i) % capacity]; }

  record(sim: Sim, hit?: Hit): void {
    if (this.active) return;
    if (hit) {
      this.hit = hit;
      this.impact = sim.time;
      while (this.count && this.at(0).time < sim.time - (hit.shot === 'serve' ? 0.4 : lead)) {
        this.first = (this.first + 1) % capacity;
        this.count--;
      }
    }
    const last = this.count ? this.at(this.count - 1) : undefined;
    if (!hit && (sim.phase === 'live' || sim.phase === 'preServe') && last && sim.time - last.time < 1 / 60 - 1e-6) return;
    if (last && last.time === sim.time) {
      // A guest can receive the authoritative hit between two local steps.
      if (!hit) return;
      this.count--;
    }
    if (this.count === capacity) {
      this.first = (this.first + 1) % capacity;
      this.count--;
    }
    const slot = (this.first + this.count++) % capacity;
    const frame = this.frames[slot] ??= { time: 0, p: { ...sim.ball.p }, v: { ...sim.ball.v },
      players: sim.players.map(p => ({ ...p })) };
    frame.time = sim.time;
    Object.assign(frame.p, hit?.p ?? sim.ball.p);
    Object.assign(frame.v, hit?.v ?? sim.ball.v);
    for (let i=0;i<2;i++) Object.assign(frame.players[i], sim.players[i]);
  }

  start(sim: Sim, online: boolean, pace: number): boolean {
    if (!this.hit || sim.phase !== 'dead' || this.active) return false;
    this.record(sim);
    const start = this.at(0).time;
    if (start > this.impact || sim.time - this.impact < 0.06) return false;
    // Stop a long online replay before service instead of speeding up the ball.
    const limit = online ? POINT_BREAK / pace - 0.5 : Infinity;
    this.duration = Math.min(limit, (sim.time - start) / replaySpeed);
    this.picture ??= new Sim({ seed: 1 });
    this.picture.phase = 'live';
    this.picture.ballVisible = true;
    this.picture.ball.heat = sim.ball.heat;
    this.picture.lastHitter = this.hit.player;
    this.picture.server = this.hit.player;
    this.picture.serveBox = sim.flags.serveFrom;
    this.elapsed = this.cursor = 0;
    this.contactShown = false;
    this.active = true;
    return true;
  }

  /** Show the next setup during the remainder of an online point break without
   * changing the authoritative positions or starting the server's clock. */
  servicePreview(sim: Sim): Sim {
    const picture = this.picture ??= new Sim({ seed: 1 });
    picture.server = sim.server;
    picture.serveBox = sim.serveBox;
    picture.phase = 'preServe';
    picture.ballVisible = false;
    picture.ball.heat = sim.ball.heat;
    for (const i of [0, 1]) Object.assign(picture.players[i], sim.players[i]);
    picture.placeForServe();
    return picture;
  }

  sample(dt: number, contact: (hit: Hit) => void): Sim | null {
    if (!this.active || !this.picture || !this.hit || this.elapsed >= this.duration) return null;
    this.elapsed = Math.min(this.duration, this.elapsed + dt);
    const start = this.at(0).time;
    const time = Math.min(this.at(this.count - 1).time, start + this.elapsed * replaySpeed);
    if (!this.contactShown && time >= this.impact) {
      contact(this.hit);
      this.contactShown = true;
    }
    while (this.cursor + 2 < this.count && this.at(this.cursor + 1).time <= time) this.cursor++;
    const a = this.at(this.cursor), b = this.at(this.cursor + 1);
    const u = (time - a.time) / (b.time - a.time);
    const mix = (x: number, y: number) => x + (y - x) * u;
    const s = this.picture;
    s.time = time;
    for (const k of ['x', 'y', 'z'] as const) s.ball.p[k] = mix(a.p[k], b.p[k]);
    Object.assign(s.ball.v, a.v);
    for (const i of [0, 1]) {
      const p = s.players[i], from = a.players[i], to = b.players[i];
      Object.assign(p, from);
      if (from.stride !== undefined && to.stride !== undefined) {
        const d = ((to.stride - from.stride + 1.5) % 1) - 0.5;
        p.stride = (from.stride + d * u + 1) % 1;
      }
      if (from.toss >= 0) p.toss = mix(from.toss, to.toss < 0 ? 1 : to.toss);
      p.vx = mix(from.vx, to.vx);
      p.vz = mix(from.vz, to.vz);
      p.face += Math.atan2(Math.sin(to.face - from.face), Math.cos(to.face - from.face)) * u;
      p.x = mix(from.x, to.x);
      p.z = mix(from.z, to.z);
      if (from.swingT >= 0 && to.swingT >= 0) p.swingT = mix(from.swingT, to.swingT);
    }
    return s;
  }
}
