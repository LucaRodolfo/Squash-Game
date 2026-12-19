// Court dimensions from the WSF Court Specifications (singles), in metres.
// Coordinates: x across the court (-3.2 left .. +3.2 right, seen from the back wall),
// y up, z from the front wall (0) to the back wall (9.75).
export const COURT = {
  L: 9.75, // length between playing surfaces
  W: 6.4, // width between playing surfaces
  HW: 3.2,
  FRONT_OUT: 4.57, // lower edge of the front wall line
  BACK_OUT: 2.13, // lower edge of the back wall line
  SERVICE_LINE: 1.78, // lower edge of the service line
  TIN: 0.48, // top of the tin (including its 50 mm top line)
  LINE: 0.05, // width of all lines
  SHORT_Z: 9.75 - 4.26, // edge of the short line nearest the back wall
  BOX: 1.6, // internal size of the service boxes
  CEILING: 5.64, // minimum clear height
};

/** Height of the side wall out-line (lower edge) at distance z from the front wall. */
export function sideOutHeight(z: number): number {
  return COURT.FRONT_OUT - ((COURT.FRONT_OUT - COURT.BACK_OUT) * z) / COURT.L;
}

export const BALL_R = 0.02; // 40 mm ball
export const G = 9.81;
export const DRAG = 0.0155; // 0.5 * rho * Cd * A / m for a 24 g, 40 mm ball

export const PLAYER_R = 0.3; // body radius for player-player collisions
export const BODY_HIT_R = 0.26; // body radius for ball-player collisions
export const PLAYER_H = 1.8;
export const REACH = 1.3; // horizontal racket reach from body centre
export const REACH_MIN_Y = 0.02;
export const REACH_MAX_Y = 2.35;
export const OVERHEAD_Y = 1.9;

export const SWING_START = 0.06; // racket can meet the ball from here ...
export const SWING_END = 0.3; // ... until here (seconds after the swing starts)
export const SWING_TOTAL = 0.42;

export const DT = 1 / 240;

export type Box = 'L' | 'R';
export const boxSide = (b: Box): number => (b === 'R' ? 1 : -1);

/** A lunge works when the ball comes within this distance of the player: 50% beyond normal reach. */
export const LUNGE_DIST = REACH * 1.5;
export const LUNGE_SPEED = 8.5;
/** Shuffling is this fraction of sprint speed and costs no endurance. */
export const SHUFFLE_FACTOR = 0.5;
export const PERFECT_CONTACT = 0.96;
export const LUNGE_COST = 0.2;
export const PERFECT_RECOVERY = LUNGE_COST / 4;
export const CUT_DURATION = 0.2;

/** Time between the referee's decision and the next serve or interval. */
export const POINT_BREAK = 1.9;
