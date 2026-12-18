// Turning an intended shot into a launch velocity.
import { BallState, Contact, stepBall } from './ball';
import { BALL_R, Box, COURT, DT, G, boxSide } from './constants';
import { RNG, V3, clamp, clone } from './math';
import { newFlags, trace } from './rules';

export type ShotType = 'drive' | 'drop' | 'lob' | 'boast' | 'smash';
export type Via = 'direct' | 'left' | 'right';

/** Ballistic launch (no drag) from p to target at the given speed, low trajectory. */
export function launchToward(p: V3, target: V3, speed: number): V3 {
  const dx = target.x - p.x;
  const dz = target.z - p.z;
  const d = Math.max(0.05, Math.hypot(dx, dz));
  const h = target.y - p.y;
  let s = speed;
  let disc = s ** 4 - G * (G * d * d + 2 * h * s * s);
  while (disc < 0 && s < 80) {
    s *= 1.08;
    disc = s ** 4 - G * (G * d * d + 2 * h * s * s);
  }
  const tan = disc >= 0 ? (s * s - Math.sqrt(disc)) / (G * d) : 1;
  const ang = Math.atan(tan);
  const vh = s * Math.cos(ang);
  return { x: (dx / d) * vh, y: s * Math.sin(ang), z: (dz / d) * vh };
}

const ballAt = (p: V3, v: V3, heat: number): BallState => ({ p: { ...p }, v: { ...v }, heat, resting: false });

/**
 * Find a launch velocity that makes the ball meet the front wall at (tx, ty), either directly
 * or after one side wall (a boast). Corrects for drag and wall losses by simulating the flight.
 */
export function aimFrontWall(p: V3, heat: number, tx: number, ty: number, speed: number, via: Via = 'direct'): V3 | null {
  const wallX = via === 'left' ? -COURT.HW : COURT.HW;
  const virt = { x: via === 'direct' ? tx : 2 * wallX - tx, y: ty, z: BALL_R };
  let s = speed;
  let v = launchToward(p, virt, s);
  for (let i = 0; i < 7; i++) {
    const tr = trace(ballAt(p, v, heat), newFlags(), 3, null, 1 / 120, 'front', false);
    if (!tr.frontPoint) {
      // fell short or went out: hit harder and a little higher
      s *= 1.12;
      virt.y += 0.12;
      v = launchToward(p, virt, s);
      continue;
    }
    const ex = tr.frontPoint.x - tx;
    const ey = tr.frontPoint.y - ty;
    if (Math.abs(ex) < 0.02 && Math.abs(ey) < 0.02) return v;
    virt.x += via === 'direct' ? -ex : ex;
    virt.y -= ey;
    v = launchToward(p, virt, s);
  }
  const check = trace(ballAt(p, v, heat), newFlags(), 3, null, 1 / 120, 'front', false);
  return check.frontPoint ? v : null;
}

/** Where a shot first bounces after the front wall. z is "unfolded" past the back wall if it got there first. */
export function landing(p: V3, v: V3, heat: number): { x: number; z: number } | null {
  const tr = trace(ballAt(p, v, heat), newFlags(), 4, null, 1 / 120, 'bounce', false);
  if (!tr.firstBounce) return null;
  const z = tr.backBeforeBounce ? 2 * COURT.L - tr.firstBounce.z : tr.firstBounce.z;
  return { x: tr.firstBounce.x, z };
}

/**
 * Find a direct shot that meets the front wall at height ty and first bounces near (lx, lz).
 * Used for lobs, serves and the AI's length shots.
 */
