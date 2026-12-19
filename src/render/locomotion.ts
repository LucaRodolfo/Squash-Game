import { MathUtils } from 'three';
import { CUT_DURATION } from '../sim/constants';
import { BRAKE_TIME, SPLIT_TIME, strideRate } from '../sim/motion';
import type { PlayerState } from '../sim/sim';

const { smoothstep, damp } = MathUtils;
const tau = 2 * Math.PI;

/** Phase and load shared by the support feet and the upper-body counter-swing.
 * All directions here are in the player's rotating local frame. */
export class Locomotion {
  phase = 0;
  walk = 0;
  run = 0;
  shuffle = 0;
  strafe = 0;
  back = 0;
  lunge = 0;
  reachX = 0;
  reachZ = -1;
  lead = 1;
  push = 0;
  cut = 0;
  split = 0;
  hop = 0;
  brake = 0;
  bank = 0;
  pitch = 0;
  side = 0;
  forward = 0;
  moving = 0;
  breath = 0;
  cycle = 0;
  private clock = 0;
  private initialized = false;

  update(dt: number, p: PlayerState, yaw: number): void {
    const speed = Math.hypot(p.vx, p.vz);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const across = p.vx * c - p.vz * s, along = -p.vx * s - p.vz * c;
    const ease = (from: number, to: number, rate = 18) => this.initialized ? damp(from, to, rate, dt) : to;
    this.side = ease(this.side, across / Math.max(1, speed));
    this.forward = ease(this.forward, along / Math.max(1, speed));
    this.moving = ease(this.moving, smoothstep(speed, 0.09, 0.87));
    this.shuffle = ease(this.shuffle, Number(p.shuffling), 22);
    this.strafe = smoothstep(Math.abs(this.side), 0.28, 0.84);
    this.back = smoothstep(-this.forward, 0.32, 0.87);
    const active = !!p.lunge || p.lungeBonus > 0.92;
    if (active) {
      const a = p.lungeAngle + yaw;
      this.reachX = Math.sin(a);
      this.reachZ = -Math.cos(a);
      if (this.lunge < 0.12) this.lead = Math.sin(p.lungeAngle) < -0.18 ? -1 : 1;
    }
    this.lunge = ease(this.lunge, Number(active), active ? 20 : 11);
    this.push = p.lungeBonus > 0 ? Math.sin(Math.PI * smoothstep(0.92 - p.lungeBonus, 0, 0.24)) : 0;
    const gait = this.moving * (1 - this.shuffle) * (1 - this.lunge);
    this.run = ease(this.run, smoothstep(speed, 2.1, 4.3));
    this.walk = gait * (1 - this.run);
    const rate = (p.lunge ? 0 : strideRate(speed, p.shuffling)) * (along < -0.3 * speed && !p.shuffling ? -1 : 1);
    const next = (this.phase + 1 + dt * rate) % 1;
    // Use the shortest arc across phase wrap. A remote packet can correct
    // drift without ever swapping the support leg in a single frame.
    const dif = p.stride === undefined ? 0 : ((p.stride - next + 1.5) % 1) - 0.5;
    this.phase = this.initialized ? (next + 1 + dif * (1 - Math.exp(-28 * dt))) % 1 : p.stride ?? next;
    this.clock = p.stride === undefined ? this.clock + dt * (2.5 + 1.6 * (1 - p.endurance / p.enduranceMax)) : p.breathPhase;
    this.breath = Math.sin(this.clock);
    this.cycle = Math.cos((this.phase - 0.28) * tau) * gait;
    this.cut = Math.sin(Math.PI * p.cut / CUT_DURATION);
    const step = 1 - p.split / SPLIT_TIME;
    const free = (1 - this.lunge) * (1 - this.moving * 0.9);
    this.hop = Math.sin(Math.PI * smoothstep(step, 0, 0.48)) * free;
    this.split = Math.sin(Math.PI * smoothstep(step, 0.31, 1)) * free;
    const plant = 1 - p.brake / BRAKE_TIME;
    this.brake = Math.sin(Math.PI * Math.sqrt(plant)) * (1 - this.lunge);
    const angle = p.brakeAngle + yaw;
    this.bank = ease(this.bank, 0.19 * Math.sin(angle) * this.brake + this.side * (0.095 * this.moving + 0.12 * this.cut), 27);
    this.pitch = ease(this.pitch, 0.18 * Math.cos(angle) * this.brake + this.forward * (0.075 + 0.13 * this.run), 27);
    this.initialized = true;
  }
}
