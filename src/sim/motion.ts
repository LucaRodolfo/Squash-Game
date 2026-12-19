import { CUT_DURATION } from './constants';
import { clamp } from './math';
import type { PlayerState } from './sim';
import type { ShotType } from './shots';

export type Delivery = 'standard' | 'power' | 'short' | 'lob';
export const tossSeconds = (kind: Delivery) => kind === 'lob' ? 0.25 : 0.375;
export const deliveryFor = (shot: ShotType, power: boolean): Delivery =>
  shot === 'lob' ? 'lob' : shot === 'drop' ? 'short' : power ? 'power' : 'standard';
export const BRAKE_TIME = 0.24;
export const SPLIT_TIME = 0.26;

/** Small, scalar animation clocks. Snapshots and replays carry these with the
 * player. They never feed into speed, collision, accuracy or stamina. */
export interface MotionState {
  intercept?: { x: number; y: number; z: number; t: number };
  stride?: number;
  breathPhase: number;
  split: number;
  brake: number;
  brakeAngle: number;
  lungeAngle: number;
  toss: number;
  delivery: Delivery;
}

export function initialMotion(): MotionState {
  return { intercept: undefined, stride: undefined, breathPhase: 0, split: 0, brake: 0, brakeAngle: 0,
    lungeAngle: 0, toss: -1, delivery: 'standard' };
}

export function strideRate(speed: number, shuffle: boolean): number {
  if (shuffle) return Math.min(3.6, speed / 0.8);
  return Math.min(2.32, speed / (1.48 + 1.17 * clamp((speed - 1.4) / 3, 0, 1)));
}

export function advanceMotion(p: PlayerState, dt: number): void {
  p.split = Math.max(0, p.split - dt);
  p.brake = Math.max(0, p.brake - dt);
  const speed = Math.hypot(p.vx, p.vz);
  const back = !p.shuffling && p.vx * Math.sin(p.face) - p.vz * Math.cos(p.face) < -0.3 * speed;
  const rate = p.lunge ? 0 : strideRate(speed, p.shuffling);
  p.stride = ((p.stride ?? 0) + 1 + dt * (back ? -rate : rate)) % 1;
  p.breathPhase = (p.breathPhase + dt * (2.5 + 1.6 * (1 - p.endurance / p.enduranceMax))) % (2 * Math.PI);
}

/** Detect deceleration at the fixed simulation rate. Both shoes and sound
 * react to the same plant even on displays with very different frame rates. */
export function brakePlant(p: PlayerState, vx: number, vz: number, dt: number): boolean {
  if (p.lunge || p.lungeBonus > 1 || p.brake > 0) return false;
  const speed = Math.hypot(vx, vz);
  const ax = (p.vx - vx) / dt, az = (p.vz - vz) / dt;
  const cut = p.cut > CUT_DURATION - dt;
  if (!cut && (speed < 2.25 || (vx * ax + vz * az) > -32 * speed)) return false;
  p.brakeAngle = Math.atan2(ax, -az);
  p.brake = BRAKE_TIME;
  return true;
}