export function solveToLanding(p: V3, heat: number, ty: number, lx: number, lz: number, speed0: number): V3 | null {
  let s = speed0;
  let best: V3 | null = null;
  for (let outer = 0; outer < 6; outer++) {
    let lo = -COURT.HW + 0.15;
    let hi = COURT.HW - 0.15;
    let v: V3 | null = null;
    let land: { x: number; z: number } | null = null;
    for (let k = 0; k < 9; k++) {
      const tx = (lo + hi) / 2;
      v = aimFrontWall(p, heat, tx, ty, s);
      land = v ? landing(p, v, heat) : null;
      if (!v || !land) break;
      if (land.x < lx) lo = tx;
      else hi = tx;
    }
    if (!v || !land) {
      s *= 1.15;
      continue;
    }
    best = v;
    if (Math.abs(land.z - lz) < 0.2) break;
    s *= clamp(Math.sqrt(lz / Math.max(0.5, land.z)), 0.8, 1.25);
  }
  return best;
}

export interface ShotPlan {
  v: V3;
  via: Via;
}

/**
 * The shot a player gets from the controls: aimX in [-1, 1] picks the side of the front wall,
 * aimY in [0, 1] raises the target within the band that suits the shot type.
 */
export function makeShot(type: ShotType, p: V3, aimX: number, aimY: number, heat: number): ShotPlan {
  const ax = clamp(aimX, -1, 1);
  const ay = clamp(aimY, 0, 1);
  const tx = ax * 2.9;
  const D = Math.hypot(tx - p.x, p.z);
  let v: V3 | null = null;
  let via: Via = 'direct';
  if (type === 'drop') {
    v = aimFrontWall(p, heat, tx, 0.6 + ay * 0.3, clamp(7.5 + 1.0 * D, 8, 17));
  } else if (type === 'lob') {
    v = solveToLanding(p, heat, 3.3 + ay * 0.6, clamp(ax * 2.7, -2.7, 2.7), 8.5, 13);
  } else if (type === 'boast') {
    const side = Math.abs(ax) > 0.15 ? Math.sign(ax) : p.x >= 0 ? 1 : -1;
    via = side > 0 ? 'right' : 'left';
    v = aimFrontWall(p, heat, -side * 1.6, 0.85 + ay * 0.5, 25, via);
    if (!v) via = 'direct';
  }
  if (!v) {
    // a drive: ease off the pace if full power would carry the ball out off the back wall
    for (const sp of type === 'drive' ? [31, 27, 23, 19, 16] : [24, 19, 15]) {
      const cand = aimFrontWall(p, heat, tx, 0.8 + ay * 1.3, sp);
      if (!cand) continue;
      v = cand;
      const tr = trace(ballAt(p, cand, heat), newFlags(), 4, null, 1 / 120, null, false);
      if (tr.end !== 'out') break;
    }
  }
  if (!v) v = launchToward(p, { x: tx, y: 1.6, z: BALL_R }, 28);
  return { v, via };
}

export type ServeType = 'lob' | 'standard' | 'power';

/** A serve from the given box that should land in the opposite quarter-court. */
/** A normal serve is struck overhead and travels down to the front wall; a lob serve is underarm. */
export const SERVE_CONTACT_Y = 2.6;
/** The hardest a normal serve is hit (a power serve adds to this). */
export const SERVE_MAX_SPEED = 38;
export const SERVE_LOB_CONTACT_Y = 1.2;
/** Midway between the floor and the front-wall out line. */
export const SERVE_AIM_Y = COURT.FRONT_OUT / 2;

/** Where the server's racket meets the ball. */
export function serveContact(x: number, z: number, box: Box, lob: boolean): V3 {
  return { x: x - boxSide(box) * 0.25, y: lob ? SERVE_LOB_CONTACT_Y : SERVE_CONTACT_Y, z: z - 0.35 };
}

export function makeServe(type: ServeType, p: V3, box: Box, aimX: number, heat: number): V3 {
  const side = -boxSide(box); // the side the serve must land on
  const want = clamp(2.2 + aimX * side * 0.8, 0.7, 2.8);
  let fallback: V3 | null = null;
  // pull the target in from the walls until the serve is a good one
  for (let k = 0; k < 5; k++) {
    const lx = side * Math.max(0.6, want - k * 0.35);
    const dz = k * 0.25;
    let v: V3 | null;
    if (type === 'lob') v = solveToLanding(p, heat, 3.7, lx, 8.4 - dz, 13);
    else if (type === 'power') v = solveToLanding(p, heat, 2.15, lx, 7.9 - dz, 30);
    else v = solveToLanding(p, heat, 2.3, lx, 7.3 - dz, 24);
    if (!v) continue;
    fallback = fallback ?? v;
    const tr = trace(ballAt(p, v, heat), newFlags(true, box), 4, null, 1 / 120, null, false);
    if (tr.end === 'twoBounces') return v;
  }
  return fallback ?? launchToward(p, { x: side * 0.4, y: 2.8, z: BALL_R }, 16);
}

