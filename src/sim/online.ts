// What two computers tell each other during an online match, and how each side applies it.
// Pure data and functions on a Sim: no sockets, no browser. The host's Sim is the real match; the
// guest's Sim is a "follower" that moves its own player and flies the ball locally between
// snapshots (see the online section of Sim).
import { BallState, Contact, copyBall, stepBall } from './ball';
import type { MotionState, Delivery } from './motion';
import { DT } from './constants';
import { V3, clone } from './math';
import { FlightFlags, judgeContact } from './rules';
import { ShotType } from './shots';
import type { Idx, Phase, Sim, SimEvent, Stats } from './sim';

/** Where a player is and what their body is doing: everything the other screen needs to draw them. */
export interface Pose extends MotionState {
  x: number; z: number; vx: number; vz: number; face: number;
  /** -1 when idle, otherwise seconds into the swing. */
  swingT: number;
  swingShot: ShotType;
  shuffling: boolean;
  cut: number;
  ready: boolean;
  target: V3 | null;
  lunging: boolean;
  lungeBonus: number;
  endurance: number;
}

const r3 = (n: number): number => Math.round(n * 1000) / 1000;

export function poseOf(sim: Sim, i: Idx): Pose {
  const p = sim.players[i];
  return {
    intercept: p.intercept,
    stride: r3(p.stride ?? 0), breathPhase: r3(p.breathPhase), split: r3(p.split),
    brake: r3(p.brake), brakeAngle: r3(p.brakeAngle), lungeAngle: r3(p.lungeAngle),
    toss: r3(p.toss), delivery: p.delivery,
    x: r3(p.x), z: r3(p.z), vx: r3(p.vx), vz: r3(p.vz), face: r3(p.face), swingT: p.swingT < 0 ? -1 : r3(p.swingT), swingShot: p.swingShot,
    shuffling: p.shuffling, ready: p.ready, target: p.aimTarget ? { x: r3(p.aimTarget.x), y: r3(p.aimTarget.y), z: r3(p.aimTarget.z) } : null,
    lunging: !!p.lunge, lungeBonus: r3(p.lungeBonus), endurance: r3(p.endurance), cut: r3(p.cut),
  };
}

/** The host's picture of the match, sent to the guest many times a second. */
export interface Snapshot {
  /** The newest hit or serve claim from the guest that the host has ruled on. */
  ack: number;
  /** For measuring the connection: the guest's own clock from its latest message, and how long the host held it. */
  echo: number;
  hold: number;
  phase: Phase;
  score: [number, number];
  games: [number, number];
  history: [number, number][];
  server: Idx;
  serveBox: 'L' | 'R';
  boxChoice: boolean;
  winner: Idx | null;
  intervalTimer: number;
  lastHitter: Idx;
  flags: FlightFlags;
  ball: { p: V3; v: V3; heat: number; resting: boolean };
  ballVisible: boolean;
  rallyShots: number;
  preServeTime: number;
  /** The host's own player. */
  pose: Pose;
  stats: Stats;
  lastDecision: Sim['lastDecision'];
  /** What happened since the last snapshot: calls, hits, rally and game ends. */
  events: SimEvent[];
}

/** Events only the host can produce, which the guest needs for sound, effects and the scoreboard. */
export const HOST_EVENTS: ReadonlySet<SimEvent['type']> = new Set(['hit', 'bodyHit', 'rallyEnd', 'announce', 'serveSetup', 'gameEnd', 'matchEnd']);

export function takeSnapshot(sim: Sim, host: Idx, events: SimEvent[], ack: number, echo: number, hold: number): Snapshot {
  const b = sim.ball;
  return {
    ack, echo, hold: Math.round(hold),
    phase: sim.phase, score: [sim.score[0], sim.score[1]], games: [sim.games[0], sim.games[1]], history: sim.gameHistory,
    server: sim.server, serveBox: sim.serveBox, boxChoice: sim.boxChoice, winner: sim.winner, intervalTimer: r3(sim.intervalTimer),
    lastHitter: sim.lastHitter, flags: sim.flags,
    ball: { p: { x: r3(b.p.x), y: r3(b.p.y), z: r3(b.p.z) }, v: { x: r3(b.v.x), y: r3(b.v.y), z: r3(b.v.z) }, heat: r3(b.heat), resting: b.resting },
    ballVisible: sim.ballVisible, rallyShots: sim.rallyShots, preServeTime: r3(sim.preServeTime),
    pose: poseOf(sim, host), stats: sim.stats, lastDecision: sim.lastDecision, events,
  };
}

