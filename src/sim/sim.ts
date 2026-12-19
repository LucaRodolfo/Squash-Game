const playerIndices = [0, 1] as const;
// The match simulation: players, serving, rallies, the automatic referee and scoring.
// Deterministic and fixed-timestep; has no rendering or browser dependencies.
import { BallState, Contact, newBall, stepBall } from './ball';
import type { Pose } from './online';
import { PERFECT_CONTACT, LUNGE_COST, PERFECT_RECOVERY } from './constants';
import { advanceMotion, BRAKE_TIME, brakePlant, deliveryFor, initialMotion, SPLIT_TIME, tossSeconds, type Delivery, type MotionState } from './motion';
import { Boast, swipeBoast, Lane, rallySwipeType, swipeError, swipeShot } from './swipe';
import {
  BALL_R, BODY_HIT_R, Box, COURT, DT, LUNGE_DIST, LUNGE_SPEED, PLAYER_H, PLAYER_R, REACH, REACH_MAX_Y, REACH_MIN_Y, SHUFFLE_FACTOR,
  POINT_BREAK, CUT_DURATION, SWING_END, SWING_START, SWING_TOTAL, boxSide,
} from './constants';
import { RNG, V3, clamp, clone, distXZ, segDist } from './math';
import {
  Decision, FlightEnd, FlightFlags, InterferenceCtx, InterferenceResult, Trace, decideBallHitsNonStriker,
  decideBallHitsOnReturn, decideInterference, footInBox, gameWon, gamesCall, judgeContact, newFlags, scoreCall,
  trace, traceIsGood,
} from './rules';
import { ServeType, ShotType, aimAtPoint, makeServe, makeShot, perturb, railAimHeight, serveContact, serveVelocity, shotToTarget } from './shots';

export type Phase = 'idle' | 'preServe' | 'live' | 'dead' | 'interval' | 'matchOver';
export type Idx = 0 | 1;
const other = (i: Idx): Idx => (i === 0 ? 1 : 0);

export interface Input {
  swipe?: Lane;
  boast?: Boast;
  mx: number; // -1 left .. +1 right
  mz: number; // -1 towards the front wall .. +1 towards the back wall
  swing: ShotType | null; // set on the step the swing starts
  aimX: number;
  aimY: number;
  /** Optional exact launch velocity (the AI plans its own shots). */
  shotVel: V3 | null;
  /** Optional planner called at the moment of contact with the ball's position. */
  shotFn: ((p: V3, heat: number) => V3 | null) | null;
  /** "Let, please" (Rule 8.2). */
  let: boolean;
  /** Choice of service box, when the server is entitled to choose (Rule 5.2). */
  box: Box | null;
  /** Agree to end the interval early (Rule 7.2). */
  skip: boolean;
  /** The racket is held ready (aiming) but not yet swung. */
  ready: boolean;
  /** The point on a wall the player is aiming at; used for the shot when the swing starts. */
  target: V3 | null;
  /** Shuffle: slower, costs no endurance. */
  shuffle: boolean;
  /** Lunge into the ideal hitting position, if the ball is close enough. */
  lunge: boolean;
  /** Serve only: the timing bar was hit, so this is a power serve. */
  power: boolean;
  /** The target is an untouched rail set-up (shuffle or lunge): its height is settled at contact. */
  rail?: boolean;
}
export const emptyInput = (): Input => ({ mx: 0, mz: 0, swing: null, aimX: 0, aimY: 0.3, shotVel: null, shotFn: null, let: false, box: null, skip: false, ready: false, target: null, shuffle: false, lunge: false, power: false });

export interface PlayerState extends MotionState {
  swingSwipe?: Lane;
  swingBoast?: Boast;
  cut: number; // seconds remaining in the timed shuffle push-off
  name: string;
  x: number;
  z: number;
  vx: number;
  vz: number;
  /** -1 when idle, otherwise seconds since the swing started. */
  swingT: number;
  swingShot: ShotType;
  swingAimX: number;
  swingAimY: number;
  swingVel: V3 | null;
  swingFn: Input['shotFn'];
  swingHit: boolean;
  aimX: number;
  aimY: number;
  speed: number; // top running speed, m/s
  sigma: number; // base shot error, radians
  lastHitTime: number;
  /** Direction the player faces: 0 = the front wall, positive = to the right. */
  face: number;
  /** 0..1. Sprinting drains it; standing on the T restores it fastest. */
  endurance: number;
  /** Size of the bar: endurance runs from 0 to this, and is refilled only at the start of a game. */
  enduranceMax: number;
  shuffling: boolean;
  ready: boolean;
  aimTarget: V3 | null;
  swingTarget: V3 | null;
  swingRail: boolean;
  /** Where an active lunge is heading. */
  lunge: { x: number; z: number } | null;
  /** Seconds of "perfect position" left after a lunge. */
  lungeBonus: number;
  lungeCool: number;
  /** Pace of this player's rail shot, m/s (strength). */
  driveSpeed: number;
  /** How much each of this player's hits warms the ball (strength). */
  hitHeat: number;
}

export type SimEvent =
  | { type: 'swing'; player: Idx }
  | { type: 'lunge'; player: Idx }
  | { type: 'brake'; player: Idx }
  | { type: 'hit'; player: Idx; shot: ShotType | 'serve'; quality: number; speed: number; p: V3; v: V3; volley?: boolean; delivery?: Delivery }
  | { type: 'bounce'; surface: Contact['surface']; p: V3; speed: number; tin: boolean }
  | { type: 'bodyHit'; player: Idx; p: V3 }
  | { type: 'rallyEnd'; winner: Idx | null; calls: string[]; detail: string; rule: string }
  | { type: 'announce'; calls: string[] }
  | { type: 'serveSetup' }
  | { type: 'gameEnd'; winner: Idx }
  | { type: 'matchEnd'; winner: Idx };

export interface Stats {
  rallies: number;
  shots: number;
  longestRally: number;
  winners: [number, number];
  errors: [number, number];
  lets: number;
  strokes: [number, number];
  noLets: number;
  faults: [number, number];
}

export interface SimOptions {
  seed?: number;
  bestOf?: 3 | 5;
  names?: [string, string];
  speeds?: [number, number];
  sigmas?: [number, number];
  driveSpeeds?: [number, number];
  hitHeats?: [number, number];
  /** Size of each player's endurance bar (1 = standard). */
  endurances?: [number, number];
  /** Length of the interval between games, seconds (Rule 7.1: maximum 2 minutes). */
  interval?: number;
}

const T_SPOT = { x: 0, z: 5.9 };
/** How quickly a player's velocity follows the controls (1/s). Higher is snappier. */
export const AGILITY = 10;

// Push off from a moving shuffle. Allow a short gap between releasing
// shuffle and changing keys, or a reversal just before the release.
class Footwork {
  private x = 0;
  private z = 0;
  private moving = 0;
  private turning = 0;
  private release = 0;
  private turn = 0;
  private cooldown = 0;

  reset(): void {
    this.moving = this.turning = this.release = this.turn = 0;
  }

