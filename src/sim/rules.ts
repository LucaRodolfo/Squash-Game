// Pure rule logic, following the World Squash Singles Rules 2025.
// Rule numbers in comments and in the `rule` strings refer to that document.
import { BallState, Contact, copyBall, stepBall } from './ball';
import { BALL_R, BODY_HIT_R, Box, COURT, PLAYER_H, boxSide, sideOutHeight } from './constants';
import { V3, clone } from './math';

// ---------------------------------------------------------------- flight judging

export interface FlightFlags {
  /** The ball in flight is a serve that the receiver has not yet struck. */
  isServe: boolean;
  serveFrom: Box;
  /** The current shot has reached the front wall legally. */
  reachedFront: boolean;
  /** Floor bounces since the front wall. */
  bounces: number;
  /** Side/back wall touches before the front wall. */
  wallsBeforeFront: number;
}

export const newFlags = (isServe = false, serveFrom: Box = 'R'): FlightFlags => ({
  isServe,
  serveFrom,
  reachedFront: false,
  bounces: 0,
  wallsBeforeFront: 0,
});

export type FlightEndKind = 'fault' | 'down' | 'out' | 'twoBounces';
export interface FlightEnd {
  kind: FlightEndKind;
  detail: string;
}

/** OUT (Appendix 1): hits a wall on or above the out-line. The ceiling is always out. */
export function isOut(c: Contact): boolean {
  switch (c.surface) {
    case 'ceiling':
      return true;
    case 'front':
      return c.p.y >= COURT.FRONT_OUT;
    case 'back':
      return c.p.y >= COURT.BACK_OUT;
    case 'left':
    case 'right':
      return c.p.y >= sideOutHeight(c.p.z);
    default:
      return false;
  }
}

/** Rule 5.7.4: first bounce in the opposite quarter-court without touching any line. */
export function inOppositeQuarter(p: V3, serveFrom: Box): boolean {
  const side = -boxSide(serveFrom);
  return p.x * side > COURT.LINE / 2 && p.z > COURT.SHORT_Z;
}

export const FOOT_R = 0.08;
const FOOT_OFF = 0.2;

/**
 * Where a player's two feet are: either side of the body centre, across the direction they
 * face (0 = the front wall, positive = turned to the right). Left foot first.
 */
export function feetOf(x: number, z: number, face = 0): [{ x: number; z: number }, { x: number; z: number }] {
  const rx = Math.cos(face) * FOOT_OFF;
  const rz = Math.sin(face) * FOOT_OFF;
  return [{ x: x - rx, z: z - rz }, { x: x + rx, z: z + rz }];
}

/** Is this foot wholly inside the service box, touching none of its lines? */
export function footWhollyInBox(foot: { x: number; z: number }, box: Box): boolean {
  const fx = foot.x * boxSide(box); // mirrored so the box is always at +x
  const zMin = COURT.SHORT_Z;
  const zMax = COURT.SHORT_Z + COURT.BOX;
  return fx - FOOT_R > COURT.HW - COURT.BOX && fx + FOOT_R <= COURT.HW && foot.z - FOOT_R > zMin && foot.z + FOOT_R < zMax;
}

/**
 * Rule 5.7.2: at least one foot on the floor inside the service box, no part of that foot
 * touching a boundary line. The other foot may be anywhere.
 */
export function footInBox(x: number, z: number, box: Box, face = 0): boolean {
  return feetOf(x, z, face).some((ft) => footWhollyInBox(ft, box));
}

/**
 * Apply one ball contact to the flight flags. Returns how the flight ended, or null if
 * the ball is still in play. Covers Rule 5.7 (serve), 6.2 (good return) and the
 * DOWN / OUT / NOT UP definitions.
 */
