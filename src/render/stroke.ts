import * as THREE from 'three';
import { OVERHEAD_Y, REACH, REACH_MAX_Y, SWING_END, SWING_START, SWING_TOTAL } from '../sim/constants';
import { clamp, V3 } from '../sim/math';
import type { Delivery } from '../sim/motion';
import type { PlayerState } from '../sim/sim';
import type { ShotType } from '../sim/shots';

const smooth = THREE.MathUtils.smoothstep;
const mix = THREE.MathUtils.lerp;

// Estimate when an approaching ball enters the playable cylinder. This is
// only for winding up. The hit event supplies the actual point and timing.
function approach(dx: number, dz: number, y: number, vx: number, vz: number, vy: number): number {
  const speed2 = vx * vx + vz * vz;
  const dot = dx * vx + dz * vz;
  const outside = dx * dx + dz * dz - REACH * REACH;
  const disc = dot * dot - speed2 * outside;
  if (outside > 0 && (dot >= 0 || disc < 0)) return 0;
  const horizontal = outside > 0 ? (-dot - Math.sqrt(disc)) / speed2 : 0;
  const vertical = y > REACH_MAX_Y && vy < 0 ? (REACH_MAX_Y - y) / vy : 0;
  return Math.max(horizontal, vertical);
}

/** The racket path is in player space (+x right, -z forward). Only the confirmed
 * contact is in court space. The renderer never moves the simulation ball. */
export class Stroke {
  readonly head = new THREE.Vector3();
  private readonly contactPoint = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly finish = new THREE.Vector3();
  private shot: ShotType | 'serve' = 'drive';
  private age = Infinity;
  private previousSwing = -1;
  private expected = SWING_START;
  private pending = false;
  private ready = 0;
  private side = 1;
  private high = 0;
  private volley = false;
  private pivot = 0;
  private pivotTime = 0;
  private pivotDirection = 1;
  private delivery: Delivery = 'standard';
  impact = 0;
  hips = 0;
  snap = 0;
  faceRoll = 0;
  lift = 0;
  attack = 0;
  toss = 0;
  weight = 0;
  twist = 0;
  load = 0;
  reach = 0;
  stretch = 0;
  low = 0;
  overhead = 0;
  through = 0;
  handLift = 0;
  handSide = 1;
  extend = 0;

  contact(point: V3, shot: ShotType | 'serve', volley = false, delivery: Delivery = 'standard'): void {
    this.volley = volley;
    this.delivery = delivery;
    this.contactPoint.copy(point);
    this.shot = shot;
    this.pending = true;
  }

  reset(): void {
    this.age = Infinity;
    this.previousSwing = -1;
    this.pending = false;
    this.weight = this.ready = this.high = 0;
    this.side = 1;
    this.volley = false;
    this.pivot = this.pivotTime = 0;
    this.pivotDirection = 1;
    this.delivery = 'standard';
    this.impact = this.hips = this.snap = this.faceRoll = this.lift = this.attack = this.toss = 0;
    this.target.set(0, 0, 0);
  }

  /** Open the stance for balls behind the player's shoulder. Keep the chosen
   * turning side through the back-wall rebound, even as X crosses center. */
  facing(dt: number, p: PlayerState, ball: V3, visible: boolean): number {
    const target = this.pending ? this.contactPoint : p.intercept ?? ball;
    const dx = target.x - p.x, dz = target.z - p.z;
    const striking = p.swingT >= 0 && !Number.isFinite(this.age);
    const preparing = (p.ready || striking || this.pending) && visible && p.toss < 0 &&
      !(this.pending && this.shot === 'serve') && Math.hypot(dx, dz) < 2.9;
    this.pivotTime -= dt;
    if (preparing) {
      const angle = Math.atan2(dx, -dz) - p.face;
      const dir = Math.atan2(Math.sin(angle), Math.cos(angle));
      if (Math.abs(dir) < 2.66 || Math.abs(this.pivot) < 0.08) this.pivotDirection = Math.sign(dir);
      this.pivotTime = 0.093;
      const amount = Math.max(0, Math.abs(dir) - 0.97);
      this.pivot = mix(this.pivot, -this.pivotDirection * amount, 1 - Math.exp(-dt * 18));
    } else if (this.pivotTime <= 0) this.pivot *= Math.exp(-dt * 9);
    return -p.face + this.pivot;
  }