  step(p: PlayerState, x: number, z: number, released: boolean): boolean {
    this.cooldown -= DT;
    if (released && (this.moving > 0 || this.turn > 0)) {
      this.release = 0.18;
      this.moving = this.release;
    } else if (!p.shuffling && this.release <= DT) {
      this.reset();
      return false;
    } else {
      this.release = p.shuffling ? 0 : this.release - DT;
    }
    this.turn -= DT;
    this.moving -= DT;
    const length = Math.hypot(x, z);
    if (length < 0.52) return false;
    x /= length;
    z /= length;
    // A stick sweep or overlapping keys can pass through several intermediate
    // headings. Keep the original heading through a quick diagonal transition.
    const dot = x * this.x + z * this.z;
    if (this.moving > 0 && dot < 0.26) this.turn = 0.09;
    this.turning += DT;
    if (this.moving <= 0 || dot > 0.98 || dot < 0.26 || this.turning >= 0.09) {
      this.x = x;
      this.z = z;
      this.turning = 0;
    }
    if (p.shuffling) this.moving = Math.hypot(p.vx, p.vz) > 1.25 ? 0.1 : 0;
    if (this.cooldown > 0 || this.release <= 0 || this.turn <= 0) return false;
    this.cooldown = 0.65;
    this.reset();
    return true;
  }
}
/** Endurance per second of flat-out sprinting, and per second regained on the T in a rally. */
export const ENDURANCE_DRAIN = 0.013;
export const ENDURANCE_T_REGEN = 0.03;
export const T_RADIUS = 0.9;


export class Sim {
  /** No opponent or interference calls in the solo tutorial drills. */
  soloPractice = false;
  private readonly contacts: Contact[] = [];
  private footwork = [new Footwork(), new Footwork()];
  time = 0;
  phase: Phase = 'idle';
  rng: RNG;
  ball: BallState = newBall(0.55);
  ballVisible = false;
  players: [PlayerState, PlayerState];
  flags: FlightFlags = newFlags();
  lastHitter: Idx = 0;
  server: Idx = 0;
  serveBox: Box = 'R';
  /** The server may choose the box (start of a game, or after a hand-out). */
  boxChoice = true;
  score: [number, number] = [0, 0];
  games: [number, number] = [0, 0];
  gameHistory: [number, number][] = [];
  bestOf: 3 | 5;
  winner: Idx | null = null;
  events: SimEvent[] = [];
  stats: Stats = { rallies: 0, shots: 0, longestRally: 0, winners: [0, 0], errors: [0, 0], lets: 0, strokes: [0, 0], noLets: 0, faults: [0, 0] };
  /** Attempts (swings) by the player due to strike, since the ball came off the front wall. */
  attempts: [number, number] = [0, 0];
  /** The striker swung while the opponent was already crowding them (Rule 8.6.3). */
  private attemptUnderInterference = false;
  /** The player due to strike has turned (Rule 8.13). */
  turned = false;
  /** How the shot now in flight was played. */
  shotTurned = false;
  shotFurther = false;
  rallyShots = 0;
  rallyStart = 0;
  deadTimer = 0;
  intervalTimer = 0;
  intervalLength: number;
  preServeTime = 0;
  private committedServe: Input | null = null;
  /** Seconds the two players have been in continuous body contact. */
  touching = 0;
  lastDecision: { call: string; rule: string; reason: string } | null = null;
  private turnSide = 0;
  private tenAllCalled = false;
  private pending: 'serve' | 'game' | 'match' = 'serve';
  private selfIgnore = true;

  // ------------------------------------------------------------------ online play (all off by default)
  /**
   * A puppet is a player whose movement happens on another computer: this simulation does not
   * move them from input, it is told where they are (setPose). The host marks the guest as a
   * puppet; the guest marks the host.
   */
  puppet: [boolean, boolean] = [false, false];
  /**
   * The guest's copy of the match. It moves its own player and flies the ball with the same code,
   * so nothing waits on the network, but it never referees: rallies, score and phases are the
   * host's, and arrive in snapshots.
   */
  follower = false;
  /** Follower only: the local player asked for a let (the host rules on it). */
  wantLet = false;
  /**
   * Host only: seconds to hold back a "bounced twice" call against a remote striker, so a hit
   * they made in time on their own screen can still arrive.
   */
  remoteGrace = 0;
  private heldEnd: { end: FlightEnd; at: number } | null = null;
  /** Where the ball has been over the last moments, for judging late-arriving hits. */
  private ballTrail: { t: number; x: number; y: number; z: number; ok: boolean }[] = [];
  /** Where each puppet was last reported to be, moved on by its speed between reports. */
  private net: ({ x: number; z: number } | null)[] = [null, null];

  constructor(opts: SimOptions = {}) {
    this.rng = new RNG(opts.seed ?? 12345);
    this.bestOf = opts.bestOf ?? 5;
    this.intervalLength = opts.interval ?? 120;
    const names = opts.names ?? ['You', 'Opponent'];
    const speeds = opts.speeds ?? [4.8, 4.4];
    const sigmas = opts.sigmas ?? [0.012, 0.025];
    const mk = (i: Idx): PlayerState => ({
      ...initialMotion(),
      name: names[i], x: i === 0 ? 1.6 : -1.6, z: 7, vx: 0, vz: 0, swingT: -1, swingShot: 'drive', swingAimX: 0, swingAimY: 0.3,
      swingVel: null, swingFn: null, swingHit: false, aimX: 0, aimY: 0.3, speed: speeds[i], sigma: sigmas[i], lastHitTime: -10,
      face: 0, endurance: (opts.endurances ?? [1, 1])[i], enduranceMax: (opts.endurances ?? [1, 1])[i], shuffling: false, cut: 0, ready: false, aimTarget: null, swingTarget: null, swingRail: false, lunge: null, lungeBonus: 0, lungeCool: 0,
      driveSpeed: (opts.driveSpeeds ?? [29, 29])[i], hitHeat: (opts.hitHeats ?? [0.008, 0.008])[i],
    });
    this.players = [mk(0), mk(1)];
  }

  get names(): [string, string] {
    return [this.players[0].name, this.players[1].name];
  }

  /** The player who must play the ball next. */
  get toPlay(): Idx {
    return other(this.lastHitter);
  }

  // ------------------------------------------------------------------ match flow

  /** Rule 5.1: the player who wins the spin of a racket serves first. */
  startMatch(firstServer?: Idx): void {
    this.server = firstServer ?? (this.rng.next() < 0.5 ? 0 : 1);
    this.score = [0, 0];
    this.games = [0, 0];
    this.gameHistory = [];
    this.winner = null;
    const n = this.names;
    this.events.push({
      type: 'announce',
      calls: [`${n[this.server]} to serve, ${n[other(this.server)]} to receive`, `Best of ${this.bestOf} games`, 'Love-all'],
    });
    this.setupServe(true);
  }

  private setupServe(choice: boolean): void {
    this.phase = 'preServe';
    this.boxChoice = choice;
    this.preServeTime = 0;
    this.ballVisible = false;
    this.flags = newFlags(true, this.serveBox);
    this.attempts = [0, 0];
    this.turned = false;
    this.touching = 0;
    this.placeForServe();
    this.events.push({ type: 'serveSetup' });
  }

  placeForServe(): void {
    this.footwork = [new Footwork(), new Footwork()];
    this.committedServe = null;
    for (const p of this.players) {
      Object.assign(p, initialMotion());
      p.cut = 0; p.shuffling = false;
    }
    const side = boxSide(this.serveBox);
    const s = this.players[this.server];
    const r = this.players[other(this.server)];
    s.x = side * 2.35; s.z = COURT.SHORT_Z + 0.8; s.vx = s.vz = 0; s.swingT = -1;
    for (const p of [s, r]) { p.face = 0; p.lunge = null; p.lungeBonus = 0; p.ready = false; }
    s.face = Math.atan2(side * 0.5 - s.x, s.z);
    // the receiver waits behind the inner back corner of the box, clear of a normal serve
    r.x = -side * 1.05; r.z = 7.75; r.vx = r.vz = 0; r.swingT = -1;
    this.ball.p = { x: s.x - side * 0.25, y: 1.05, z: s.z - 0.3 };
    this.ball.v = { x: 0, y: 0, z: 0 };
    this.ball.resting = false;
  }

  /** Whether player i may strike the ball right now. */
  canHit(i: Idx): boolean {
    return this.phase === 'live' && i !== this.lastHitter && this.flags.reachedFront && this.flags.bounces <= 1;
  }