export function judgeContact(f: FlightFlags, c: Contact): FlightEnd | null {
  if (c.surface === 'floor') {
    if (!f.reachedFront) {
      return f.isServe
        ? { kind: 'fault', detail: 'Serve hit the floor before the front wall' }
        : { kind: 'down', detail: 'Ball hit the floor before the front wall' };
    }
    const firstBounce = f.bounces === 0;
    f.bounces += c.dead ? 2 : 1;
    if (f.isServe && firstBounce && !inOppositeQuarter(c.p, f.serveFrom)) {
      return { kind: 'fault', detail: 'Serve did not land in the opposite quarter-court' };
    }
    if (f.bounces >= 2) return { kind: 'twoBounces', detail: 'Ball bounced twice' };
    return null;
  }
  if (isOut(c)) {
    return f.isServe ? { kind: 'fault', detail: 'Serve went out' } : { kind: 'out', detail: 'Ball hit on or above the out-line' };
  }
  if (c.surface === 'front') {
    if (!f.reachedFront) {
      if (f.isServe) {
        if (c.p.y <= COURT.SERVICE_LINE + COURT.LINE) {
          return { kind: 'fault', detail: 'Serve hit on or below the service line' };
        }
        if (Math.abs(c.p.x) >= COURT.HW - BALL_R - 0.004) {
          return { kind: 'fault', detail: 'Serve hit the front and side walls together' };
        }
      } else if (c.p.y <= COURT.TIN) {
        return { kind: 'down', detail: 'Ball hit the tin' };
      }
      f.reachedFront = true;
    }
    return null;
  }
  // side or back wall
  if (!f.reachedFront) {
    if (f.isServe) return { kind: 'fault', detail: 'Serve was not struck directly to the front wall' };
    f.wallsBeforeFront++;
  }
  return null;
}

// ---------------------------------------------------------------- trajectory prediction

export interface TraceSample {
  t: number;
  p: V3;
  v: V3;
  /** A player due to strike could legally hit the ball at this moment. */
  hittable: boolean;
  bounces: number;
}

export interface Trace {
  samples: TraceSample[];
  end: FlightEndKind | 'obstacle' | 'timeout';
  reachedFront: boolean;
  frontPoint: V3 | null;
  wallsBeforeFront: number;
  /** The first floor bounce after the front wall. */
  firstBounce: V3 | null;
  /** Whether the back wall was touched before that first bounce. */
  backBeforeBounce: boolean;
  obstacle: { beforeFront: boolean; wallsBefore: number } | null;
}

export interface Obstacle {
  x: number;
  z: number;
  /** Clearance radius; defaults to the body radius. */
  r?: number;
}

/** Simulate the ball forward under the rules, ignoring players unless an obstacle is given. */
export function trace(
  ball: BallState,
  flags: FlightFlags,
  maxT = 4,
  obstacle: Obstacle | null = null,
  dt = 1 / 120,
  stop: 'front' | 'bounce' | null = null,
  // AI interception needs full samples. Solvers only need the result, and
  // the prediction ribbon can reuse its position buffer at the same timestep.
  record: boolean | V3[] = true,
): Trace {
  const b = copyBall(ball);
  const f: FlightFlags = { ...flags };
  const out: Trace = {
    samples: [],
    end: 'timeout',
    reachedFront: f.reachedFront,
    frontPoint: null,
    wallsBeforeFront: f.wallsBeforeFront,
    firstBounce: null,
    backBeforeBounce: false,
    obstacle: null,
  };
  const path = typeof record === 'boolean' ? null : record;
  let count = 0;
  const append = (p: V3) => {
    const v = path![count] ?? (path![count] = { x: 0, y: 0, z: 0 });
    v.x = p.x; v.y = p.y; v.z = p.z;
    count++;
  };
  if (path) append(b.p);
  const finish = () => {
    if (path) path.length = count;
    return out;
  };
  const contacts: Contact[] = [];
  let backSeen = false;
  for (let t = 0; t < maxT; t += dt) {
    contacts.length = 0;
    stepBall(b, dt, contacts);
    for (const c of contacts) {
      const wasFront = f.reachedFront;
      const end = judgeContact(f, c);
      if (!wasFront && f.reachedFront) {
        out.frontPoint = clone(c.p);
        if (stop === 'front' && !end) {
          out.reachedFront = true;
          out.wallsBeforeFront = f.wallsBeforeFront;
          return finish();
        }
      }
      if (f.reachedFront && c.surface === 'back' && f.bounces === 0) backSeen = true;
      if (c.surface === 'floor' && f.reachedFront && !out.firstBounce) {
        out.firstBounce = clone(c.p);
        out.backBeforeBounce = backSeen;
        if (stop === 'bounce' && !end) {
          out.reachedFront = true;
          out.wallsBeforeFront = f.wallsBeforeFront;
          return finish();
        }
      }
      if (end) {
        out.end = end.kind;
        out.reachedFront = f.reachedFront;
        out.wallsBeforeFront = f.wallsBeforeFront;
        return finish();
      }
    }
    if (obstacle && b.p.y < PLAYER_H && Math.hypot(b.p.x - obstacle.x, b.p.z - obstacle.z) < (obstacle.r ?? BODY_HIT_R) + BALL_R) {
      out.end = 'obstacle';
      out.obstacle = { beforeFront: !f.reachedFront, wallsBefore: f.wallsBeforeFront };
      out.reachedFront = f.reachedFront;
      out.wallsBeforeFront = f.wallsBeforeFront;
      return finish();
    }
    if (path) append(b.p);
    else if (record) out.samples.push({ t: t + dt, p: clone(b.p), v: clone(b.v), hittable: f.reachedFront && f.bounces <= 1, bounces: f.bounces });
  }
  out.reachedFront = f.reachedFront;
  out.wallsBeforeFront = f.wallsBeforeFront;
  return finish();
}

