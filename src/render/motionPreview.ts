import { MathUtils, Vector3 } from 'three';
import { CUT_DURATION, SWING_START, SWING_TOTAL } from '../sim/constants';
import { advanceMotion, BRAKE_TIME, SPLIT_TIME, tossSeconds, type Delivery } from '../sim/motion';
import { serveContact, type ShotType } from '../sim/shots';
import { Sim } from '../sim/sim';
import { celebratePose } from './celebration';
import type { ModelAvatar } from './modelAvatar';

interface Demo {
  name: string;
  move?: 'walk' | 'jog' | 'sprint' | 'turn' | 'shuffle' | 'set' | 'back' | 'strafe' | 'brake' | 'cut' | 'split' | 'lunge' | 'look' | 'menu' | 'tired';
  stroke?: ShotType;
  x?: number;
  y?: number;
  volley?: boolean;
  miss?: boolean;
  ready?: boolean;
  late?: boolean;
  delivery?: Delivery;
  trick?: Parameters<typeof celebratePose>[0];
}

export const demos: Demo[] = [
  { name: 'Ready stance' }, { name: 'Recovery breathing', move: 'tired' },
  { name: 'Ball tracking', move: 'look' }, { name: 'Menu idle', move: 'menu' },
  { name: 'Walk', move: 'walk' }, { name: 'Run', move: 'jog' }, { name: 'Sprint', move: 'sprint' },
  { name: 'Diagonal turn', move: 'turn' }, { name: 'Strafe', move: 'strafe' },
  { name: 'Backpedal', move: 'back' }, { name: 'Brake', move: 'brake' },
  { name: 'Shuffle stance', move: 'set' }, { name: 'Lateral shuffle', move: 'shuffle' },
  { name: 'Boost cut', move: 'cut' }, { name: 'Split-step', move: 'split' },
  { name: 'Lunge and push off', move: 'lunge' },
  { name: 'Forehand preparation', ready: true }, { name: 'Backhand preparation', ready: true, x: -0.8 },
  { name: 'Forehand rail', stroke: 'drive' }, { name: 'Backhand rail', stroke: 'drive', x: -0.76 },
  { name: 'Running drive', stroke: 'drive', move: 'jog' },
  { name: 'Shuffle backhand', stroke: 'drive', move: 'shuffle', x: -0.76 },
  { name: 'Backpedal volley', stroke: 'drive', move: 'back', volley: true, y: 1.54 },
  { name: 'Forehand volley', stroke: 'drive', volley: true, y: 1.46 },
  { name: 'Backhand volley', stroke: 'drive', volley: true, x: -0.65, y: 1.35 },
  { name: 'Soft drop', stroke: 'drop', y: 0.45 }, { name: 'Low pickup', stroke: 'drop', y: 0.21, x: -0.6 },
  { name: 'Lunge return', stroke: 'drive', y: 0.37, move: 'lunge' },
  { name: 'Lob', stroke: 'lob', y: 0.61 }, { name: 'Boast', stroke: 'boast', x: -0.73 },
  { name: 'Overhead smash', stroke: 'smash', y: 2.14, x: 0.55 },
  { name: 'Late reach', stroke: 'drive', x: 1.06, late: true },
  { name: 'Miss and recover', stroke: 'drive', miss: true },
  { name: 'Standard serve', delivery: 'standard' }, { name: 'Short serve', delivery: 'short' },
  { name: 'Power serve', delivery: 'power' }, { name: 'Underarm lob serve', delivery: 'lob' },
  { name: 'Fist pump', trick: 'pump' }, { name: 'Racket twirl', trick: 'twirl' },
  { name: 'Racket flip and catch', trick: 'flip' }, { name: 'Bow', trick: 'bow' },
];

const impact = 72, fps = 60;
const ramp = MathUtils.smoothstep;
/** Synthesize only inputs and a repeatable feed. Both actors run the actual
 * match animation code at the same sample time, including the exact hit event. */
export class MotionPreview {
  readonly p = new Sim({ seed: 1 }).players[0];
  readonly ball = new Vector3();
  readonly velocity = new Vector3();
  visible = false;
  frame = 0;
  paused = false;
  slow = false;
  close = false;
  index = 0;
  sign = 1;
  private accumulator = 0;
  get demo(): Demo { return demos[this.index]; }
  get hit(): boolean { return !!(this.demo.stroke || this.demo.delivery) && !this.demo.miss; }
  get serving(): boolean { return !!this.demo.delivery && this.frame < impact; }
  get atImpact(): boolean { return this.hit && this.frame === impact; }
  get length(): number { return this.demo.trick ? 114 : this.demo.stroke || this.demo.delivery ? 132 : 180; }

  constructor(private actors: ModelAvatar[]) { this.reset(); }

  reset(): void {
    this.frame = this.accumulator = 0;
    Object.assign(this.p, new Sim({ seed: 1 }).players[0], { x: 0, z: 0 });
    for (const a of this.actors) {
      a.resetMotion();
      a.rig.socket.visible = true;
    }
    this.sample(0);
  }