  inReach(i: Idx): boolean {
    const pl = this.players[i];
    const b = this.ball.p;
    return b.y >= REACH_MIN_Y && b.y <= REACH_MAX_Y && distXZ(pl.x, pl.z, b.x, b.z) <= REACH;
  }

  // ------------------------------------------------------------------ stepping

  /** Solo footwork uses normal rally movement and endurance without a live ball. */
  practiceMovement(input: Input): void {
    this.time += DT;
    this.movePlayers([input, emptyInput()], false);
  }

  step(inputs: [Input, Input]): void {
    this.time += DT;
    switch (this.phase) {
      case 'preServe':
        this.stepPreServe(inputs);
        break;
      case 'live':
        this.stepLive(inputs);
        break;
      case 'dead':
        this.movePlayers(inputs, false);
        stepBall(this.ball, DT, null);
        this.advanceSwings();
        if (this.follower) break;
        this.deadTimer -= DT;
        if (this.deadTimer <= 0) this.finishPointBreak();
        break;
      case 'interval':
        if (this.follower) break;
        this.intervalTimer -= DT;
        // Rule 7.2: play may resume earlier if both players agree
        if (this.intervalTimer <= 0 || (inputs[0].skip && inputs[1].skip)) this.startNextGame();
        break;
      default:
        break;
    }
    // the ball cools slowly whenever it is not being hit
    this.ball.heat = Math.max(0.3, this.ball.heat - 0.008 * DT);
  }

  private stepPreServe(inputs: [Input, Input]): void {
    this.preServeTime += DT;
    const sv = this.server;
    const inp = inputs[sv];
    if (this.boxChoice && inp.box && inp.box !== this.serveBox && this.players[sv].toss < 0) {
      this.serveBox = inp.box;
      this.flags.serveFrom = this.serveBox;
      this.placeForServe();
    }
    this.movePlayers(inputs, true);
    const s = this.players[sv];
    const side = boxSide(this.serveBox);
    this.ball.p = { x: s.x - side * 0.25, y: 1.05, z: s.z - 0.3 };
    for (const i of playerIndices) {
      if (this.puppet[i]) continue;
      this.players[i].aimX = inputs[i].aimX;
      this.players[i].aimY = inputs[i].aimY;
      this.players[i].ready = inputs[i].ready;
      this.players[i].aimTarget = inputs[i].target;
    }
    if (this.puppet[sv]) return;
    if (this.committedServe) {
      s.toss = Math.min(1, s.toss + DT / tossSeconds(s.delivery));
      if (s.toss >= 1 - 1e-8) this.doServe(sv, this.committedServe);
    } else if (inp.swing && this.preServeTime > 0.4) {
      // Release commits the shot. Discard further aim, box and movement inputs
      // during the short toss so the launch still matches the preview.
      this.committedServe = { ...inp, target: inp.target && clone(inp.target), shotVel: inp.shotVel && clone(inp.shotVel) };
      s.toss = 0;
      s.delivery = deliveryFor(inp.swing, inp.power);
      s.vx = s.vz = 0;
    }
  }

  private doServe(i: Idx, inp: Input): void {
    const pl = this.players[i];
    const p = serveContact(pl.x, pl.z, this.serveBox, inp.swing === 'lob');
    const type: ServeType = inp.swing === 'lob' ? 'lob' : inp.swing === 'drive' ? 'power' : 'standard';
    let v: V3;
    if (inp.shotVel) v = clone(inp.shotVel);
    else if (inp.target) v = serveVelocity(inp.swing ?? 'drive', p, inp.target, this.ball.heat, inp.power, this.serveBox);
    else v = makeServe(type, p, this.serveBox, inp.aimX, this.ball.heat);
    v = perturb(v, pl.sigma * 0.8, this.rng);
    this.launchServe(i, p, v, inp.power ? 1 : 0.8);
  }

  /** The serve leaves the racket: the bookkeeping, whoever worked out the velocity. */
  private launchServe(i: Idx, p: V3, v: V3, quality = 0.8): void {
    const pl = this.players[i];
    this.committedServe = null;
    pl.toss = -1;
    pl.ready = false;
    this.players[other(i)].split = SPLIT_TIME;
    this.ball.p = p;
    this.ball.v = v;
    this.ball.resting = false;
    this.ballVisible = true;
    this.flags = newFlags(true, this.serveBox);
    this.lastHitter = i;
    this.selfIgnore = true;
    this.attempts = [0, 0];
    this.turned = false;
    this.turnSide = 0;
    this.shotTurned = false;
    this.shotFurther = false;
    this.rallyShots = 1;
    this.rallyStart = this.time;
    this.phase = 'live';
    pl.swingT = SWING_START;
    pl.swingShot = 'drive';
    pl.swingHit = true;
    pl.lastHitTime = this.time;
    this.events.push({ type: 'swing', player: i });
    this.events.push({ type: 'hit', player: i, shot: 'serve', delivery: pl.delivery, quality, speed: Math.hypot(v.x, v.y, v.z), p: clone(p), v: clone(v) });
    // Rule 5.7.2: foot fault
    if (!footInBox(pl.x, pl.z, this.serveBox, pl.face)) {
      this.stats.faults[i]++;
      this.endRally(other(i), 'Fault', 'Foot fault: no foot was fully inside the service box', '5.7.2');
    }
  }

  /** Top running speed right now: tired players slow down. */
  topSpeed(i: Idx): number {
    const pl = this.players[i];
    return pl.speed * (0.62 + 0.38 * Math.min(1, pl.endurance / 0.25));
  }