/** A GOOD RETURN (Appendix 1): reaches the front wall legally and never goes out. */
export function traceIsGood(tr: Trace): boolean {
  return tr.reachedFront && tr.end !== 'out' && tr.end !== 'down' && tr.end !== 'fault';
}

// ---------------------------------------------------------------- Rule 9: ball hitting a player

export type Award = 'striker' | 'nonStriker' | 'let';
export interface Decision {
  award: Award;
  rule: string;
  reason: string;
}

/** Rule 9.1: the ball, on its way to the front wall, hits the non-striker. */
export function decideBallHitsNonStriker(c: {
  wouldBeGood: boolean;
  direct: boolean;
  winning: boolean;
  turned: boolean;
  furtherAttempt: boolean;
}): Decision {
  if (!c.wouldBeGood) return { award: 'nonStriker', rule: '9.1.1', reason: 'The return would not have been good' };
  if (c.turned) return { award: 'nonStriker', rule: '9.1.5', reason: 'The striker had turned' };
  if (c.furtherAttempt) return { award: 'let', rule: '9.1.4', reason: 'The striker was making a further attempt' };
  if (c.direct) return { award: 'striker', rule: '9.1.2', reason: 'The ball was going directly to the front wall' };
  if (c.winning) return { award: 'striker', rule: '9.1.3', reason: 'It would have been a winning return' };
  return { award: 'let', rule: '9.1.3', reason: 'The ball was going to another wall first' };
}

/** Rule 9.2: the ball, on its return from the front wall, hits a player before bouncing twice. */
export function decideBallHitsOnReturn(c: {
  hit: 'striker' | 'nonStriker';
  strikerAttempts: number;
  strikerCausedIt: boolean;
  strikerCouldReturn: boolean;
  /** Result of applying Rule 8 if the striker was hit while being interfered with. */
  interference: InterferenceResult | null;
}): Decision {
  if (c.hit === 'nonStriker') {
    if (c.strikerAttempts === 0) {
      if (c.strikerCausedIt) return { award: 'let', rule: '9.2.1', reason: "The striker's position caused the non-striker to be hit" };
      return { award: 'striker', rule: '9.2.1', reason: 'The ball hit the non-striker before the striker played it' };
    }
    if (c.strikerCouldReturn) return { award: 'let', rule: '9.2.2', reason: 'The ball hit the non-striker after an attempt' };
    return { award: 'nonStriker', rule: '9.2.2', reason: 'The striker could not have made a good return' };
  }
  if (c.interference && c.interference.result !== 'nolet') {
    return {
      award: c.interference.result === 'stroke' ? 'striker' : 'let',
      rule: '9.2.3 / ' + c.interference.rule,
      reason: c.interference.reason,
    };
  }
  return { award: 'nonStriker', rule: '9.2.3', reason: 'The ball hit the striker' };
}

// ---------------------------------------------------------------- Rule 8: interference

export interface InterferenceCtx {
  /** The striker could have reached the ball and made a good return. */
  couldReturn: boolean;
  /** The striker was making every effort to get to and play the ball (8.8.1). */
  strikerEffort: boolean;
  /** The opponent was making every effort to clear (8.1). */
  opponentEffort: boolean;
  /** The opponent had no time to avoid the interference (8.12.1, 8.13.2). */
  opponentNoTime: boolean;
  /** Access to the ball along the direct path (8.8). */
  access: 'none' | 'minimal' | 'blocked';
  /** Room for a reasonable swing (8.9). */
  swing: 'none' | 'affected' | 'prevented';
  /** Freedom to hit the front wall (8.11). 'direct' = the ball would hit the opponent on a direct path. */
  frontWall: 'none' | 'direct' | 'viaSideWall';
  turned: boolean;
  furtherAttempt: boolean;
  /** The striker swung at the ball while already being interfered with, and only then asked (8.6.3). */
  playedOn: boolean;
  /** The striker would have made a winning return. */
  winning: boolean;
}