  key(code: string, backwards: boolean): void {
    if (code === 'KeyS') this.slow = !this.slow;
    if (code === 'Space') this.paused = !this.paused;
    if (code === 'KeyG') this.close = !this.close;
    if (code === 'Period') { this.paused = true; this.step(); }
    if (code === 'KeyC' && this.hit) {
      this.paused = true;
      this.reset();
      while (this.frame < impact) this.step();
    }
    if (code === 'F9' || code === 'KeyM' || code === 'KeyR') {
      if (code === 'F9') this.index = (this.index + (backwards ? -1 : 1) + demos.length) % demos.length;
      if (code === 'KeyM') this.sign *= -1;
      this.paused = false;
      this.reset();
    }
  }

  tick(dt: number): void {
    if (this.paused) return;
    this.accumulator += dt * fps * (this.slow ? 0.25 : 1);
    while (this.accumulator >= 1) {
      this.accumulator--;
      this.step();
    }
  }

  step(): void {
    if (this.frame >= this.length) { this.reset(); return; }
    this.frame++;
    this.sample(1 / fps);
  }

  private sample(dt: number): void {
    const { demo: d, p, sign } = this;
    const t = this.frame / fps, a = (this.frame - impact) / fps;
    const move = d.move;
    const velocity = ramp(t, 0, 0.37) * (1 - ramp(t, 2.28, 2.82));
    p.endurance = move === 'tired' ? 0.04 : p.enduranceMax;
    p.vx = p.vz = 0;
    p.shuffling = move === 'shuffle' || move === 'set' || (move === 'cut' && a < 0);
    if (move === 'menu') p.face = 0.13 * Math.sin(2 * t);
    if (move === 'walk' || move === 'jog' || move === 'sprint') p.vz = -velocity * (move === 'walk' ? 1.55 : move === 'jog' ? 3.15 : 5.05);
    if (move === 'turn') {
      p.face = sign * 1.1 * Math.sin(2.2 * t);
      p.vz = -3.7 * Math.cos(p.face) * velocity;
      p.vx = 3.7 * Math.sin(p.face) * velocity;
    }
    if (move === 'strafe' || move === 'shuffle') p.vx = sign * velocity * (move === 'strafe' ? 3.25 : 2.45);
    if (move === 'back') p.vz = velocity * 2.45;
    if (move === 'split') p.split = Math.max(0, a < 0 ? 0 : SPLIT_TIME - a);
    if (move === 'brake' || move === 'cut') {
      p.vx = sign * velocity * MathUtils.lerp(move === 'cut' ? 2.55 : 4.7, move === 'cut' ? -4.4 : 0, ramp(a, -0.025, 0.08));
      p.brakeAngle = -sign * Math.PI / 2;
      p.brake = a < 0 ? 0 : Math.max(0, BRAKE_TIME - a);
      p.cut = a < 0 || move === 'brake' ? 0 : Math.max(0, CUT_DURATION - a);
    }
    if (move === 'lunge') {
      p.lungeAngle = sign * 0.61;
      p.lunge = a >= -0.18 && a < -0.015 ? { x: sign, z: -1 } : null;
      p.lungeBonus = a >= -0.015 ? Math.max(0, 1.085 - a) : 0;
      p.vx = p.lunge ? sign * 4.3 : 0;
      p.vz = p.lunge ? -6.2 : 0;
    }
    p.x += p.vx * dt;
    p.z += p.vz * dt;
    advanceMotion(p, dt);
    const serving = this.serving;
    p.delivery = d.delivery ?? 'standard';
    const duration = tossSeconds(p.delivery);
    p.toss = serving && a >= -duration ? 1 + a / duration : -1;
    const wind = d.late ? 0.268 : SWING_START;
    const swing = a + wind;
    p.ready = !!(d.ready || d.stroke || d.delivery) && t > 0.29 && a < (d.delivery ? 0 : -wind);
    p.swingT = (d.stroke || d.delivery && !serving) && swing >= 0 && swing < SWING_TOTAL ? swing : -1;
    p.swingShot = d.stroke ?? 'drive';
    const aim = d.delivery ? serveContact(p.x, p.z, sign > 0 ? 'R' : 'L', d.delivery === 'lob') : undefined;
    this.visible = !!(d.stroke || d.ready || d.delivery || move === 'look');
    const x = sign * (d.x ?? 0.72), y = d.y ?? 0.99;
    if (aim) this.ball.copy(aim);
    else if (move === 'look') this.ball.set(1.28 * Math.sin(2.8 * t), 1.35 + 0.8 * Math.cos(3.2 * t), -0.87);
    else this.ball.set(p.x + x, y, p.z - (d.miss ? 2.1 : 0.44));
    this.velocity.set(0, 0, a <= 0 ? 3.75 : -9);
    if (!serving && !d.ready && move !== 'look') this.ball.z += a * this.velocity.z;
    const pose = d.trick ? celebratePose(d.trick, t) : undefined;
    for (const actor of this.actors) {
      // Skip the hit flash so paused contact is easy to inspect.
      if (this.atImpact) actor.contact(this.ball, d.stroke ?? 'serve', d.volley, d.delivery);
      actor.update(dt, p, this.ball, this.visible && !serving, this.velocity, pose, serving ? aim : undefined);
    }
  }
}
