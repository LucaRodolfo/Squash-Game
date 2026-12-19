import { PerspectiveCamera, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { Celebration } from '../src/render/celebration';
import { POINT_BREAK } from '../src/sim/constants';
import { Sim } from '../src/sim/sim';

it.each([
  [1, 0, 0, true],  // ace
  [1, 0, 1, false], // serve fault
  [2, 1, 1, true],  // first return wins
  [2, 1, 0, false], // first return goes out
  [3, 0, 0, false],
  [20, 1, 1, false],
  [21, 0, 1, true],
  [25, 0, null, false],
] as const)('filters %i hits with last hitter %s and winner %s', (hits, hitter, winner, show) => {
  const sim = new Sim({ seed: 42 });
  sim.stats.rallies = 1;
  sim.rallyShots = hits;
  sim.lastHitter = hitter;
  expect(!!Celebration.forPoint(sim, winner)).toBe(show);
});

it('spaces long rallies by three scored points, rotating moves only on close-ups', () => {
  const sim = new Sim({ seed: 42 });
  const point = (hits: number, winner: 0 | 1 | null) => {
    sim.stats.rallies++;
    if (winner === null) sim.stats.lets++;
    sim.rallyShots = hits;
    sim.lastHitter = winner ?? 0;
    return Celebration.forPoint(sim, winner)?.move;
  };
  expect(point(8, 0)).toBeUndefined();
  expect(point(21, 1)).toBe('pump');
  expect(point(24, 0)).toBeUndefined();
  expect(point(27, null)).toBeUndefined();
  expect(point(22, 1)).toBeUndefined();
  expect(point(34, 0)).toBe('twirl');
  expect(point(1, 1)).toBe('flip');
  expect(point(2, 0)).toBe('bow');
  expect(point(21, 1)).toBe('pump');
});

it('always celebrates a game or match win, including at deuce and during the cooldown', () => {
  const sim = new Sim({ seed: 42 });
  sim.rallyShots = 7;
  sim.score = [11, 10];
  expect(Celebration.forPoint(sim, 0)).toBeNull();
  sim.score = [12, 10];
  expect(Celebration.forPoint(sim, 0)?.winner).toBe(0);

  sim.rallyShots = 23;
  sim.stats.rallies = 40;
  sim.score = [8, 10];
  expect(Celebration.forPoint(sim, 1)?.winner).toBe(1);
  sim.stats.rallies++;
  sim.score = [8, 11];
  sim.winner = 1;
  expect(Celebration.forPoint(sim, 1)?.winner).toBe(1);
});

it('frames a stationary winner without changing live state, then fades before service', () => {
  const sim = new Sim({ seed: 2 });
  sim.time = 70;
  Object.assign(sim.players[1], { x: 3, z: 9, cut: 0.1, vx: 3, swingT: 0.2, ready: true });
  const before = { ...sim.players[1] };
  sim.rallyShots = 2;
  sim.lastHitter = 1;
  const cut = Celebration.forPoint(sim, 1)!;
  for (const aspect of [16 / 9, 9 / 16]) {
    const camera = new PerspectiveCamera(aspect < 1.5 ? 54 : 46, aspect);
    expect(cut.player).toMatchObject({ vx: 0, swingT: -1, ready: false, cut: 0 });
    for (const elapsed of [0, 0.9, POINT_BREAK - 0.3, POINT_BREAK]) {
      cut.frame(camera, sim.time + elapsed);
      camera.updateMatrixWorld();
      const head = new Vector3(cut.player.x, 1.8, cut.player.z).project(camera);
      expect(Math.abs(head.x)).toBeLessThan(0.8);
      expect(Math.abs(head.y)).toBeLessThan(0.8);
      expect(cut.returning).toBe(elapsed === POINT_BREAK);
    }
  }
  expect(sim.players[1]).toEqual(before);
});
