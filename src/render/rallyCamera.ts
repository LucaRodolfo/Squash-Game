import { MathUtils, type PerspectiveCamera } from 'three';
import { COURT, PLAYER_R } from '../sim/constants';
import type { Sim } from '../sim/sim';

const HOME_Z = COURT.L + 6.3;
const HOME_Y = 5;
const PITCH = Math.atan2(HOME_Y - 1.25, HOME_Z - 3);
const SIN = Math.sin(PITCH), COS = Math.cos(PITCH);
const { smoothstep, clamp } = MathUtils;

/** Translate parallel to the court and along the optical axis. Keep the
 * original pitch and field of view so the rails and aiming axes stay stable. */
export class RallyCamera {
  dynamic = true;
  shakeEnabled = true;
  private lateral = 0;
  private push = 0;
  private speed = 0;
  private impact = 0;
  private side = 0;
  private age = 0;

  reset(): void {
    this.lateral = this.push = this.speed = this.impact = 0;
  }

  hit(speed: number, sideways: number, smash: boolean, scale: number): void {
    const power = smoothstep(speed, 27, 44);
    const strength = (smash ? 0.55 + 0.45 * power : 0.48 * power) * scale;
    this.kick(strength, clamp(sideways / 12, -1, 1));
  }

  kick(strength: number, side = 0): void {
    if (!this.shakeEnabled || strength <= 0) return;
    this.impact = Math.min(strength, 1.25);
    this.side = side;
    this.age = 0;
  }

  update(camera: PerspectiveCamera, sim: Sim, dt: number, minimalEffects: boolean): void {
    let travel = 0;
    if (this.dynamic) {
      const a = sim.players[0], b = sim.soloPractice ? a : sim.players[1];
      const live = sim.phase === 'live';
      const ball = sim.ball.p;
      const visible = live && sim.ballVisible;
      // Players drive the framing. Give the ball only a small share so a
      // crosscourt shot doesn't whip the view across the court.
      const centre = (a.x + b.x) * 0.5;
      const focus = visible ? centre * 0.82 + ball.x * 0.18 : centre;
      const pan = live ? focus * 0.13 : 0;
      this.lateral += (pan - this.lateral) * (1 - Math.exp(-dt * 4.5));

      // Leave room for the return before a fast rail reaches the back wall.
      const incoming = visible ? ball.z + Math.max(0, sim.ball.v.z) * 0.22 : 0;
      const deep = Math.max(a.z, b.z, Math.min(incoming, COURT.L - 0.8));
      const target = live ? 1.55 * (1 - smoothstep(deep, 3.3, 6.7))
        - 0.78 * smoothstep(deep, 7.1, COURT.L) : 0;
      // Critically damp the zoom. A rebound can reverse the target in one
      // frame, but the camera should decelerate before changing direction.
      const rate = target < this.push ? 10 : 5;
      const decay = Math.exp(-dt * rate);
      const offset = this.push - target;
      const change = (this.speed + rate * offset) * dt;
      this.push = target + (offset + change) * decay;
      this.speed = (this.speed - rate * change) * decay;

      // In camera space a forward move only reduces depth. Limit it by the
      // projected margins at the nearest feet and at the ball, even for a
      // sudden change of possession or a corrected network position.
      const tan = Math.tan(camera.fov * Math.PI / 360);
      const width = tan * camera.aspect * 0.92;
      const rear = HOME_Z - COURT.L;
      const retreat = Math.max(0, (COURT.HW + 0.5) / width - (rear * COS + (HOME_Y - 2.4) * SIN));
      const feet = HOME_Z - (Math.max(a.z, b.z) + PLAYER_R);
      const floorLimit = feet * COS + HOME_Y * SIN - (HOME_Y * COS - feet * SIN) / (0.91 * tan);
      const edge = Math.max(Math.abs(a.x - this.lateral), Math.abs(b.x - this.lateral)) + PLAYER_R;
      const sideLimit = feet * COS + (HOME_Y - 2.4) * SIN - edge / width;
      let limit = Math.min(floorLimit, sideLimit);
      if (visible) {
        const dy = HOME_Y - ball.y, dz = HOME_Z - ball.z;
        const horizontal = Math.abs(ball.x - this.lateral) / width;
        const vertical = Math.abs(dz * SIN - dy * COS) / (0.93 * tan);
        limit = Math.min(limit, dz * COS + dy * SIN - Math.max(horizontal, vertical));
      }
      if (this.push > limit + retreat) {
        this.push = limit + retreat;
        this.speed = Math.min(0, this.speed);
      }
      travel = this.push - retreat;
    } else {
      this.lateral = this.push = this.speed = 0;
    }

    // One short recoil, with a smooth attack and no oscillation. Shake and
    // rally tracking are independent settings.
    if (!this.shakeEnabled || minimalEffects) this.impact = 0;
    let pulse = 0;
    if (this.impact > 0) {
      this.age += dt;
      const t = this.age / 0.035;
      pulse = this.impact * t * Math.exp(1 - t);
      if (this.age > 0.35) this.impact = 0;
    }
    camera.position.set(this.lateral + this.side * pulse * 0.042,
      HOME_Y - travel * SIN + pulse * 0.043, HOME_Z - travel * COS + pulse * 0.08);
    camera.rotation.set(-PITCH, 0, 0);
  }
}