  private movePlayers(inputs: [Input, Input], serving: boolean): void {
    const blendSprint = 1 - Math.exp(-AGILITY * DT);
    const blendShuffle = 1 - Math.exp(-AGILITY * 2.6 * DT); // a shuffle answers at once
    for (const i of playerIndices) {
      const pl = this.players[i];
      const inp = inputs[i];
      if (this.soloPractice && i === 1) continue;
      advanceMotion(pl, DT);
      const previousX = pl.vx, previousZ = pl.vz;
      const released = !inp.shuffle && pl.shuffling;
      pl.cut = Math.max(0, pl.cut - DT);
      pl.lungeCool = Math.max(0, pl.lungeCool - DT);
      pl.lungeBonus = Math.max(0, pl.lungeBonus - DT);
      if (this.puppet[i]) {
        if (pl.toss >= 0) pl.toss = Math.min(1, pl.toss + DT / tossSeconds(pl.delivery));
        // moved on another computer: coast at the reported speed and ease onto the reported spot
        const n = this.net[i];
        if (n) {
          n.x += pl.vx * DT; n.z += pl.vz * DT;
          pl.x += pl.vx * DT + (n.x - pl.x) * 0.2;
          pl.z += pl.vz * DT + (n.z - pl.z) * 0.2;
        }
        continue;
      }
      if (serving && pl.toss >= 0) continue;
      pl.shuffling = inp.shuffle;
      if (pl.lunge) {
        pl.cut = 0;
        this.footwork[i].reset();
        // a lunge is a committed dash to the ideal hitting position
        const dx = pl.lunge.x - pl.x;
        const dz = pl.lunge.z - pl.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.06 || this.phase !== 'live') {
          pl.lunge = null;
          pl.vx *= 0.2; pl.vz *= 0.2;
          if (this.phase === 'live') pl.lungeBonus = 1.1;
        } else {
          const sp = Math.min(LUNGE_SPEED, d / DT);
          pl.vx = (dx / d) * sp;
          pl.vz = (dz / d) * sp;
        }
      } else {
        let mx = clamp(inp.mx, -1, 1);
        let mz = clamp(inp.mz, -1, 1);
        const m = Math.hypot(mx, mz);
        if (m > 1) { mx /= m; mz /= m; }
        if (this.phase === 'live' && this.footwork[i].step(pl, mx, mz, released)) pl.cut = CUT_DURATION;
        let top = inp.shuffle ? pl.speed * SHUFFLE_FACTOR : this.topSpeed(i);
        const burst = pl.cut / CUT_DURATION;
        top *= 1 + 0.22 * burst;
        if (pl.swingT >= 0) top *= 0.85;
        const braking = m === 0 || mx * pl.vx + mz * pl.vz < 0;
        const blend = burst > 0 ? 1 - Math.exp(-48 * DT) :
          inp.shuffle ? blendShuffle : braking ? 1 - Math.exp(-18 * DT) : blendSprint;
        pl.vx += (mx * top - pl.vx) * blend;
        pl.vz += (mz * top - pl.vz) * blend;
      }
      pl.x += pl.vx * DT;
      pl.z += pl.vz * DT;
      const sp = Math.hypot(pl.vx, pl.vz);

      // Movement recovery only applies on the T during live play.
      if (this.phase === 'live') {
        if (!inp.shuffle && !pl.lunge && sp > pl.speed * 0.56) pl.endurance -= ENDURANCE_DRAIN * DT * (sp / pl.speed);
        else if (distXZ(pl.x, pl.z, T_SPOT.x, T_SPOT.z) < T_RADIUS) pl.endurance += ENDURANCE_T_REGEN * DT;
      }
      pl.endurance = clamp(pl.endurance, 0, pl.enduranceMax);

      // facing: turn into a sprint, otherwise square up to the front wall
      // (a server waiting to serve stands half-turned, looking where a normal serve goes)
      let want = this.phase === 'preServe' && pl === this.players[this.server] ? Math.atan2(Math.sign(pl.x) * 0.5 - pl.x, pl.z) : 0;
      let rate = 3.2;
      if (inp.shuffle || pl.lunge || pl.lungeBonus > 0) {
        // shuffling, or set by a lunge: square to the front wall, at once
        want = 0;
        rate = 45;
      } else if (sp > 1.4) { want = Math.atan2(pl.vx, -pl.vz); rate = 11; }
      let df = want - pl.face;
      while (df > Math.PI) df -= 2 * Math.PI;
      while (df < -Math.PI) df += 2 * Math.PI;
      pl.face += clamp(df, -rate * DT, rate * DT);
      if (pl.face > Math.PI) pl.face -= 2 * Math.PI;
      if (pl.face < -Math.PI) pl.face += 2 * Math.PI;

      let x0 = -COURT.HW + PLAYER_R, x1 = COURT.HW - PLAYER_R, z0 = 0.4, z1 = COURT.L - PLAYER_R;
      if (serving && i === this.server) {
        // the server stays around the service box (close enough to foot-fault if careless)
        const side = boxSide(this.serveBox);
        const a = side * (COURT.HW - COURT.BOX - 0.45);
        const b = side * (COURT.HW - PLAYER_R);
        x0 = Math.min(a, b); x1 = Math.max(a, b);
        z0 = COURT.SHORT_Z - 0.4; z1 = COURT.SHORT_Z + COURT.BOX + 0.4;
      }
      if (pl.x < x0) { pl.x = x0; pl.vx = 0; }
      if (pl.x > x1) { pl.x = x1; pl.vx = 0; }
      if (pl.z < z0) { pl.z = z0; pl.vz = 0; }
      if (pl.z > z1) { pl.z = z1; pl.vz = 0; }
      if (!serving && this.phase === 'live' && brakePlant(pl, previousX, previousZ, DT)) {
        this.events.push({ type: 'brake', player: i });
      }
    }
    if (this.phase === 'live') for (const i of playerIndices) { const pl = this.players[i]; if (!this.puppet[i] && (pl.lunge || pl.lungeBonus > 0)) this.lungeSway(pl); }
    // the players are solid: push them apart if they overlap
    if (this.soloPractice) return;
    const a = this.players[0];
    const b = this.players[1];
    const d = distXZ(a.x, a.z, b.x, b.z);
    if (d < PLAYER_R * 2) {
      const nx = d > 1e-6 ? (a.x - b.x) / d : 1;
      const nz = d > 1e-6 ? (a.z - b.z) / d : 0;
      // a puppet's position belongs to its own computer, so the local player gives all the ground
      const full = PLAYER_R * 2 - d;
      const pa = this.puppet[0] ? 0 : this.puppet[1] ? full : full / 2;
      const pb = this.puppet[1] ? 0 : this.puppet[0] ? full : full / 2;
      a.x += nx * pa; a.z += nz * pa;
      b.x -= nx * pb; b.z -= nz * pb;
      this.touching += DT;
    } else if (d > PLAYER_R * 2 + 0.05) {
      this.touching = 0;
    }
  }

  canStartLunge(i: Idx): boolean {
    const pl = this.players[i];
    return this.phase === 'live' && !pl.lunge && pl.lungeCool <= 0 && pl.endurance + 1e-9 >= LUNGE_COST && i !== this.lastHitter;
  }

  /**
   * Where a lunge goes: a comfortable racket's length from the ball, beside its path and never
   * in it. Available whenever the ball can be played inside lunging range. Of the possible
   * spots it takes one the ball does not pass through on the way, reached in time if any is.
   */
  lungeSpot(i: Idx, firstOnly = false): { x: number; z: number } | null {
    const pl = this.players[i];
    const S = trace(this.ball, this.flags, 1.3).samples;
    const SAFE = BODY_HIT_R + BALL_R + 0.1;
    let best: { x: number; z: number } | null = null;
    let bestScore = -Infinity;
    for (let k = 0; k < S.length; k += 2) {
      const s = S[k];
      if (!s.hittable || s.p.y < 0.12 || s.p.y > 1.6) continue;
      if (distXZ(pl.x, pl.z, s.p.x, s.p.z) > LUNGE_DIST) continue;
      // stand beside the ball's line of flight (either side), or straight back from it
      const dirs: [number, number][] = [];
      const vl = Math.hypot(s.v.x, s.v.z);
      if (vl > 0.5) dirs.push([-s.v.z / vl, s.v.x / vl], [s.v.z / vl, -s.v.x / vl]);
      const ax = pl.x - s.p.x, az = pl.z - s.p.z, al = Math.hypot(ax, az);
      if (al > 0.05) dirs.push([ax / al, az / al]);
      if (!dirs.length) dirs.push([s.p.x >= 0 ? -1 : 1, 0]);
      for (const [dx, dz] of dirs) {
        const x = clamp(s.p.x + dx * 0.75, -COURT.HW + PLAYER_R, COURT.HW - PLAYER_R);
        const z = clamp(s.p.z + dz * 0.75, 0.4, COURT.L - PLAYER_R);
        if (distXZ(x, z, s.p.x, s.p.z) < 0.5) continue; // squeezed against a wall: too close to the ball
        // The floor indicator only needs to know if a legal destination exists.
        if (firstOnly) return { x, z };
        const travel = distXZ(pl.x, pl.z, x, z);
        const arrive = travel / LUNGE_SPEED;
        // how near does the ball come to the body, during the dash and while waiting for it?
        let clear = Infinity;
        const last = Math.min(S.length - 1, k + 36);
        for (let m = 0; m <= last; m++) {
          const q = S[m];
          if (q.p.y > PLAYER_H) continue;
          const f = arrive > 1e-6 ? Math.min(1, q.t / arrive) : 1;
          clear = Math.min(clear, distXZ(pl.x + (x - pl.x) * f, pl.z + (z - pl.z) * f, q.p.x, q.p.z));
        }
        const late = Math.max(0, arrive - s.t);
        const score = (clear >= SAFE ? 100 : clear * 100) - late * 200 - travel * 2 - s.t;
        if (score > bestScore) { bestScore = score; best = { x, z }; }
      }
    }
    return best;
  }

  /**
   * A player who has lunged never walks into the ball: if it is about to touch the body, they
   * sway just far enough off its line.
   */
  private lungeSway(pl: PlayerState): void {
    const b = this.ball;
    if (!this.ballVisible || b.p.y > PLAYER_H) return;
    const R = BODY_HIT_R + BALL_R + 0.07;
    // the ball now, and where it will be after this step
    const nx = b.p.x + b.v.x * DT, nz = b.p.z + b.v.z * DT;
    const near = segDist(pl.x, pl.z, b.p.x, b.p.z, nx, nz);
    if (near.d >= R) return;
    // step straight away from the nearest point of the ball's path
    let ox = pl.x - near.cx, oz = pl.z - near.cz;
    let ol = Math.hypot(ox, oz);
    if (ol < 1e-6) {
      const vl = Math.hypot(b.v.x, b.v.z);
      ox = vl > 1e-6 ? -b.v.z / vl : 1; oz = vl > 1e-6 ? b.v.x / vl : 0; ol = 1;
    }
    pl.x = clamp(pl.x + (ox / ol) * (R - near.d + 0.005), -COURT.HW + PLAYER_R, COURT.HW - PLAYER_R);
    pl.z = clamp(pl.z + (oz / ol) * (R - near.d + 0.005), 0.4, COURT.L - PLAYER_R);
  }

  private advanceSwings(): void {
    for (const pl of this.players) {
      if (pl.swingT >= 0) {
        pl.swingT += DT;
        if (pl.swingT >= SWING_TOTAL) { pl.swingT = -1; pl.intercept = undefined; }
      }
    }
  }

  private stepLive(inputs: [Input, Input]): void {
    // a held "bounced twice" call: no hit arrived in time, so it stands
    if (this.heldEnd && this.time >= this.heldEnd.at) {
      const end = this.heldEnd.end;
      this.heldEnd = null;
      this.resolveFlightEnd(end);
      return;
    }
    this.movePlayers(inputs, false);

    for (const i of playerIndices) {
      const pl = this.players[i];
      const inp = inputs[i];
      pl.aimX = inp.aimX;
      pl.aimY = inp.aimY;
      if (this.puppet[i]) {
        // their racket work happens on their computer; only requests to the referee come through
        if (inp.let && this.phase === 'live' && !this.follower) this.requestLet(i);
        if (this.phase !== 'live') return;
        continue;
      }
      pl.ready = inp.ready;
      pl.aimTarget = inp.target;
      if (inp.lunge && this.canStartLunge(i)) {
        const spot = this.lungeSpot(i);
        if (spot) {
          pl.lunge = spot;
          pl.lungeAngle = Math.atan2(spot.x - pl.x, pl.z - spot.z);
          pl.endurance = Math.max(0, pl.endurance - LUNGE_COST);
          pl.lungeCool = 1.2;
          this.events.push({ type: 'lunge', player: i });
        }
      }
      if (inp.let && this.phase === 'live') { if (this.follower) this.wantLet = true; else this.requestLet(i); }
      if (this.phase !== 'live') return;
      if (inp.swing && pl.swingT < 0) {
        const isStriker = i !== this.lastHitter && this.flags.reachedFront;
        // Rule 8.4 / 8.9.2: the referee stops play if the opponent is so close that a swing is unsafe.
        if (!this.soloPractice && isStriker && this.inReach(i) && this.playerGap() < 0.72) {
          if (this.follower) { this.wantLet = true; continue; }
          this.resolveLet(i, this.assessInterference(i), true);
          return;
        }
        // One short physics trace per stroke, including side/back wall and
        // floor rebounds. The pose can prepare before the actual hit event.
        const incoming = trace(this.ball, this.flags, SWING_END, null, DT).samples.find(q =>
          q.t >= SWING_START && q.hittable && q.p.y <= REACH_MAX_Y &&
          distXZ(pl.x + pl.vx * q.t, pl.z + pl.vz * q.t, q.p.x, q.p.z) <= REACH);
        pl.intercept = incoming && { ...incoming.p, t: incoming.t };
        pl.swingT = 0;
        pl.swingShot = inp.swing;
        pl.swingAimX = inp.aimX;
        pl.swingAimY = inp.aimY;
        pl.swingVel = inp.shotVel ? clone(inp.shotVel) : null;
        pl.swingFn = inp.shotFn;
        pl.swingTarget = inp.target ? clone(inp.target) : null;
        pl.swingRail = !!inp.rail;
        pl.swingSwipe = inp.swipe;
        pl.swingBoast = inp.swipe !== undefined ? inp.boast : undefined;
        pl.swingHit = false;
        if (isStriker) {
          this.attempts[i]++;
          if (this.playerGap() < 0.95 || this.touching > 0) this.attemptUnderInterference = true;
        }
        this.events.push({ type: 'swing', player: i });
      }
    }

    // racket meets ball
    for (const i of playerIndices) {
      const pl = this.players[i];
      if (this.puppet[i]) continue;
      if (pl.swingT >= SWING_START && pl.swingT <= SWING_END && !pl.swingHit && this.canHit(i) && this.inReach(i)) {
        this.doHit(i);
      }
    }
    this.advanceSwings();

    // ball flight
    const contacts = this.contacts;
    contacts.length = 0;
    stepBall(this.ball, DT, contacts);
    for (const c of contacts) {
      if (this.heldEnd) { this.events.push({ type: 'bounce', surface: c.surface, p: c.p, speed: c.speed, tin: false }); continue; }
      const wasFront = this.flags.reachedFront;
      const end = judgeContact(this.flags, c);
      const tin = !!end && end.kind === 'down' && c.surface === 'front';
      this.events.push({ type: 'bounce', surface: c.surface, p: c.p, speed: c.speed, tin });
      if (!wasFront && this.flags.reachedFront) this.onFrontWall();
      if (end) {
        if (this.follower) break; // the host ends rallies
        if (end.kind === 'twoBounces' && this.remoteGrace > 0 && this.puppet[this.toPlay]) {
          this.heldEnd = { end, at: this.time + this.remoteGrace };
          break;
        }
        this.resolveFlightEnd(end);
        return;
      }
    }
    if (this.remoteGrace > 0) {
      const bp = this.ball.p;
      this.ballTrail.push({ t: this.time, x: bp.x, y: bp.y, z: bp.z, ok: this.flags.reachedFront && this.flags.bounces <= 1 });
      while (this.ballTrail.length && this.time - this.ballTrail[0].t > 0.4) this.ballTrail.shift();
    }
    if (this.follower || this.soloPractice) return;

    // Rule 9: ball hitting a player
    const b = this.ball.p;
    if (b.y < PLAYER_H) {
      for (const j of playerIndices) {
        if (this.selfIgnore && j === this.lastHitter && !this.flags.reachedFront) continue;
        const pl = this.players[j];
        if (distXZ(pl.x, pl.z, b.x, b.z) < BODY_HIT_R + BALL_R) {
          this.ballHitsPlayer(j);
          return;
        }
      }
    }

    // Rule 8.13: turning - the ball passes behind the striker's body from one side to the other
    if (this.flags.reachedFront) {
      const s = this.players[this.toPlay];
      if (b.z > s.z + 0.12 && Math.abs(b.x - s.x) > 0.12 && distXZ(s.x, s.z, b.x, b.z) < 2.2) {
        const side = Math.sign(b.x - s.x);
        if (this.turnSide !== 0 && side !== this.turnSide) this.turned = true;
        this.turnSide = side;
      } else if (b.z <= s.z) {
        this.turnSide = 0;
      }
    }

    // safety net: a ball that somehow never dies is replayed (Rule 11.8, ball wedged)
    if (this.time - this.rallyStart > 240) this.endRally(null, 'Let', 'The rally was stopped', '11.8');
  }

  private onFrontWall(): void {
    // the opponent of the hitter becomes the striker (Appendix 1: STRIKER)
    this.attempts = [0, 0];
    this.attemptUnderInterference = false;
    this.turned = false;
    this.turnSide = 0;
  }

  private hitQuality(i: Idx): number {
    const pl = this.players[i];
    const b = this.ball.p;
    const d = distXZ(pl.x, pl.z, b.x, b.z);
    const qd = 1 - clamp((Math.abs(d - 0.75) - 0.3) / 0.45, 0, 1);
    const qh = 1 - clamp(b.y < 0.15 ? (0.15 - b.y) / 0.15 : b.y > 1.5 ? (b.y - 1.5) / 0.85 : 0, 0, 1);
    const qs = 1 - clamp((Math.hypot(pl.vx, pl.vz) - 2.5) / 3.5, 0, 1);
    // a lunge puts the player in the perfect position
    if (pl.lungeBonus > 0) return 1;
    return qd * 0.45 + qh * 0.25 + qs * 0.3;
  }

  private doHit(i: Idx): void {
    const pl = this.players[i];
    const q = this.hitQuality(i);
    const p = this.ball.p;
    // a rail set-up was aimed before the ball arrived: now that the contact point is known, take
    // the ball's height here, inside the band that makes a length drive from this spot
    if (pl.swingRail && pl.swingTarget && pl.swingShot === 'drive' && pl.swingTarget.z <= 0.1) {
      pl.swingTarget.y = railAimHeight(p, pl.swingTarget.x, this.ball.heat, pl.driveSpeed, p.y);
    }
    let v: V3;
    let timing = 0;
    if (pl.swingSwipe !== undefined) {
      if (pl.swingBoast) {
        pl.swingShot = 'boast';
        v = swipeBoast(pl.swingBoast, pl.swingSwipe, p, this.ball.heat, pl.driveSpeed);
      } else {
        pl.swingShot = rallySwipeType(pl.swingShot, p.y);
        v = swipeShot(pl.swingShot, pl.swingSwipe, pl.x, p, this.ball.heat, pl.driveSpeed);
      }
      timing = swipeError(pl, p, this.ball.v);
    } else {
      v = pl.swingFn?.(p, this.ball.heat) ?? pl.swingVel ?? (pl.swingTarget
        ? shotToTarget(pl.swingShot, p, pl.swingTarget, this.ball.heat, pl.driveSpeed)
        : makeShot(pl.swingShot, p, pl.swingAimX, pl.swingAimY, this.ball.heat).v);
    }
    // Check footwork at contact. An active dash is exempt even before the
    // post-lunge bonus starts. Swipe timing stays independent of stance.
    const stance = pl.lungeBonus > 0 ? 0.45 : (pl.shuffling || pl.lunge) ? 1 : 1.5;
    const sigma = pl.sigma * stance * (1 + 3.2 * (1 - q) * (1 - q))
      + timing * (0.038 + 0.025 * (1 - q));
    const quality = q * (1 - 0.65 * timing);
    // Only the player simulating the contact awards stamina. Remote poses
    // already carry the result, and a lunge can force quality to 1.
    if (!pl.lunge && pl.lungeBonus <= 0 && quality >= PERFECT_CONTACT) {
      pl.endurance = Math.min(pl.enduranceMax, pl.endurance + PERFECT_RECOVERY);
    }
    pl.lungeBonus = 0;
    v = perturb(v, pl.swingBoast === 'attacking' ? sigma * 1.15 : sigma, this.rng);
    this.launchHit(i, v, pl.swingShot, quality);
  }

  /** The ball leaves the racket: the bookkeeping, whoever worked out the velocity. */
  private launchHit(i: Idx, v: V3, shot: ShotType, quality = 0.8, volley = this.flags.bounces === 0): void {
    const pl = this.players[i];
    const p = this.ball.p;
    this.heldEnd = null;
    this.ball.heat = Math.min(1, this.ball.heat + pl.hitHeat);
    this.ball.v = v;
    this.ball.resting = false;
    this.shotTurned = this.turned;
    this.shotFurther = this.attempts[i] > 1;
    this.lastHitter = i;
    this.selfIgnore = true;
    this.flags = newFlags(false, this.serveBox);
    this.attempts = [0, 0];
    this.turned = false;
    this.turnSide = 0;
    this.rallyShots++;
    this.stats.shots++;
    pl.swingHit = true;
    pl.lastHitTime = this.time;
    this.players[other(i)].split = SPLIT_TIME;
    this.events.push({ type: 'hit', player: i, shot, volley, quality, speed: Math.hypot(v.x, v.y, v.z), p: clone(p), v: clone(v) });
  }

  // ------------------------------------------------------------------ online play

  /** Put a puppet where its own computer says it is, and copy what its animation needs. */
  setPose(i: Idx, s: Pose): void {
    const pl = this.players[i];
    // a new swing or lunge over there should be heard here
    if (s.swingT >= 0 && pl.swingT < 0) this.events.push({ type: 'swing', player: i });
    if (s.lunging && !pl.lunge) this.events.push({ type: 'lunge', player: i });
    if (s.brake > 0 && pl.brake <= 0) this.events.push({ type: 'brake', player: i });
    if (s.stride !== undefined && Number.isFinite(s.stride)) pl.stride = clamp(s.stride, 0, 1);
    if (Number.isFinite(s.breathPhase)) pl.breathPhase = s.breathPhase;
    if (Number.isFinite(s.split)) pl.split = clamp(s.split, 0, SPLIT_TIME);
    if (Number.isFinite(s.brake)) pl.brake = clamp(s.brake, 0, BRAKE_TIME);
    if (Number.isFinite(s.brakeAngle)) pl.brakeAngle = s.brakeAngle;
    if (Number.isFinite(s.lungeAngle)) pl.lungeAngle = s.lungeAngle;
    pl.toss = Number.isFinite(s.toss) ? clamp(s.toss, -1, 1) : -1;
    pl.delivery = s.delivery ?? 'standard';
    const n = this.net[i];
    // a big jump (sent to a service box) is taken at once; small differences are eased in
    if (!n || Math.hypot(s.x - pl.x, s.z - pl.z) > 1.5) { pl.x = s.x; pl.z = s.z; }
    this.net[i] = { x: s.x, z: s.z };
    pl.vx = s.vx; pl.vz = s.vz; pl.face = s.face;
    const hint = s.intercept;
    pl.intercept = hint && [hint.x, hint.y, hint.z, hint.t].every(Number.isFinite) ? hint : undefined;
    pl.swingT = s.swingT; pl.swingShot = s.swingShot;
    pl.shuffling = s.shuffling; pl.ready = s.ready; pl.aimTarget = s.target;
    pl.cut = Number.isFinite(s.cut) ? clamp(s.cut, 0, CUT_DURATION) : 0;
    pl.lunge = s.lunging ? (pl.lunge ?? { x: s.x, z: s.z }) : null;
    pl.lungeBonus = s.lungeBonus;
    pl.endurance = clamp(s.endurance, 0, pl.enduranceMax);
  }

  /**
   * Host: the remote player struck the ball on their screen at point p, sending it off at v.
   * Lag means the ball here is not exactly where they saw it, so this is generous: the hit
   * stands if the ball was playable and anywhere near that point in the last moments.
   */
  claimHit(i: Idx, p: V3, v: V3, shot: ShotType, quality?: number, volley?: boolean): boolean {
    if (this.phase !== 'live' || i === this.lastHitter || !this.puppet[i]) return false;
    if (![p.x, p.y, p.z, v.x, v.y, v.z].every(Number.isFinite) || Math.hypot(v.x, v.y, v.z) > 80) return false;
    const pl = this.players[i];
    if (distXZ(pl.x, pl.z, p.x, p.z) > REACH + 1.2 || p.y < 0 || p.y > REACH_MAX_Y + 0.5) return false;
    const speed = Math.hypot(this.ball.v.x, this.ball.v.y, this.ball.v.z);
    const tol = 0.8 + speed * 0.06;
    const near = (x: number, y: number, z: number): boolean => Math.hypot(x - p.x, y - p.y, z - p.z) <= tol;
    const b = this.ball.p;
    const nowOk = (this.flags.reachedFront && this.flags.bounces <= 1) || !!this.heldEnd;
    let ok = nowOk && near(b.x, b.y, b.z);
    if (!ok && (nowOk || this.heldEnd)) ok = this.ballTrail.some((q) => q.ok && near(q.x, q.y, q.z));
    if (!ok) return false;
    this.ball.p = clone(p);
    pl.swingHit = true;
    this.launchHit(i, clone(v), shot, quality, volley);
    return true;
  }

  /** Host: the remote player served on their screen. */
  claimServe(i: Idx, p: V3, v: V3, quality?: number, delivery?: Delivery): boolean {
    if (this.phase !== 'preServe' || this.server !== i || !this.puppet[i]) return false;
    if (![p.x, p.y, p.z, v.x, v.y, v.z].every(Number.isFinite) || Math.hypot(v.x, v.y, v.z) > 80) return false;
    if (delivery) this.players[i].delivery = delivery;
    this.launchServe(i, clone(p), clone(v), quality);
    return true;
  }

  private resolveFlightEnd(end: FlightEnd): void {
    const h = this.lastHitter;
    if (end.kind === 'fault') {
      this.stats.faults[h]++;
      this.endRally(other(h), 'Fault', end.detail, '5.8');
    } else if (end.kind === 'down') {
      this.stats.errors[h]++;
      this.endRally(other(h), 'Down', end.detail, '6.2');
    } else if (end.kind === 'out') {
      this.stats.errors[h]++;
      this.endRally(other(h), 'Out', end.detail, '6.2.4');
    } else {
      // the ball bounced twice before the opponent could return it
      this.stats.winners[h]++;
      const missed = this.attempts[other(h)] > 0;
      this.endRally(h, missed ? 'Not up' : '', missed ? 'The ball bounced twice before it was struck' : 'The ball bounced twice', '6.2.1');
    }
  }

  // ------------------------------------------------------------------ Rule 9

  private predict(maxT = 4): Trace {
    return trace(this.ball, this.flags, maxT);
  }

  /** Can this player get a racket to the ball somewhere along the trace? */
  canReach(i: Idx, tr: Trace, react = 0.15, t0 = 0): boolean {
    const pl = this.players[i];
    for (const s of tr.samples) {
      if (!s.hittable || s.p.y < 0.03 || s.p.y > 2.2) continue;
      const need = Math.max(0, distXZ(pl.x, pl.z, s.p.x, s.p.z) - (REACH - 0.25));
      if (need <= pl.speed * Math.max(0, s.t + t0 - react)) return true;
    }
    return false;
  }

  private ballHitsPlayer(j: Idx): void {
    this.events.push({ type: 'bodyHit', player: j, p: clone(this.ball.p) });
    const n = this.names;
    let d: Decision;
    let striker: Idx;
    if (!this.flags.reachedFront) {
      // 9.1: on its way to the front wall, the ball hits the non-striker
      striker = this.lastHitter;
      const tr = this.predict();
      const good = traceIsGood(tr);
      d = decideBallHitsNonStriker({
        wouldBeGood: good,
        direct: tr.wallsBeforeFront === 0,
        winning: good && !this.canReach(j, tr, 0.25),
        turned: this.shotTurned,
        furtherAttempt: this.shotFurther,
      });
    } else {
      // 9.2: on its return from the front wall
      striker = this.toPlay;
      const hitStriker = j === striker;
      const tr = this.predict();
      d = decideBallHitsOnReturn({
        hit: hitStriker ? 'striker' : 'nonStriker',
        strikerAttempts: this.attempts[striker],
        strikerCausedIt: this.playerGap() < 0.9,
        strikerCouldReturn: this.canReach(striker, tr, 0),
        interference: hitStriker ? decideInterference(this.assessInterference(striker)) : null,
      });
    }
    this.ball.v.x *= 0.15; this.ball.v.z *= 0.15; this.ball.v.y *= 0.3;
    const ns = other(striker);
    if (d.award === 'let') {
      this.endRally(null, 'Let', d.reason, d.rule);
    } else if (d.award === 'striker') {
      this.stats.strokes[striker]++;
      this.endRally(striker, `Stroke to ${n[striker]}`, d.reason, d.rule);
    } else {
      // the non-striker wins the rally
      this.endRally(ns, d.rule === '9.1.1' ? 'Down' : '', d.reason, d.rule);
    }
  }

  // ------------------------------------------------------------------ Rule 8

  playerGap(): number {
    const a = this.players[0];
    const b = this.players[1];
    return distXZ(a.x, a.z, b.x, b.z);
  }

  /** Where the striker would have to stand to play the earliest reachable ball. */
  intercept(i: Idx, tr: Trace): { x: number; z: number; t: number } | null {
    const pl = this.players[i];
    for (const s of tr.samples) {
      if (!s.hittable || s.p.y < 0.03 || s.p.y > 2.2) continue;
      const d = distXZ(pl.x, pl.z, s.p.x, s.p.z);
      const need = Math.max(0, d - (REACH - 0.25));
      if (need <= pl.speed * s.t) {
        const k = d > 1e-6 ? need / d : 0;
        return { x: pl.x + (s.p.x - pl.x) * k, z: pl.z + (s.p.z - pl.z) * k, t: s.t };
      }
    }
    return null;
  }

  /** Gather the facts the referee needs to rule on interference for striker s (Rule 8). */
  assessInterference(s: Idx): InterferenceCtx {
    const S = this.players[s];
    const N = this.players[other(s)];
    const tr = this.predict();
    const ip = this.intercept(s, tr);
    const couldReturn = !!ip && tr.reachedFront;
    const gap = this.playerGap();
    const sinceNHit = this.time - N.lastHitTime;

    // access along the direct path to the ball
    let access: InterferenceCtx['access'] = 'none';
    let awayX = 0, awayZ = 0;
    // if the ball cannot be reached at all, judge access along the line to where it dies
    const lastHittable = [...tr.samples].reverse().find((q) => q.hittable);
    const goal = ip ?? (lastHittable ? { x: lastHittable.p.x, z: lastHittable.p.z } : null);
    if (goal) {
      const sd = segDist(N.x, N.z, S.x, S.z, goal.x, goal.z);
      const pathLen = distXZ(S.x, S.z, goal.x, goal.z);
      if (pathLen > 0.25) {
        if (sd.d < PLAYER_R * 2 + 0.05) access = 'blocked';
        else if (sd.d < PLAYER_R * 2 + 0.25) access = 'minimal';
      }
      awayX = N.x - sd.cx; awayZ = N.z - sd.cz;
    }

    // room to swing, and freedom to hit the front wall, once the striker is at the ball
    let swing: InterferenceCtx['swing'] = 'none';
    let frontWall: InterferenceCtx['frontWall'] = 'none';
    const atBall = this.flags.reachedFront && this.flags.bounces <= 1 && distXZ(S.x, S.z, this.ball.p.x, this.ball.p.z) <= REACH + 0.25;
    if (atBall) {
      if (gap < 0.72) swing = 'prevented';
      else if (gap < 0.95) swing = 'affected';
      const plan = S.aimTarget
        ? { v: aimAtPoint(this.ball.p, this.ball.heat, S.aimTarget, S.driveSpeed), via: S.aimTarget.z < 0.1 ? ('direct' as const) : ('left' as const) }
        : makeShot('drive', this.ball.p, S.aimX, S.aimY, this.ball.heat);
      const shotBall: BallState = { p: clone(this.ball.p), v: plan.v, heat: this.ball.heat, resting: false };
      const blocked = trace(shotBall, newFlags(), 2, { x: N.x, z: N.z });
      if (blocked.end === 'obstacle' && blocked.obstacle && blocked.obstacle.beforeFront) {
        frontWall = blocked.obstacle.wallsBefore === 0 && plan.via === 'direct' ? 'direct' : 'viaSideWall';
      }
    }

    const nSpeed = Math.hypot(N.vx, N.vz);
    const al = Math.hypot(awayX, awayZ);
    const movingAway = al > 1e-6 && (N.vx * awayX + N.vz * awayZ) / al > 0.5;
    const opponentNoTime = sinceNHit < 0.55;
    const opponentEffort = opponentNoTime || (nSpeed > 0.8 && (movingAway || access === 'none'));

    let strikerEffort = this.touching > 0 || atBall;
    if (ip && !strikerEffort) {
      const dx = ip.x - S.x, dz = ip.z - S.z;
      const dl = Math.hypot(dx, dz);
      strikerEffort = dl < 0.6 || (S.vx * dx + S.vz * dz) / Math.max(dl, 1e-6) > 1.0;
    }

    // would the striker have hit a winner? try the obvious attacking shots
    let winning = false;
    if (couldReturn && ip) {
      const from = { x: ip.x, y: 0.5, z: ip.z };
      const side = from.x >= 0 ? 1 : -1;
      const tries: [ShotType, number][] = [['drop', side * 0.9], ['drive', side * 0.95], ['drive', -side * 0.8]];
      for (const [type, ax] of tries) {
        const plan = makeShot(type, from, ax, 0.2, this.ball.heat);
        const t2 = trace({ p: from, v: plan.v, heat: this.ball.heat, resting: false }, newFlags(), 4);
        if (traceIsGood(t2) && !this.canReach(other(s), t2, 0.3)) { winning = true; break; }
      }
    }

    return {
      couldReturn, strikerEffort, opponentEffort, opponentNoTime, access, swing, frontWall,
      turned: this.turned, furtherAttempt: this.attempts[s] > 0,
      playedOn: this.attempts[s] > 0 && this.attemptUnderInterference, winning,
    };
  }

  /** Rule 8.2: the striker stops and asks for a let. */
  requestLet(i: Idx): void {
    if (this.phase !== 'live' || i === this.lastHitter || this.flags.bounces >= 2) return;
    const ctx = this.assessInterference(i);
    if (!this.flags.reachedFront) {
      // Rule 8.5: if the opponent's shot then goes down or out, the player asking wins the rally
      const tr = this.predict();
      if (!traceIsGood(tr)) {
        this.stats.errors[this.lastHitter]++;
        this.endRally(i, tr.end === 'out' ? 'Out' : 'Down', "The opponent's return was not good", '8.5');
        return;
      }
    }
    this.resolveLet(i, ctx);
  }

  /**
   * Rule on interference for striker i. When the referee stopped play without being asked
   * (Rule 8.4), the striker cannot lose the rally for it: the least they get is a let.
   */
  private resolveLet(i: Idx, ctx: InterferenceCtx, refereeStopped = false): void {
    let r: InterferenceResult = decideInterference(ctx);
    if (refereeStopped && r.result === 'nolet') r = { result: 'let', rule: '8.4', reason: 'Play was stopped for safety' };
    if (r.result === 'let') {
      this.endRally(null, refereeStopped ? 'Let' : 'Yes, let', r.reason, r.rule);
    } else if (r.result === 'stroke') {
      this.stats.strokes[i]++;
      this.endRally(i, `Stroke to ${this.names[i]}`, r.reason, r.rule);
    } else {
      this.stats.noLets++;
      this.endRally(other(i), 'No let', r.reason, r.rule);
    }
  }

  // ------------------------------------------------------------------ Rule 2: scoring

  private endRally(winner: Idx | null, call: string, detail: string, rule: string): void {
    if (this.follower) return; // only the host ends rallies and keeps score
    this.heldEnd = null;
    this.ballTrail.length = 0;
    this.phase = 'dead';
    this.deadTimer = POINT_BREAK;
    this.stats.rallies++;
    this.stats.longestRally = Math.max(this.stats.longestRally, this.rallyShots);
    this.lastDecision = { call, rule, reason: detail };
    const calls: string[] = [];
    if (call) calls.push(call);
    const n = this.names;
    this.pending = 'serve';
    if (winner === null) {
      // Rule 5.3: after a let the server serves again from the same box
      this.stats.lets++;
      this.boxChoice = false;
      calls.push(scoreCall(this.score[this.server], this.score[other(this.server)]));
    } else {
      this.score[winner]++;
      const sc = this.score;
      if (gameWon(sc[winner], sc[other(winner)])) {
        this.games[winner]++;
        this.gameHistory.push([sc[0], sc[1]]);
        const need = Math.ceil(this.bestOf / 2);
        const line = `${sc[winner]}–${sc[other(winner)]}`;
        if (this.games[winner] >= need) {
          this.pending = 'match';
          this.winner = winner;
          const g = `${this.games[winner]} ${this.games[winner] === 1 ? 'game' : 'games'} to ${this.games[other(winner)] === 0 ? 'love' : this.games[other(winner)]}`;
          calls.push(`${line}, match to ${n[winner]}, ${g}`);
        } else {
          this.pending = 'game';
          calls.push(`${line}, game to ${n[winner]}`, gamesCall(this.games, n));
        }
        // Rule 2.1: the winner of the rally serves next, so the game winner serves first in the next game
        this.server = winner;
        this.serveBox = 'R';
        this.boxChoice = true;
      } else {
        if (winner !== this.server) {
          // hand out: the new server chooses the box (Rule 5.2)
          calls.push('Hand out');
          this.server = winner;
          this.serveBox = 'R';
          this.boxChoice = true;
        } else {
          this.serveBox = this.serveBox === 'R' ? 'L' : 'R';
          this.boxChoice = false;
        }
        const a = sc[this.server];
        const b = sc[other(this.server)];
        calls.push(scoreCall(a, b));
        if (a === 10 && b === 10 && !this.tenAllCalled) {
          this.tenAllCalled = true;
          calls.push('A player must win by 2 points');
        } else {
          for (const p of playerIndices) {
            if (gameWon(sc[p] + 1, sc[other(p)])) {
              calls.push(this.games[p] === Math.ceil(this.bestOf / 2) - 1 ? 'Match ball' : 'Game ball');
              break;
            }
          }
        }
      }
    }
    this.events.push({ type: 'rallyEnd', winner, calls, detail, rule });
  }

  /** A solo replay can take the place of the usual pause after scoring. */
  finishPointBreak(): void {
    if (this.phase !== 'dead' || this.follower) return;
    this.deadTimer = 0;
    if (this.pending === 'match') {
      this.phase = 'matchOver';
      this.ballVisible = false;
      this.events.push({ type: 'matchEnd', winner: this.winner as Idx });
    } else if (this.pending === 'game') {
      this.phase = 'interval';
      this.intervalTimer = this.intervalLength;
      this.ballVisible = false;
      this.events.push({ type: 'gameEnd', winner: this.server });
    } else {
      this.setupServe(this.boxChoice);
    }
  }

  private startNextGame(): void {
    this.score = [0, 0];
    this.tenAllCalled = false;
    for (const p of this.players) p.endurance = p.enduranceMax; // endurance lasts a game
    const n = this.names;
    this.events.push({ type: 'announce', calls: [gamesCall(this.games, n), `${n[this.server]} to serve`, 'Love-all'] });
    this.setupServe(true);
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }
}

export { T_SPOT };