export interface InterferenceResult {
  result: 'nolet' | 'let' | 'stroke';
  rule: string;
  reason: string;
}

/** The automatic referee's decision on a request for a let (Rule 8.6 to 8.13). */
export function decideInterference(c: InterferenceCtx): InterferenceResult {
  const any = c.access !== 'none' || c.swing !== 'none' || c.frontWall !== 'none';
  if (!any) return { result: 'nolet', rule: '8.6.1', reason: 'There was no interference' };
  if (!c.couldReturn) return { result: 'nolet', rule: '8.6.2', reason: 'The striker could not have made a good return' };

  // 8.12 and 8.13 add to the general provisions; where they say nothing, 8.6 still applies.
  if (c.furtherAttempt) {
    if (c.opponentNoTime) return { result: 'let', rule: '8.12.1', reason: 'Further attempt: the opponent had no time to clear' };
    if (c.frontWall === 'direct') return { result: 'let', rule: '8.11.1', reason: 'Front-wall interference on a further attempt' };
  }
  if (c.playedOn) return { result: 'nolet', rule: '8.6.3', reason: 'The striker played on beyond the interference' };
  if (c.turned) {
    if (c.swing === 'prevented') return { result: 'stroke', rule: '8.13.1', reason: 'The swing was prevented after turning' };
    if (c.opponentNoTime) return { result: 'let', rule: '8.13.2', reason: 'The opponent had no time to clear after the striker turned' };
    if (c.frontWall === 'direct') return { result: 'let', rule: '8.11.1', reason: 'Front-wall interference after turning' };
  }
  if (c.frontWall === 'direct') {
    return { result: 'stroke', rule: '8.11.1', reason: 'The ball would have hit the opponent on a direct path to the front wall' };
  }
  if (c.frontWall === 'viaSideWall') {
    return c.winning
      ? { result: 'stroke', rule: '8.11.3', reason: 'A winning return via the side wall was blocked' }
      : { result: 'let', rule: '8.11.3', reason: 'The opponent blocked a shot going via the side wall' };
  }
  if (c.swing === 'prevented') {
    return { result: 'stroke', rule: '8.9.2', reason: "The swing was prevented by the opponent's position" };
  }
  if (c.swing === 'affected') {
    if (c.winning) return { result: 'stroke', rule: '8.9.1', reason: 'The swing was affected on a winning return' };
    if (!c.opponentEffort) return { result: 'stroke', rule: '8.6.5', reason: 'The opponent was not making every effort to clear' };
    return { result: 'let', rule: '8.9.1', reason: 'The swing was affected by the opponent' };
  }
  // access
  if (c.access === 'minimal') return { result: 'nolet', rule: '8.6.4', reason: 'The interference was minimal' };
  if (!c.strikerEffort) return { result: 'nolet', rule: '8.8.1', reason: 'The striker did not make every effort to reach the ball' };
  if (c.winning) return { result: 'stroke', rule: '8.6.7', reason: 'The striker would have made a winning return' };
  if (!c.opponentEffort) return { result: 'stroke', rule: '8.6.5', reason: 'The opponent was not making every effort to clear' };
  return { result: 'let', rule: '8.6.6', reason: 'The opponent was in the way but making every effort to clear' };
}

// ---------------------------------------------------------------- Rule 2: scoring and the Marker's calls

/** Rule 2.2: a game is to 11, but from 10-all a player must lead by 2. */
export function gameWon(a: number, b: number): boolean {
  return a >= 11 && a - b >= 2;
}

const numWord = (n: number): string => (n === 0 ? 'love' : String(n));

/** Appendix 2: the server's score is always called first. */
export function scoreCall(server: number, receiver: number): string {
  if (server === receiver) return `${numWord(server)}-all`;
  return `${numWord(server)}–${numWord(receiver)}`;
}

/** "Smith leads 2 games to 1" / "2 games all". */
export function gamesCall(games: [number, number], names: [string, string]): string {
  if (games[0] === games[1]) return `${games[0]} ${games[0] === 1 ? 'game' : 'games'} all`;
  const lead = games[0] > games[1] ? 0 : 1;
  const hi = games[lead];
  const lo = games[1 - lead];
  const verb = names[lead] === 'You' ? 'lead' : 'leads';
  return `${names[lead]} ${verb} ${hi} ${hi === 1 ? 'game' : 'games'} to ${numWord(lo)}`;
}