/** Add execution error: sigma is the standard deviation of the angular error in radians. */
export function perturb(v: V3, sigma: number, rng: RNG): V3 {
  const sp = Math.hypot(v.x, v.y, v.z);
  const yaw = Math.atan2(v.x, -v.z) + rng.gauss() * sigma;
  const pitch = Math.asin(clamp(v.y / sp, -1, 1)) + rng.gauss() * sigma * 0.7;
  const s = sp * (1 + rng.gauss() * sigma * 1.2);
  const ch = Math.cos(pitch) * s;
  return { x: Math.sin(yaw) * ch, y: Math.sin(pitch) * s, z: -Math.cos(yaw) * ch };
}

// ---------------------------------------------------------------- free aiming

export type WallName = 'front' | 'right' | 'back' | 'left';
export interface AimPoint {
  p: V3;
  surface: WallName;
}

/**
 * Where a player standing at (x, z) is aiming: a horizontal ray in direction `yaw`
 * (0 = straight at the front wall, positive = to the right, pi = the back wall) meets a wall,
 * and the aimpoint sits on that wall at height h. Any height is allowed: the tin, above the
 * out-lines, anywhere.
 */
export function aimPointFrom(x: number, z: number, yaw: number, h: number): AimPoint {
  const dx = Math.sin(yaw);
  const dz = -Math.cos(yaw);
  let best = Infinity;
  let surface: WallName = 'front';
  const tryWall = (t: number, s: WallName): void => {
    if (t > 1e-6 && t < best) { best = t; surface = s; }
  };
  if (dz < -1e-9) tryWall((0 - z) / dz, 'front');
  if (dz > 1e-9) tryWall((COURT.L - z) / dz, 'back');
  if (dx > 1e-9) tryWall((COURT.HW - x) / dx, 'right');
  if (dx < -1e-9) tryWall((-COURT.HW - x) / dx, 'left');
  if (!isFinite(best)) best = 0;
  const p = {
    x: clamp(x + dx * best, -COURT.HW, COURT.HW),
    y: clamp(h, 0.02, COURT.CEILING - 0.02),
    z: clamp(z + dz * best, 0, COURT.L),
  };
  return { p, surface };
}

/** The yaw that points from (x, z) at a wall point; the inverse of aimPointFrom. */
export function yawTo(x: number, z: number, tx: number, tz: number): number {
  return Math.atan2(tx - x, -(tz - z));
}

/**
 * A launch velocity whose first contact with the court is the target point, whatever surface
 * it is on. Unlike aimFrontWall this never "helps": aim at the tin and the ball hits the tin.
 */
export function aimAtPoint(p: V3, heat: number, target: V3, speed: number): V3 {
  const lim = (v: number, lo: number, hi: number): number => clamp(v, lo + BALL_R, hi - BALL_R);
  const T = { x: lim(target.x, -COURT.HW, COURT.HW), y: lim(target.y, 0, COURT.CEILING), z: lim(target.z, 0, COURT.L) };
  const virt = { ...T };
  let s = speed;
  let v = launchToward(p, virt, s);
  for (let i = 0; i < 8; i++) {
    const b = ballAt(p, v, heat);
    const contacts: Contact[] = [];
    for (let k = 0; k < 480 && contacts.length === 0; k++) stepBall(b, 1 / 120, contacts);
    const c = contacts[0];
    if (!c) break;
    if (c.surface === 'floor' && T.y > 0.1) {
      // fell short of the wall: it needs more pace to get there
      s *= 1.12;
      v = launchToward(p, virt, s);
      continue;
    }
    const ex = c.p.x - T.x, ey = c.p.y - T.y, ez = c.p.z - T.z;
    if (Math.hypot(ex, ey, ez) < 0.015) break;
    virt.x -= ex; virt.y -= ey; virt.z -= ez;
    v = launchToward(p, virt, s);
  }
  return v;
}

