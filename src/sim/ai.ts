// Computer opponent. It plays through the same Input interface as the human, so it obeys
// the same movement, reach, swing-timing and rules. It is also used to autoplay the human
// side in automated tests.
import { BallState, copyBall, stepBall } from './ball';
import { Box, COURT, REACH, SWING_START } from './constants';
import { RNG, V3, clamp, distXZ, segDist } from './math';
import { Trace, newFlags, trace } from './rules';
import { ShotType, aimFrontWall, makeShot, solveToLanding } from './shots';
import { Idx, Input, Sim, T_SPOT, emptyInput } from './sim';

export interface AIConfig {
  label: string;
  name: string;
  speed: number;
  sigma: number;
  /** Seconds before it starts moving to the opponent's shot. */
  reaction: number;
  /** Least time between lunges, seconds: better players lunge more readily. */
  lungeEvery: number;
  /** 0 = random shot choice, 1 = always the tactically sensible shot. */
  smart: number;
  /** Willingness to volley. */
  volley: number;
  /** How far above the tin it aims drops (smaller = riskier and better). */
  dropMargin: number;
}

export type Difficulty = 'easy' | 'medium' | 'hard';

export const DIFFICULTY: Record<Difficulty, AIConfig> = {
  easy: { label: 'Club beginner', name: 'Riley', speed: 3.5, sigma: 0.04, reaction: 0.36, lungeEvery: 1e9, smart: 0.25, volley: 0.1, dropMargin: 0.3 },
  medium: { label: 'League player', name: 'Morgan', speed: 4.2, sigma: 0.025, reaction: 0.23, lungeEvery: 14, smart: 0.6, volley: 0.4, dropMargin: 0.2 },
  hard: { label: 'Tour professional', name: 'Casey', speed: 4.7, sigma: 0.015, reaction: 0.16, lungeEvery: 6, smart: 0.92, volley: 0.7, dropMargin: 0.13 },
};

interface Plan {
  t: number; // absolute sim time at which the ball should be met
  ball: V3;
  x: number;
  z: number;
  feasible: boolean;
}

type ShotFn = (p: V3, heat: number) => V3 | null;
type Choice = { type: ShotType; fn: ShotFn };

export class AIController {
  private rng: RNG;
  private plan: Plan | null = null;
  private nextPlan = 0;
  private seenHit = -100;
  private reactUntil = 0;
  private serveAt = 0;
  private serveBoxPick: Box | null = null;
  private blocked = 0;
  private recoverTrace: Trace | null = null;
  private planTrace: Trace | null = null;
  private nextLunge = 0;
  private nextRecover = 0;

  constructor(public idx: Idx, public cfg: AIConfig, seed = 777) {
    this.rng = new RNG(seed);
  }

  think(sim: Sim): Input {
    const inp = emptyInput();
    if (sim.phase === 'interval') {
      inp.skip = true;
      return inp;
    }
    if (sim.phase === 'preServe') return this.preServe(sim, inp);
    if (sim.phase === 'live') {
      if (sim.lastHitter !== this.idx) this.playBall(sim, inp);
      else this.recover(sim, inp);
    } else if (sim.phase === 'dead') {
      this.moveTo(sim, inp, T_SPOT.x + (this.idx === 0 ? 0.6 : -0.6), T_SPOT.z + 0.4, 0.5);
      inp.shuffle = true;
      this.plan = null;
    }
    return inp;
  }

  // ---------------------------------------------------------------- serving

  private preServe(sim: Sim, inp: Input): Input {
    this.plan = null;
    this.blocked = 0;
    if (sim.preServeTime < 0.02) {
      this.serveAt = this.rng.range(1.3, 2.0);
      this.serveBoxPick = null;
    }
    if (sim.server !== this.idx) return inp; // the receiver waits where the rules put them
    if (sim.boxChoice && !this.serveBoxPick) {
      // serve to the backhand (left) side when playing sensibly
      this.serveBoxPick = this.rng.next() < 0.5 + this.cfg.smart * 0.4 ? 'R' : 'L';
    }
    if (sim.boxChoice && this.serveBoxPick && sim.serveBox !== this.serveBoxPick) {
      inp.box = this.serveBoxPick;
      return inp;
    }
    // Rule 5.6: do not serve before the receiver is ready
    const r = sim.players[this.idx === 0 ? 1 : 0];
    const receiverReady = Math.hypot(r.vx, r.vz) < 1.5 || sim.preServeTime > 5;
    if (sim.players[this.idx].toss >= 0) return inp;
    inp.ready = sim.preServeTime >= this.serveAt - 0.42;
    if (sim.preServeTime >= this.serveAt && receiverReady) {
      const roll = this.rng.next();
      inp.swing = roll < 0.45 ? 'lob' : roll < 0.8 ? 'drop' : 'drive';
      inp.aimX = this.rng.range(-0.4, 0.5);
    }
    return inp;
  }

