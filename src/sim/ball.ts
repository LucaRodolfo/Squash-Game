import { BALL_R, COURT, DRAG, G } from './constants';
import { V3, clone, len } from './math';

export type Surface = 'front' | 'left' | 'right' | 'back' | 'ceiling' | 'floor';

export interface BallState {
  p: V3;
  v: V3;
  /** 0 = cold and dead, 1 = hot and lively. Rises with impacts, cools slowly. */
  heat: number;
  resting: boolean;
}

export interface Contact {
  surface: Surface;
  p: V3;
  /** Speed along the surface normal at impact. */
  speed: number;
  /** True when the ball has stopped bouncing and is rolling (treated as dead). */
  dead?: boolean;
}

export const newBall = (heat = 0.5): BallState => ({ p: { x: 0, y: 1, z: 5 }, v: { x: 0, y: 0, z: 0 }, heat, resting: false });
export const copyBall = (b: BallState): BallState => ({ p: clone(b.p), v: clone(b.v), heat: b.heat, resting: b.resting });

const XMIN = -COURT.HW + BALL_R;
const XMAX = COURT.HW - BALL_R;
const ZMIN = BALL_R;
const ZMAX = COURT.L - BALL_R;
const YMIN = BALL_R;
const YMAX = COURT.CEILING - BALL_R;

export const WALL_TANGENT = 0.92;
export function wallRestitution(heat: number, vn: number): number {
  return (0.5 + 0.12 * heat) * (1 - 0.003 * Math.min(vn, 45));
}
function floorRestitution(heat: number, vn: number): number {
  return (0.43 + 0.12 * heat) * (1 - 0.004 * Math.min(vn, 30));
}

/**
 * Advance the ball by dt. Collisions with the six court planes are swept analytically
 * (time of impact inside the step), so a fast ball can never tunnel through a wall.
 */
export function stepBall(b: BallState, dt: number, contacts: Contact[] | null): void {
  const p = b.p;
  const v = b.v;
  if (b.resting) {
    const sp = Math.hypot(v.x, v.z);
    if (sp > 1e-4) {
      const dec = Math.min(sp, 1.6 * dt);
      v.x -= (v.x / sp) * dec;
      v.z -= (v.z / sp) * dec;
      p.x += v.x * dt;
      p.z += v.z * dt;
      if (p.x < XMIN) { p.x = XMIN; v.x = -v.x * 0.4; }
      if (p.x > XMAX) { p.x = XMAX; v.x = -v.x * 0.4; }
      if (p.z < ZMIN) { p.z = ZMIN; v.z = -v.z * 0.4; }
      if (p.z > ZMAX) { p.z = ZMAX; v.z = -v.z * 0.4; }
    }
    p.y = YMIN;
    return;
  }

  const sp = len(v);
  const k = DRAG * sp * dt;
  v.x -= k * v.x;
  v.y -= k * v.y + G * dt;
  v.z -= k * v.z;

  let rem = dt;
  for (let i = 0; i < 8 && rem > 1e-9; i++) {
    let tHit = rem;
    let surf: Surface | null = null;
    if (v.x < 0) { const t = (XMIN - p.x) / v.x; if (t < tHit) { tHit = t; surf = 'left'; } }
    else if (v.x > 0) { const t = (XMAX - p.x) / v.x; if (t < tHit) { tHit = t; surf = 'right'; } }
    if (v.z < 0) { const t = (ZMIN - p.z) / v.z; if (t < tHit) { tHit = t; surf = 'front'; } }
    else if (v.z > 0) { const t = (ZMAX - p.z) / v.z; if (t < tHit) { tHit = t; surf = 'back'; } }
    if (v.y < 0) { const t = (YMIN - p.y) / v.y; if (t < tHit) { tHit = t; surf = 'floor'; } }
    else if (v.y > 0) { const t = (YMAX - p.y) / v.y; if (t < tHit) { tHit = t; surf = 'ceiling'; } }
    if (tHit < 0) tHit = 0;
    p.x += v.x * tHit;
    p.y += v.y * tHit;
    p.z += v.z * tHit;
    rem -= tHit;
    if (!surf) break;

    let vn: number;
    if (surf === 'floor') {
      vn = -v.y;
      if (vn < 0.45) {
        v.y = 0;
        p.y = YMIN;
        b.resting = true;
        if (contacts) contacts.push({ surface: surf, p: clone(p), speed: vn, dead: true });
        return;
      }
      v.y = vn * floorRestitution(b.heat, vn);
      v.x *= 0.82;
      v.z *= 0.82;
      p.y = YMIN;
    } else if (surf === 'ceiling') {
      vn = v.y;
      v.y = -vn * wallRestitution(b.heat, vn);
      p.y = YMAX;
    } else if (surf === 'left' || surf === 'right') {
      vn = Math.abs(v.x);
      v.x = -v.x * wallRestitution(b.heat, vn);
      v.y *= WALL_TANGENT;
      v.z *= WALL_TANGENT;
      p.x = surf === 'left' ? XMIN : XMAX;
    } else {
      vn = Math.abs(v.z);
      v.z = -v.z * wallRestitution(b.heat, vn);
      v.x *= WALL_TANGENT;
      v.y *= WALL_TANGENT;
      p.z = surf === 'front' ? ZMIN : ZMAX;
    }
    b.heat = Math.min(1, b.heat + 0.0004 * vn);
    if (contacts) contacts.push({ surface: surf, p: clone(p), speed: vn });
  }
}