/** Fly a ball forward by `seconds`, keeping its flight flags in step. Stops if the flight ends. */
export function flyAhead(ball: BallState, flags: FlightFlags, seconds: number): void {
  const steps = Math.max(0, Math.min(60, Math.round(seconds / DT)));
  const contacts: Contact[] = [];
  for (let k = 0; k < steps; k++) {
    contacts.length = 0;
    stepBall(ball, DT, contacts);
    for (const c of contacts) if (judgeContact(flags, c)) return;
  }
}

export interface ApplyOptions {
  /** The guest's own player. */
  me: Idx;
  /**
   * True while the guest has struck the ball and the host has not answered yet: the ball and
   * rally state stay as the guest predicted them, so the ball does not jump back to before the hit.
   */
  holdRally: boolean;
  /**
   * Seconds to fly the host's ball forward before using it. Set to the round-trip time, the
   * guest sees the ball where it will be when a hit made now reaches the host.
   */
  lead: number;
}

/** Guest: take the host's snapshot into the follower Sim. Returns true if the rally state was applied. */
export function applySnapshot(sim: Sim, s: Snapshot, o: ApplyOptions): boolean {
  const host: Idx = o.me === 0 ? 1 : 0;
  sim.score = [s.score[0], s.score[1]];
  sim.games = [s.games[0], s.games[1]];
  sim.gameHistory = s.history;
  sim.winner = s.winner;
  sim.intervalTimer = s.intervalTimer;
  sim.stats = s.stats;
  sim.lastDecision = s.lastDecision;
  sim.setPose(host, s.pose);
  if (o.holdRally) return false;

  // a new game: endurance is refilled (each player keeps their own bar)
  if (sim.phase === 'interval' && s.phase !== 'interval') sim.players[o.me].endurance = sim.players[o.me].enduranceMax;
  const wasLive = sim.phase === 'live';
  sim.phase = s.phase;
  sim.server = s.server;
  sim.serveBox = s.serveBox;
  sim.boxChoice = s.boxChoice;
  sim.lastHitter = s.lastHitter;
  sim.rallyShots = s.rallyShots;
  sim.ballVisible = s.ballVisible;
  sim.preServeTime = s.preServeTime;

  const ball: BallState = copyBall({ p: s.ball.p, v: s.ball.v, heat: s.ball.heat, resting: s.ball.resting });
  const flags: FlightFlags = { ...s.flags };
  if (s.phase === 'live' && o.lead > 0) flyAhead(ball, flags, o.lead);
  sim.flags = flags;
  const cur = sim.ball;
  const gap = Math.hypot(ball.p.x - cur.p.x, ball.p.y - cur.p.y, ball.p.z - cur.p.z);
  if (wasLive && s.phase === 'live' && gap < 1.2) {
    // close to what we were already showing: ease onto it, so the ball never twitches
    cur.p.x += (ball.p.x - cur.p.x) * 0.35;
    cur.p.y += (ball.p.y - cur.p.y) * 0.35;
    cur.p.z += (ball.p.z - cur.p.z) * 0.35;
    cur.v = clone(ball.v);
    cur.heat = ball.heat;
    cur.resting = ball.resting;
  } else {
    sim.ball = ball;
  }
  return true;
}

/** A hit or serve the guest made on its own screen, for the host to rule on. */
export interface Claim {
  id: number;
  kind: 'hit' | 'serve';
  p: V3;
  v: V3;
  shot: ShotType;
  quality?: number;
  volley?: boolean;
  delivery?: Delivery;
}

/** Host: rule on a claim. */
export function judgeClaim(sim: Sim, guest: Idx, c: Claim): boolean {
  if (!c || !c.p || !c.v) return false;
  const quality = typeof c.quality === 'number' && c.quality >= 0 && c.quality <= 1 ? c.quality : undefined;
  return c.kind === 'serve' ? sim.claimServe(guest, c.p, c.v, quality, c.delivery)
    : sim.claimHit(guest, c.p, c.v, c.shot, quality, c.volley);
}
