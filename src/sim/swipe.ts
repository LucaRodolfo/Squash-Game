import { BALL_R, COURT, G, OVERHEAD_Y, SWING_END, SWING_START } from './constants';
import { WALL_TANGENT, wallRestitution } from './ball';
import { V3, clamp } from './math';
import { ShotType, aimFrontWall, launchToward, aimAtPoint, driveToTarget, landing, railAimHeight, shotToTarget } from './shots';

export type Lane = -1 | 0 | 1;
export interface Swipe { lane: Lane; shot: 'drive' | 'drop' | 'lob' }

export type Boast = 'standard' | 'attacking' | 'defensive';
export function boastStyle(shot: Swipe['shot']): Boast {
  return shot === 'lob' ? 'defensive' : shot === 'drop' ? 'attacking' : 'standard';
}

export function boastSide(lane: Lane, x: number): 'left' | 'right' {
  return (lane || x) < 0 ? 'left' : 'right';
}

/** Pick the wall from the actual contact, then solve the bank accounting for drag and heat. */
export function swipeBoast(style: Boast, lane: Lane, p: V3, heat: number, speed: number): V3 {
  const via = boastSide(lane, p.x);
  const side = via === 'left' ? -1 : 1;
  const attack = style === 'attacking', high = style === 'defensive';
  const height = high ? 2.15 : COURT.TIN + (attack ? 0.19 : 0.55);
  const pace = clamp(speed * (high ? 0.64 : attack ? 0.88 : 0.76), 17, 31);
  // A low or deep contact spends longer in flight after the front wall.
  // Leave more room for the ball to travel across to the opposite nick.
  const across = clamp(1.25 + 0.7 * (p.y - 1) - 0.1 * (p.z - 5), 0.2, 2.45);
  const tx = -side * (high ? 0.35 : attack ? across : across * 0.65);
  return aimFrontWall(p, heat, tx, height, pace, via)
    ?? launchToward(p, { x: 2 * side * COURT.HW - tx, y: height + 0.35, z: BALL_R }, pace);
}

export function rallySwipeType(shot: ShotType, height: number): ShotType {
  return shot === 'drop' && height > OVERHEAD_Y ? 'smash' : shot;
}

/** Mouse coordinates relative to button-down. Ignore hand jitter, then use eight equal sectors. */
export function readSwipe(x: number, y: number): Swipe {
  if (Math.hypot(x, y) < 14) return { lane: 0, shot: 'drive' };
  const diagonal = Math.tan(Math.PI / 8);
  return {
    lane: Math.abs(x) < diagonal * Math.abs(y) ? 0 : x < 0 ? -1 : 1,
    shot: Math.abs(y) < diagonal * Math.abs(x) ? 'drive' : y < 0 ? 'lob' : 'drop',
  };
}

// A front-wall rebound loses more forward than lateral speed. Aim partway
// across the wall so a crosscourt shot reaches its lane on the first bounce.
function wallX(p: V3, laneX: number, depth: number, heat: number): number {
  const run = Math.max(0.04, p.z - BALL_R);
  return p.x + (laneX - p.x) * run / (run + WALL_TANGENT / wallRestitution(heat, 0) * depth);
}

export function swipeShot(type: ShotType, lane: Lane, playerX: number, p: V3, heat: number, speed: number): V3 {
  const x = lane ? lane * 2.85 : playerX;
  const depth = type === 'drop' ? 1.35 : type === 'lob' ? 8.4 : 7.3;
  let tx = wallX(p, x, depth, heat);
  if (type === 'lob') {
    // Set the apex, not a fixed wall height: from the front of the court
    // the lob is still rising when it hits the wall.
    const vy = Math.sqrt(2 * G * (4.35 - p.y));
    const flight = vy / G + Math.sqrt(2 * 4.35 / G);
    const v = { x: (x - p.x) / flight, y: vy, z: -(p.z + depth * 1.95) / flight };
    for (let i = 0; i < 5; i++) {
      const b = landing(p, v, heat);
      if (!b) { v.z *= 0.85; continue; }
      if (Math.hypot(x - b.x, depth - b.z) < 0.08) break;
      v.x += (x - b.x) / flight;
      v.z -= (depth - b.z) * 1.9 / flight;
    }
    return v;
  }
  if (type === 'drop' || type === 'smash') {
    // A smash keeps its pace even when the first bounce is close to the wall.
    const strike = () => type === 'smash'
      ? aimAtPoint(p, heat, { x: tx, y: COURT.TIN + 0.25, z: 0 }, speed * 1.3)
      : shotToTarget(type, p, { x: tx, y: COURT.TIN + 0.2, z: 0 }, heat, speed);
    for (let i = 0; i < 4; i++) {
      const v = strike();
      const b = landing(p, v, heat);
      if (!b || Math.abs(b.x - x) < 0.1) return v;
      tx = wallX(p, x, b.z, heat);
    }
    return strike();
  }
  // Give low contacts extra tin clearance in the front half. Ease the
  // minimum down towards the back, where the length solver sets the height.
  const depthFraction = clamp(p.z / COURT.L, 0, 1);
  const clearance = 0.72 - 0.57 * depthFraction ** 2;
  // Very close to the wall a steep lift would pop up and fall short.
  const minHeight = Math.min(COURT.TIN + clearance, Math.max(COURT.TIN + 0.30, p.y + p.z));
  const drive = () => {
    const y = railAimHeight(p, tx, heat, speed, Math.max(p.y, minHeight));
    return driveToTarget(p, { x: tx, y, z: 0 }, heat, speed);
  };
  const v = drive();
  const bounce = landing(p, v, heat);
  if (!bounce || Math.abs(bounce.x - x) < 0.14) return v;
  tx = wallX(p, x, bounce.z, heat);
  const adjusted = drive();
  const next = landing(p, adjusted, heat);
  return next && Math.abs(next.x - x) < Math.abs(bounce.x - x) ? adjusted : v;
}

/** Judge release against the incoming ball in the moving player's frame.
 * A swing waiting for the ball is early. A ball already going past the
 * player's shoulder is late. A square contact a little ahead is strongest. */
export function swipeError(player: { x: number; z: number; vx: number; vz: number; face: number; swingT: number }, p: V3, v: V3): number {
  const dx = p.x - player.x, dz = p.z - player.z;
  const forward = dx * Math.sin(player.face) - dz * Math.cos(player.face);
  const vx = v.x - player.vx, vz = v.z - player.vz;
  const passing = (dx * vx + dz * vz) / Math.max(2, Math.hypot(vx, vz));
  const wait = clamp((player.swingT - SWING_START - 0.025) / (SWING_END - SWING_START - 0.025), 0, 1);
  const early = Math.max(wait, clamp((-passing - 0.55) / 0.9, 0, 1));
  const late = clamp((passing - 0.22) / 0.95, 0, 1);
  const behind = clamp((0.05 - forward) / 1.1, 0, 1);
  return clamp(early + late * 0.7 + behind * 0.6, 0, 1);
}