  // ---------------------------------------------------------------- movement helpers

  private moveTo(sim: Sim, inp: Input, x: number, z: number, urgency = 1): void {
    const me = sim.players[this.idx];
    const dx = x - me.x;
    const dz = z - me.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.05) return;
    const k = Math.min(1, d / 0.35) * urgency;
    inp.mx = (dx / d) * k;
    inp.mz = (dz / d) * k;
  }

  /** Step out of the way if the ball is about to hit me. */
  private dodge(sim: Sim, inp: Input, tr: Trace): boolean {
    const me = sim.players[this.idx];
    for (const s of tr.samples) {
      if (s.t > 0.7) break;
      if (s.p.y > 1.9 || !s.hittable) continue;
      const fx = me.x + me.vx * s.t, fz = me.z + me.vz * s.t;
      if (distXZ(me.x, me.z, s.p.x, s.p.z) < 0.55 || distXZ(fx, fz, s.p.x, s.p.z) < 0.5) {
        // move perpendicular to the ball's path, away from it
        const vl = Math.hypot(s.v.x, s.v.z) || 1;
        let nx = -s.v.z / vl;
        let nz = s.v.x / vl;
        if ((me.x - s.p.x) * nx + (me.z - s.p.z) * nz < 0) { nx = -nx; nz = -nz; }
        inp.mx = nx;
        inp.mz = nz;
        return true;
      }
    }
    return false;
  }

  // ---------------------------------------------------------------- when it is my turn to play

  /** Where to stand to play the ball at a trace sample: beside its path, never in it. */
  private standSpot(sim: Sim, tr: Trace, k: number): { x: number; z: number } {
    const me = sim.players[this.idx];
    const s = tr.samples[k];
    const b = s.p;
    const vl = Math.hypot(s.v.x, s.v.z);
    let nx = 1, nz = 0;
    if (vl > 0.5) { nx = -s.v.z / vl; nz = s.v.x / vl; }
    // prefer the side nearer the middle of the court, then the side I am already on
    let sign = Math.abs(b.x) > 0.5 ? (nx * -b.x >= 0 ? 1 : -1) : nx * (me.x - b.x) + nz * (me.z - b.z) >= 0 ? 1 : -1;
    let best = { x: b.x, z: b.z };
    let bestClear = -1;
    for (let attempt = 0; attempt < 2; attempt++) {
      const x = clamp(b.x + nx * sign * 0.72, -COURT.HW + 0.32, COURT.HW - 0.32);
      const z = clamp(b.z + nz * sign * 0.72, 0.5, COURT.L - 0.32);
      // how close does the ball come to this spot before I play it?
      let clear = distXZ(x, z, b.x, b.z);
      for (let m = Math.max(0, k - 60); m < k; m += 2) {
        const q = tr.samples[m];
        if (q.p.y > 1.9) continue;
        clear = Math.min(clear, distXZ(x, z, q.p.x, q.p.z));
      }
      if (clear > bestClear) { bestClear = clear; best = { x, z }; }
      if (clear > 0.5) break;
      sign = -sign;
    }
    return best;
  }

  private makePlan(sim: Sim): Plan | null {
    const me = sim.players[this.idx];
    const tr = trace(sim.ball, sim.flags, 4, null, 1 / 90);
    let best: Plan | null = null;
    let bestScore = -1e9;
    let fallback: Plan | null = null;
    let fallbackLate = 1e9;
    for (let k = 0; k < tr.samples.length; k += 2) {
      const s = tr.samples[k];
      if (!s.hittable || s.p.y < 0.08 || s.p.y > 1.9) continue;
      const st = this.standSpot(sim, tr, k);
      const need = distXZ(me.x, me.z, st.x, st.z) / sim.topSpeed(this.idx) + 0.14;
      const slack = s.t - need - SWING_START;
      if (slack < 0) {
        if (-slack < fallbackLate) {
          fallbackLate = -slack;
          fallback = { t: sim.time + s.t, ball: s.p, x: st.x, z: st.z, feasible: false };
        }
        continue;
      }
      let score = 0;
      if (s.bounces === 1) score += 1;
      else score += s.p.y > 0.5 && s.p.y < 1.7 ? this.cfg.volley * 1.3 - 0.35 : -0.6;
      score -= Math.abs(s.p.y - 0.55) * 0.8;
      score += Math.min(slack, 0.3) * 0.6;
      if (Math.abs(s.p.x) > 3.0) score -= 0.35;
      if (s.p.z > 9.35) score -= 0.5;
      score -= s.t * 0.12;
      if (score > bestScore) {
        bestScore = score;
        best = { t: sim.time + s.t, ball: s.p, x: st.x, z: st.z, feasible: true };
      }
    }
    this.planTrace = tr;
    return best ?? fallback;
  }

  private playBall(sim: Sim, inp: Input): void {
    const me = sim.players[this.idx];
    const oppIdx: Idx = this.idx === 0 ? 1 : 0;
    const opp = sim.players[oppIdx];
    if (opp.lastHitTime !== this.seenHit) {
      this.seenHit = opp.lastHitTime;
      this.reactUntil = sim.time + this.cfg.reaction;
      this.plan = null;
      this.blocked = 0;
    }
    if (sim.time < this.reactUntil) return;

    const frozen = this.plan && this.plan.feasible && this.plan.t - sim.time < 0.22 && this.plan.t - sim.time > -0.05;
    if (!frozen && sim.time >= this.nextPlan) {
      this.plan = this.makePlan(sim);
      this.nextPlan = sim.time + 0.07;
    }
    if (!this.plan) {
      this.moveTo(sim, inp, T_SPOT.x, T_SPOT.z);
      return;
    }
    inp.ready = me.swingT < 0 && this.plan.t - sim.time < 0.36;
    this.moveTo(sim, inp, this.plan.x, this.plan.z);
    const toSpot = distXZ(me.x, me.z, this.plan.x, this.plan.z);
    if (toSpot < 0.5) inp.shuffle = true;
    // stretched: lunge for it (the simulation only allows it when the ball is close enough)
    if (me.lungeCool > 1.0) this.nextLunge = Math.max(this.nextLunge, sim.time + this.cfg.lungeEvery);
    if (!this.plan.feasible && toSpot > 0.6 && this.plan.t - sim.time < 0.5 && me.lungeCool <= 0 && sim.time >= this.nextLunge) {
      inp.lunge = true;
      this.nextLunge = sim.time + 0.12;
    }
    {
      // go round the opponent rather than through them
      const ox = opp.x - me.x, oz = opp.z - me.z;
      const od = Math.hypot(ox, oz);
      const ml = Math.hypot(inp.mx, inp.mz);
      if (od < 1.15 && ml > 0.2 && (inp.mx * ox + inp.mz * oz) / (ml * od) > 0.25) {
        let tx = -oz / od, tz = ox / od;
        if (tx * inp.mx + tz * inp.mz < 0) { tx = -tx; tz = -tz; }
        const mx = inp.mx + tx * 1.1 * ml, mz = inp.mz + tz * 1.1 * ml;
        const nl = Math.hypot(mx, mz) || 1;
        inp.mx = (mx / nl) * ml;
        inp.mz = (mz / nl) * ml;
      }
    }

    // the ball is about to hit me: play it if I can, otherwise get out of its way (Rule 9.2.3)
    if (sim.flags.reachedFront && me.swingT < 0) {
      const live = trace(sim.ball, sim.flags, 0.3, null, 1 / 120);
      let threat = false;
      for (const q of live.samples) {
        if (q.p.y >= 1.9) continue;
        // where will I be when the ball gets there?
        const fx = me.x + me.vx * q.t, fz = me.z + me.vz * q.t;
        if (distXZ(me.x, me.z, q.p.x, q.p.z) < 0.42 || distXZ(fx, fz, q.p.x, q.p.z) < 0.42) { threat = true; break; }
      }
      if (threat) {
        if (sim.canHit(this.idx) && sim.inReach(this.idx)) {
          const c = this.chooseShot(sim, sim.ball, opp);
          if (c) { inp.swing = c.type; inp.shotFn = c.fn; return; }
        }
        this.dodge(sim, inp, live);
        return;
      }
    }

    // Rule 8: if the opponent is blocking the way to the ball, stop and ask for a let
    if (sim.touching > 0 && distXZ(me.x, me.z, this.plan.x, this.plan.z) > 0.4) {
      this.blocked += 1 / 240;
      if (this.blocked > 0.4) {
        const ctx = sim.assessInterference(this.idx);
        if (ctx.access === 'blocked' && ctx.couldReturn) {
          inp.let = true;
          return;
        }
      }
    } else {
      this.blocked = 0;
    }

    if (me.swingT >= 0 || !sim.canHit(this.idx)) return;
    const b = sim.ball;
    const d = distXZ(me.x, me.z, b.p.x, b.p.z);
    if (d > REACH - 0.12 || b.p.y < 0.04 || b.p.y > 2.1) return;
    const due = sim.time >= this.plan.t - SWING_START - 0.02;
    const dying = sim.flags.bounces === 1 && b.v.y < 0 && b.p.y < 0.32;
    const leaving = d > REACH - 0.35 && (b.p.x - me.x) * b.v.x + (b.p.z - me.z) * b.v.z > 0;
    if (!(due || dying || leaving)) return;

    const choice = this.chooseShot(sim, b, opp);
    if (!choice) {
      // No shot passes the opponent with room to spare. Aim the natural straight drive: if the
      // opponent is truly in its way, stop and ask (Rule 8.11); otherwise just play it.
      inp.aimX = (b.p.x >= 0 ? 1 : -1) * 0.97;
      inp.aimY = 0.3;
      const drive = makeShot('drive', b.p, inp.aimX, inp.aimY, b.heat);
      const tr = trace({ p: { ...b.p }, v: drive.v, heat: b.heat, resting: false }, newFlags(), 2, opp, 1 / 120, 'front', false);
      if (tr.end === 'obstacle') inp.let = true;
      else inp.swing = 'drive';
      return;
    }
    inp.swing = choice.type;
    inp.shotFn = choice.fn;
  }

  private chooseShot(sim: Sim, ball: BallState, opp: { x: number; z: number }): Choice | null {
    // decide from where the ball will be when the racket meets it
    const ahead = copyBall(ball);
    for (let t = 0; t < SWING_START; t += 1 / 240) stepBall(ahead, 1 / 240, null);
    const p0 = ahead.p;
    const side = p0.x >= 0 ? 1 : -1;
    const oppDeep = opp.z > 6.3;
    const oppFront = opp.z < 4.6;
    const ballDeep = p0.z > 6.6;
    const ballFront = p0.z < 3.6;
    const oppSameSide = opp.x * side > 0.4;
    const smart = this.cfg.smart;
    const w = (tactical: number): number => 1 * (1 - smart) + tactical * smart;
    const r = (): number => this.rng.next();
    const margin = this.cfg.dropMargin;

    const options: { weight: number; type: ShotType; make: () => ShotFn }[] = [
      { // straight drive to a length
        weight: w(3 + (oppFront ? 1.5 : 0)), type: 'drive',
        make: () => { const ty = 0.95 + r() * 0.55, lz = 7.7 + r() * 1.1; return (p, h) => solveToLanding(p, h, ty, side * 2.8, lz, 30); },
      },
      { // cross-court drive
        weight: w(1.2 + (oppSameSide ? 2 : 0) + (oppFront ? 1 : 0)), type: 'drive',
        make: () => { const ty = 1.0 + r() * 0.5, lz = 7.6 + r(); return (p, h) => solveToLanding(p, h, ty, -side * 2.6, lz, 30); },
      },
      { // drop
        weight: w(0.7 + (oppDeep ? 2.6 : 0) + (ballFront ? 1.2 : 0) - (ballDeep ? 0.5 : 0)), type: 'drop',
        make: () => {
          const tx = r() < 0.7 ? side * 2.7 : -side * 2.5;
          return (p, h) => aimFrontWall(p, h, tx, COURT.TIN + margin, clamp(7.5 + Math.hypot(tx - p.x, p.z), 8, 17));
        },
      },
      { // cross-court lob
        weight: w(0.3 + (ballFront && oppFront ? 2.2 : 0) + (ballFront ? 0.6 : 0)), type: 'lob',
        make: () => { const ty = 3.2 + r() * 0.6; return (p, h) => solveToLanding(p, h, ty, -side * 2.4, 8.5, 13); },
      },
      { // boast off the nearer side wall
        weight: w((ballDeep && Math.abs(p0.x) > 1.7 ? 1.0 : 0.08) + (oppDeep ? 0.9 : 0)), type: 'boast',
        make: () => (p, h) => makeShot('boast', p, side, 0.2, h).v,
      },
      { // kill: hard and low
        weight: w(p0.y > 0.6 && !ballDeep ? 1.1 : 0.15), type: 'drive',
        make: () => (p, h) => aimFrontWall(p, h, side * 2.8, COURT.TIN + margin + 0.08, 35),
      },
    ];

    // First look for a shot that passes the opponent with room to spare; failing that, any
    // shot that would not actually hit them. If there is none, the caller asks for a let.
    for (const clearance of [0.55, 0.3]) {
      const weights = options.map((o) => o.weight);
      for (let tries = 0; tries < options.length; tries++) {
        const k = this.rng.pick(weights);
        if (weights[k] <= 0) break;
        weights[k] = 0;
        const fn = options[k].make();
        const v = fn(p0, ball.heat);
        if (!v) continue;
        const tr = trace({ p: { ...p0 }, v, heat: ball.heat, resting: false }, newFlags(), 2, { x: opp.x, z: opp.z, r: clearance }, 1 / 120, 'front', false);
        if (tr.end === 'obstacle') continue;
        return { type: options[k].type, fn };
      }
    }
    return null;
  }

  // ---------------------------------------------------------------- after my shot: clear and recover

  private recover(sim: Sim, inp: Input): void {
    const me = sim.players[this.idx];
    const oppIdx: Idx = this.idx === 0 ? 1 : 0;
    const opp = sim.players[oppIdx];
    this.plan = null;
    if (!this.recoverTrace || sim.time >= this.nextRecover) {
      this.recoverTrace = trace(sim.ball, sim.flags, 3, null, 1 / 90);
      this.nextRecover = sim.time + 0.08;
    }
    const tr = this.recoverTrace;
    if (this.dodge(sim, inp, tr)) return;

    // Steer towards the T while keeping clear of the opponent, of their direct path to the
    // ball, and of the place they will swing (Rule 8.1: make every effort to clear).
    let dx = T_SPOT.x - me.x;
    let dz = T_SPOT.z - me.z;
    const dT = Math.hypot(dx, dz);
    if (dT > 0.15) {
      if (Math.abs(me.x) > 1.0) dx *= 2.4;
      const l = Math.hypot(dx, dz);
      dx /= l; dz /= l;
    } else { dx = 0; dz = 0; }
    let urgent = false;

    const repel = (px: number, pz: number, radius: number, strength: number): void => {
      let ax = me.x - px;
      let az = me.z - pz;
      let d = Math.hypot(ax, az);
      if (d >= radius) return;
      if (d < 0.05) { ax = T_SPOT.x - me.x || 1; az = T_SPOT.z - me.z; d = Math.hypot(ax, az) || 1; }
      const k = (strength * (radius - d)) / radius / d;
      dx += ax * k;
      dz += az * k;
      urgent = true;
    };

    const ip = sim.intercept(oppIdx, tr);
    if (ip) {
      const sd = segDist(me.x, me.z, opp.x, opp.z, ip.x, ip.z);
      // leave the corridor between the opponent and the ball sideways
      if (sd.d < 0.9 && sd.t > 0.05) repel(sd.cx, sd.cz, 0.9, 2.2);
      repel(ip.x, ip.z, 1.5, 2.6);
    }
    // slide around the opponent's body rather than through it
    const od = distXZ(me.x, me.z, opp.x, opp.z);
    if (od < 1.35) {
      repel(opp.x, opp.z, 1.35, 2.0);
      const tx0 = -(me.z - opp.z) / (od || 1);
      const tz0 = (me.x - opp.x) / (od || 1);
      const sgn = tx0 * (T_SPOT.x - me.x) + tz0 * (T_SPOT.z - me.z) >= 0 ? 1 : -1;
      dx += tx0 * sgn * 0.9;
      dz += tz0 * sgn * 0.9;
    }
    const dl = Math.hypot(dx, dz);
    if (dl < 0.05) return;
    const pace = urgent ? 1 : Math.min(1, dT / 0.35);
    if (!urgent && dT < 1.6) inp.shuffle = true;
    inp.mx = (dx / dl) * pace;
    inp.mz = (dz / dl) * pace;
  }
}