/**
 * Choose the pace of a shot to a front-wall target so that it first bounces as near to depth
 * lz as it can without carrying out of court off the side or back wall.
 */
function paceForDepth(p: V3, heat: number, target: V3, s0: number, lz: number, sMax = Infinity): V3 {
  let s = s0;
  let v = aimAtPoint(p, heat, target, s);
  if (target.z > 0.1) return v;
  let good: V3 | null = null;
  for (let i = 0; i < 10; i++) {
    const land = landing(p, v, heat);
    if (!land) {
      // carried out: the last pace that stayed in is the answer; otherwise keep easing off
      if (good) return good;
      s *= 0.9;
    } else {
      good = v;
      if (land.z >= lz - 0.3 || s >= sMax) break;
      s = Math.min(sMax, s * clamp(Math.sqrt(lz / Math.max(0.5, land.z)), 1.04, 1.18));
    }
    v = aimAtPoint(p, heat, target, s);
  }
  return good ?? v;
}

/** Where a plain drive is meant to die: its first bounce about three quarters of the way back. */
export const DRIVE_DEPTH = COURT.L * 0.75;
const DRIVE_DEPTH_SLACK = 0.25;
const DRIVE_MIN_SPEED = 7;

/**
 * A drive to an aimpoint at no more than the player's own pace. Hit flat out from the front of
 * the court a drive carries to the back wall or out, so the pace is eased off until the first
 * bounce comes at about DRIVE_DEPTH. A drive that lands shorter than that at full pace (a low
 * one, or one from deep in the court) is left at full pace: strength is the ceiling.
 */
export function driveToTarget(p: V3, target: V3, heat: number, driveSpeed: number): V3 {
  const full = aimAtPoint(p, heat, target, driveSpeed);
  if (target.z > 0.1) return full; // boasts and back-wall shots are not length shots
  // null = out of court, which counts as far too long
  const depth = (v: V3): number => landing(p, v, heat)?.z ?? Infinity;
  const dFull = depth(full);
  if (dFull <= DRIVE_DEPTH + DRIVE_DEPTH_SLACK) return full;
  let lo = Math.min(DRIVE_MIN_SPEED, driveSpeed), hi = driveSpeed;
  let best = full, bestErr = Math.abs(dFull - DRIVE_DEPTH), bestS = driveSpeed;
  for (let i = 0; i < 8; i++) {
    const s = (lo + hi) / 2;
    const v = aimAtPoint(p, heat, target, s);
    const d = depth(v);
    const err = Math.abs(d - DRIVE_DEPTH);
    if (err < bestErr) { best = v; bestErr = err; bestS = s; }
    if (err < 0.1) break;
    if (d > DRIVE_DEPTH) hi = s; else lo = s;
  }
  // A steep shot from close to the front wall cannot reach the mark at all: any more pace and
  // it sails out. Then the search has stopped on the edge of going out, so step back from it.
  if (bestErr > DRIVE_DEPTH_SLACK) {
    for (let i = 0; i < 6; i++) {
      const tr = trace(ballAt(p, aimAtPoint(p, heat, target, bestS * 1.06), heat), newFlags(), 4, null, DT, 'bounce', false);
      if (tr.firstBounce) break;
      bestS *= 0.95;
      best = aimAtPoint(p, heat, target, bestS);
    }
  }
  return best;
}

/** A rail set-up never aims higher than this: above it a drive turns into a slow, floating ball. */
export const RAIL_MAX_HEIGHT = 1.7;
const RAIL_MIN_HEIGHT = COURT.TIN + 0.15;
const RAIL_REACH_HEIGHT = 3.0;