  update(dt: number, p: PlayerState, yaw: number, ball: V3, visible: boolean, velocity?: V3, serveTarget?: V3): void {
    const swing = p.swingT >= 0;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const dx = ball.x - p.x, dz = ball.z - p.z;
    const x = dx * c - dz * s;
    const tossing = p.toss >= 0 && !!serveTarget;
    const held = (p.ready || tossing) && !swing;
    const toss = tossing ? p.toss : 0;
    this.toss = toss;
    const lowServe = tossing && p.delivery === 'lob';
    const start = swing && (this.previousSwing < 0 || p.swingT + 0.08 < this.previousSwing);
    if (start && !this.pending && this.age > 0.1) {
      this.expected = SWING_START;
      this.age = Infinity;
    }
    this.age += dt;
    if (this.pending) {
      // Sample the actual impact once, before the ball has travelled on.
      const bx = this.contactPoint.x - p.x, bz = this.contactPoint.z - p.z;
      this.target.set(bx * c - bz * s, this.contactPoint.y, bx * s + bz * c);
      this.age = 0;
      this.pending = false;
    } else if (swing && !Number.isFinite(this.age) && (start || this.previousSwing < this.expected)) {
      this.shot = p.swingShot;
      this.volley = false;
      const vx = (velocity?.x ?? 0) - p.vx, vz = (velocity?.z ?? 0) - p.vz;
      const vy = velocity?.y ?? 0;
      // Recheck during preparation, then commit to the swing even on a miss.
      if (p.intercept) this.expected = clamp(p.intercept.t, SWING_START, SWING_END);
      else if (start || p.swingT < this.expected - SWING_START) {
        this.expected = clamp(p.swingT + approach(dx, dz, ball.y, vx, vz, vy), SWING_START, SWING_END);
      }
      const lead = Math.max(0, this.expected - p.swingT);
      const bx = p.intercept ? p.intercept.x - p.x - lead * p.vx : dx + lead * vx;
      const bz = p.intercept ? p.intercept.z - p.z - lead * p.vz : dz + lead * vz;
      const scale = Math.min(1, REACH / Math.max(0.001, Math.hypot(bx, bz)));
      this.target.set((bx * c - bz * s) * scale, clamp(p.intercept?.y ?? ball.y + lead * vy, 0.15, REACH_MAX_Y), (bx * s + bz * c) * scale);
    }
    if (tossing && serveTarget) {
      const bx = serveTarget.x - p.x, bz = serveTarget.z - p.z;
      this.target.set(bx * c - bz * s, serveTarget.y, bx * s + bz * c);
      this.shot = 'serve';
      this.delivery = p.delivery;
    }
    this.previousSwing = p.swingT;
    const contacted = Number.isFinite(this.age);
    const winding = swing && !contacted && p.swingT < this.expected;
    const guarding = held || winding;
    this.ready = mix(this.ready, guarding ? 1 : 0, 1 - Math.exp(-dt * (guarding ? 17 : 12)));
    const recovering = contacted && this.age > 0.14;
    const preparing = guarding && (!contacted || recovering);
    const side = visible && x < -0.1 ? -1 : 1;
    const high = lowServe ? 0 : visible ? smooth(ball.y, OVERHEAD_Y - 0.24, OVERHEAD_Y + 0.08) : 1;
    if (preparing || (!contacted && !swing)) {
      // Travel through centre guard when the ball changes sides.
      this.side = mix(this.side, side, 1 - Math.exp(-dt * 13));
      this.high = mix(this.high, high, 1 - Math.exp(-dt * 14));
    }
    const target = this.target;
    const striking = contacted || swing || tossing;
    const overhead = striking ? smooth(target.y, OVERHEAD_Y - 0.23, OVERHEAD_Y + 0.08) : this.high;
    const driveSide = target.x < -0.08 && overhead < 0.6 ? -1 : 1;
    const boast = this.shot === 'boast', serve = this.shot === 'serve';
    const punch = this.volley && this.shot === 'drive';
    const underarm = serve && this.delivery === 'lob';
    const short = serve && this.delivery === 'short';
    const power = serve && this.delivery === 'power';
    const drop = this.shot === 'drop', lob = this.shot === 'lob', smash = this.shot === 'smash';
    // A late strike gets its own follow-through even after the gameplay timer
    // expires. An unanswered swing still completes and returns to guard.
    const duration = SWING_TOTAL - SWING_START;
    const hold = smash ? 0.036 : 0;
    const missTime = Math.min(SWING_END, this.expected + 0.055);
    const elapsed = contacted ? Math.max(0, this.age - hold)
      : Math.max(0, p.swingT - missTime) * duration / (SWING_TOTAL - missTime);
    const finishTime = punch ? 0.083 : drop || short ? 0.112 : lob || underarm ? 0.195 : smash ? 0.115 : 0.164;
    const recovery = punch ? 0.218 : drop || short ? 0.265 : duration;
    const follow = 1 - (1 - Math.min(1, elapsed / finishTime)) ** 2;
    const out = smooth(elapsed, finishTime * 0.84, recovery);
    const wind = tossing ? smooth(toss, lowServe ? 0.49 : 0.64, 1) : smooth(p.swingT, this.expected - SWING_START, this.expected);
    const action = (contacted ? 1 : wind) * (1 - out);
    this.impact = contacted ? 1 - smooth(elapsed, 0, 0.082) : 0;
    this.attack = action;
    this.weight = action + (1 - action) * this.ready;
    const backhand = driveSide < 0;
    const sideSign = backhand ? -1 : 1;
    // The belt starts the turn, followed by the rib cage, then the wrist.
    const lead = contacted ? 1 : tossing ? smooth(toss, 0.42, 0.96)
      : smooth(p.swingT, this.expected - 0.095, this.expected);
    const arcSize = punch ? 0.45 : drop || short ? 0.58 : power || smash ? 1.16 : 1;
    this.hips = mix(-0.17 * this.ready * this.side, 0.235 * sideSign * arcSize, lead) * (1 - out);
    this.snap = action * (1 - smooth(elapsed, 0.015, finishTime)) * arcSize;
    this.faceRoll = sideSign * action * (drop ? 0.43 : lob || underarm ? 0.32 : boast ? -0.23 : smash ? -0.19 : 0.06);
    this.lift = tossing ? (lowServe ? 0.36 : 1) * smooth(toss, 0, 0.36) * (1 - smooth(toss, 0.46, 0.95)) : 0;
    // The right shoulder needs to travel further to play a wide backhand.
    const wide = smooth(Math.abs(target.x), 0.48, 1.14);
    const turn = backhand ? 0.98 + 0.44 * wide : -0.26 + (target.x < 0 ? 1.14 * wide : 0);
    const finishTurn = (backhand ? -0.55 : 0.89) * arcSize;
    const prepSide = mix(this.side, 1, this.high);
    const coil = mix(0.95, -0.58, (prepSide + 1) / 2);
    const shoulder = mix(coil * this.ready, turn, lead * 0.4 * (1 - out));
    this.twist = mix(shoulder, mix(turn, finishTurn, follow), action);
    // On high volleys lean towards the ball, not necessarily the racket side.
    const leanSide = clamp((target.x - 0.17 * overhead) * 2.7, -1, 1);
    this.load = mix(prepSide * this.ready * (1 - this.high), leanSide * (1 - 1.5 * follow), action);
    this.reach = leanSide * (1 - follow) * action;
    this.stretch = wide * this.reach * (target.x < 0 ? 1 : 0.57);
    this.low = mix(this.ready * (visible ? 1 - smooth(ball.y, 0.25, 1.1) : 0),
      (1 - smooth(target.y, 0.2, 1.1)) * (1 - 0.76 * follow), action);
    this.overhead = mix(this.high * this.ready, overhead * (1 - follow), action);
    this.through = follow * action;
    this.handLift = mix(1, overhead + (1 - overhead) * follow, action);
    this.handSide = mix(prepSide, driveSide, action);
    const onToes = tossing && !lowServe ? smooth(toss, 0.46, 0.89) * 0.59 : 0;
    this.extend = mix(onToes, (1 - follow) * smooth(target.y, 1.8, 2.36), action);

    // A backhand starts across the chest. The racket stays up for volleys.
    const cock = this.ready * (1 - action);
    const prep = this.head.set(0.12 + (0.48 + 0.11 * cock) * prepSide,
      1.69 + 0.16 * cock + 0.29 * this.high - 0.5 * this.low,
      -0.4 + (0.32 + 0.12 * cock) * prepSide - 0.12 * (1 - Math.abs(prepSide)));
    if (!tossing) {
      // For a low pickup the racket is already descending before the whip,
      // leaving room to rotate the wrist without crossing the elbow.
      prep.y -= 0.45 * this.low * this.low;
      prep.x += this.low * prepSide * 0.095;
      prep.z -= 0.27 * this.low;
    }
    if (tossing) {
      if (lowServe) {
        const takeBack = smooth(toss, 0, 0.51);
        prep.set(0.59, mix(1.82, 0.71, takeBack), mix(-0.16, -0.52, takeBack));
      }
      else prep.set(0.49, 2.07 + 0.18 * toss, 0.1 + 0.18 * Math.sin(toss * Math.PI));
    }
    // Stay in front of the shoulder on a cross-body underarm pickup.
    if (underarm && tossing) prep.z -= 0.25 * Math.sin(Math.PI * wind);
    if (contacted && !swing && elapsed >= recovery) this.age = Infinity;
    if (action <= 0) return;
    const across = backhand ? 0.81 : -0.48;
    if (punch) this.finish.set(target.x * 0.58, Math.min(1.93, target.y + 0.19), -0.97);
    else if (drop) this.finish.set(0.22 * driveSide, 0.92, -0.91);
    else if (lob || underarm) this.finish.set(0.09 * driveSide, 2.15, -0.62);
    else if (boast) this.finish.set(across - 0.24 * driveSide, 1.26, -0.56);
    else if (smash || power) this.finish.set(-0.4, 0.72, -0.75);
    else if (serve) this.finish.set(short ? 0.09 : -0.37, short ? 1.44 : 1.16, -0.85);
    else this.finish.set(across, 1.79, -0.66);
    const arc = 4 * follow * (1 - follow);
    prep.x = mix(prep.x, mix(target.x, this.finish.x, follow), action);
    prep.y = mix(prep.y, mix(target.y, this.finish.y, follow) - (lob || underarm ? 0 : 0.09) * arc * arcSize, action);
    prep.z = mix(prep.z, mix(target.z, this.finish.z, follow) - 0.32 * arc * arcSize, action);
  }
}
