import { MathUtils, type PerspectiveCamera } from 'three';
import { POINT_BREAK } from '../sim/constants';
import { gameWon } from '../sim/rules';
import type { Idx, PlayerState, Sim } from '../sim/sim';

const { clamp, smoothstep } = MathUtils;
const moves = ['pump', 'twirl', 'flip', 'bow'] as const;
type Move = typeof moves[number];
const flightTime = 0.68;

/** Sample in match seconds, including on a slow frame that crosses release or catch. */
export function celebratePose(move: Move, t: number) {
  const beat = (a: number, b: number, c: number, d: number) =>
    smoothstep(t, a, b) - smoothstep(t, c, d);
  const pump = move === 'pump';
  const up = pump ? beat(0.08, 0.52, 0.62, 0.86) : 0;
  const pull = pump ? beat(0.6, 0.86, 1.12, 1.72) : 0;
  const curl = pump ? beat(0, 0.33, 1.2, 1.78) : 0;
  const bow = move === 'bow' ? beat(0.26, 0.85, 1.03, 1.69) : 0;
  const salute = move === 'bow' ? beat(0, 0.43, 1.33, 1.85) : 0;

  const flip = move === 'flip';
  const twirl = move === 'twirl';
  const lift = flip ? beat(0.2, 0.55, 1.23, 1.81) : twirl ? beat(0, 0.42, 1.28, 1.82) : 0;
  const dip = flip ? beat(0, 0.27, 0.27, 0.55) + beat(1.23, 1.36, 1.36, 1.62) : 0;
  const spin = twirl ? smoothstep(t, 0.24, 1.48) * Math.PI * 2 : 0;
  const flick = twirl ? Math.sin(spin) * lift : 0;
  const catchDip = flip ? beat(1.23, 1.36, 1.37, 1.65) : 0;
  const brace = pump ? beat(0, 0.21, 0.25, 0.56) : 0;
  const settle = bow ? beat(0.44, 0.91, 1.17, 1.78) : 0;
  const flight = flip ? clamp((t - 0.55) / flightTime, 0, 1) : 0;
  const arc = 4.905 * flightTime ** 2 * flight * (1 - flight);
  const nod = move === 'bow' ? beat(0.16, 0.65, 1.15, 1.68) : 0;
  return {
    pump, spin, flight, arc, fist: curl,
    open: 0.42 * salute + 0.48 * lift,
    shift: -0.066 * up + 0.067 * pull + 0.036 * flick + 0.041 * catchDip - 0.037 * settle,
    roll: (twirl ? -1.46 : -0.98) * lift + 0.32 * Math.sin(spin),
    drop: 0.048 + 0.04 * brace + 0.072 * pull + 0.044 * dip + 0.035 * bow - 0.021 * up,
    lean: 0.073 + 0.14 * brace + 0.23 * pull - 0.12 * up + 0.88 * bow + 0.1 * dip,
    twist: 0.33 * up - 0.38 * pull - 0.18 * lift + 0.095 * flick + 0.085 * settle,
    pitch: 0.13 * up - 0.21 * pull - 0.24 * nod + 0.91 * arc - 0.19 * lift - 0.1 * dip,
    gaze: -0.46 * lift + 0.085 * flick - 0.1 * pull,
    // Arm directions in player space. Negative Z is forward.
    leftUpper: [-0.32 - 0.45 * up + 0.21 * salute, -1 + 1.65 * up, -0.1 - 0.5 * up - 0.75 * salute],
    leftLower: [0.09 + 0.24 * curl - 0.16 * pull + 0.82 * salute, -0.9 + 1.77 * curl + 1.44 * salute, -0.35 - 0.3 * pull - 0.14 * salute],
    rightUpper: [0.34 + 0.72 * lift + 0.17 * flick, -1 + 0.37 * lift, -0.1 - 0.49 * lift + 0.13 * flick + 0.32 * pull],
    rightLower: [0.24 + 0.24 * flick + (twirl ? 0.75 : 0.35) * lift, -0.86 + (twirl ? 0.38 : 1.08) * lift - 0.52 * dip, -0.52 - 0.48 * lift],
    shaftAngle: 0.58 + (twirl ? 1.82 : 1.02) * lift - 0.25 * dip + 0.31 * flick - 0.24 * settle,
  };
}
export type CelebrationPose = ReturnType<typeof celebratePose>;

// Each match has its own rotation and cooldown, shared across players and games.
const sequences = new WeakMap<Sim, { nextMove: number; lastLongPoint: number }>();

/** A render-only pose. The winner can still move in the simulation and on the network. */
export class Celebration {
  readonly player: PlayerState;
  private readonly start: number;
  returning = false;

  static forPoint(sim: Sim, winner: Idx | null): Celebration | null {
    if (winner === null) return null;
    const point = sim.stats.rallies - sim.stats.lets;
    const sequence = sequences.get(sim) ?? { nextMove: 0, lastLongPoint: -Infinity };
    // The final score is already posted during the point break, before the interval or results.
    const clinched = gameWon(sim.score[winner], sim.score[1 - winner]);
    if (sim.rallyShots > 20) {
      if (!clinched && point - sequence.lastLongPoint < 3) return null;
      sequence.lastLongPoint = point;
    } else if (!clinched) {
      // The serve counts as hit one. A fault or a failed return isn't a winning shot.
      if ((sim.rallyShots !== 1 && sim.rallyShots !== 2) || winner !== sim.lastHitter) return null;
    }
    const move = moves[sequence.nextMove];
    sequence.nextMove = (sequence.nextMove + 1) % moves.length;
    sequences.set(sim, sequence);
    return new Celebration(sim, winner, move);
  }

  private constructor(sim: Sim, readonly winner: Idx, readonly move: Move) {
    this.start = sim.time;
    const p = sim.players[winner];
    this.player = { ...p, x: clamp(p.x, -1.65, 1.65), z: clamp(p.z, 2, 5.5), face: -Math.PI,
      vx: 0, vz: 0, ready: false, shuffling: false, lunge: null, lungeBonus: 0, cut: 0, swingT: -1 };
  }

  frame(camera: PerspectiveCamera, time: number): CelebrationPose {
    const t = clamp(time - this.start, 0, POINT_BREAK);
    this.returning = t >= POINT_BREAK - 0.2;
    const push = smoothstep(t, 0, POINT_BREAK);
    const { x, z } = this.player;
    const trick = this.move === 'flip' || this.move === 'twirl';
    const offset = (trick ? 0.58 : 0.4) * Math.min(camera.aspect / 1.5, 1);
    // Reserve the top strip for the scoreboard at the highest point of the flip.
    const flip = this.move === 'flip';
    const distance = Math.max((flip ? 3.76 : trick ? 3.48 : 3.05) - 0.28 * push, (trick ? 2.34 : 1.66) / camera.aspect);
    camera.position.set(x - 1.05 + 0.62 * push, 1.15 - 0.16 * push, z + distance);
    camera.lookAt(x - offset, flip ? 1.35 : trick ? 1.18 : 1.06, z);
    return celebratePose(this.move, t);
  }
}