/**
 * The front-wall height for a rail set up by a shuffle or a lunge. It follows the ball's height,
 * but only inside the band that makes a length drive from where the player stands: not so low
 * that even a flat-out drive dies well short of DRIVE_DEPTH (near the front wall a low aim is a
 * bullet into the bottom of the wall), and not above RAIL_MAX_HEIGHT unless the length needs it.
 */
export function railAimHeight(from: V3, tx: number, heat: number, driveSpeed: number, ballY: number): number {
  const reaches = (h: number): boolean => {
    const land = landing(from, aimAtPoint(from, heat, { x: tx, y: h, z: 0 }, driveSpeed), heat);
    return !land || land.z >= DRIVE_DEPTH - 0.5;
  };
  // the lowest aim that still makes the length; a ball taken high needs a higher one than the cap
  let lo = RAIL_MIN_HEIGHT, hi = RAIL_REACH_HEIGHT;
  if (!reaches(lo)) {
    for (let i = 0; i < 7; i++) {
      const m = (lo + hi) / 2;
      if (reaches(m)) hi = m; else lo = m;
    }
    lo = hi;
  }
  return Math.max(lo, Math.min(ballY, RAIL_MAX_HEIGHT));
}

/**
 * The player's shot to an aimpoint. A plain swing is a rail (drive) at up to the player's own
 * pace; holding the drop or lob modifier changes the pace and arc to the same target.
 */
export function shotToTarget(type: ShotType, p: V3, target: V3, heat: number, driveSpeed: number): V3 {
  if (type === 'drop') {
    const D = Math.hypot(target.x - p.x, target.z - p.z);
    return aimAtPoint(p, heat, target, clamp(7 + D, 7.5, 16));
  }
  if (type === 'lob') return paceForDepth(p, heat, target, 12.5, 8.4);
  return driveToTarget(p, target, heat, driveSpeed);
}

/** A serve to an aimpoint: normal, short (drop modifier) or deep and high (lob modifier). */
export function serveToTarget(type: ShotType, p: V3, target: V3, heat: number): V3 {
  // a normal serve is hit down from overhead: it comes off the wall falling, so it is aimed to
  // die around the back of the service box rather than in the back corner, at a sane pace
  if (type === 'lob') return paceForDepth(p, heat, target, 15, 9.0);
  return paceForDepth(p, heat, target, 18, type === 'drop' ? 6.3 : 7.3, SERVE_MAX_SPEED);
}

/** Would this serve be good: front wall above the service line, first bounce in the opposite quarter? */
export function serveIsGood(p: V3, v: V3, heat: number, box: Box): boolean {
  // stepped exactly as the simulation steps the ball, so the answer matches what will happen
  const tr = trace({ p: clone(p), v: clone(v), heat, resting: false }, newFlags(true, box), 4, null, DT, 'bounce', false);
  return !!tr.firstBounce && tr.end === 'timeout';
}

/** How much faster a power serve leaves the racket, at most. */
export const POWER_SERVE = 1.4;

/**
 * The serve the player will hit to an aimpoint. A power serve goes to the same aimpoint as
 * hard as it can while still being a good serve (up to POWER_SERVE times the normal pace); if
 * the aim is a fault anyway, it is simply hit harder.
 */
export function serveVelocity(type: ShotType, p: V3, target: V3, heat: number, power: boolean, box: Box): V3 {
  const base = serveToTarget(type, p, target, heat);
  if (!power) return base;
  const s0 = Math.hypot(base.x, base.y, base.z);
  if (!serveIsGood(p, base, heat, box)) return aimAtPoint(p, heat, target, s0 * 1.25);
  // the hardest pace that is good with something in hand: a touch harder must be good too
  for (let k = POWER_SERVE; k > 1.04; k -= 0.05) {
    const v = aimAtPoint(p, heat, target, s0 * k);
    if (serveIsGood(p, v, heat, box) && serveIsGood(p, aimAtPoint(p, heat, target, s0 * (k + 0.06)), heat, box)) return v;
  }
  return base;
}
