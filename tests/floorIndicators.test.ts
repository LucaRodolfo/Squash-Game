import { expect, it, vi } from 'vitest';
import { ShaderMaterial } from 'three';
import { FloorIndicators } from '../src/render/floorIndicators';
import { CUT_DURATION } from '../src/sim/constants';
import { Sim } from '../src/sim/sim';

function rally() {
  const sim = new Sim({ seed: 1 });
  sim.phase = 'live';
  sim.ballVisible = true;
  sim.lastHitter = 1;
  sim.flags.reachedFront = true;
  sim.ball.resting = false;
  sim.ball.p = { x: 1.7, y: 0.72, z: 6.45 };
  sim.ball.v = { x: 0, y: 0, z: 6 };
  const p = Object.assign(sim.players[0], { x: 0, z: 7 });
  const rings = new FloorIndicators();
  const u = (rings.mesh.material as ShaderMaterial).uniforms;
  return { sim, p, rings, u };
}

it('hides both rings at zero and restores their shared opacity without changing lunge eligibility', () => {
  const { sim, rings, u } = rally();
  const spot = vi.spyOn(sim, 'lungeSpot');
  rings.update(sim, 0, true, false, 0);
  expect(rings.mesh.visible).toBe(false);
  expect(spot).not.toHaveBeenCalled();
  rings.update(sim, 0, true, false, 0.4);
  expect(rings.mesh.visible).toBe(true);
  expect(u.intensity.value).toBe(0.4);
  expect(u.available.value).toBe(1);
});

it('shows a reachable lunge outside racket range and checks resource limits immediately', () => {
  const { sim, p, rings, u } = rally();
  expect(sim.lungeSpot(0)).toBeTruthy();
  const spot = vi.spyOn(sim, 'lungeSpot');
  rings.update(sim, 0, true, false);
  rings.update(sim, 0, true, false);
  expect(spot).toHaveBeenCalledTimes(1);
  expect(u.available.value).toBe(1);
  expect(u.ready.value).toBe(0);
  p.lungeCool = 0.2;
  rings.update(sim, 0, true, false);
  expect(u.available.value).toBe(0);
  p.lungeCool = 0;
  p.endurance = 0;
  rings.update(sim, 0, true, false);
  expect(u.available.value).toBe(0);
  p.endurance = 1;
  sim.ball.p.x = 3;
  rings.update(sim, 0, true, false);
  expect(u.available.value).toBe(0);
});

it('keeps reach feedback through boosts and hides the rings outside live play', () => {
  const { sim, p, rings, u } = rally();
  sim.ball.p.x = 0.7;
  p.cut = CUT_DURATION;
  rings.update(sim, 0, true, false);
  expect(u.ready.value).toBe(1);
  expect(u.boost.value).toBe(1);
  rings.update(sim, 0, true, true);
  expect(u.boost.value).toBe(0);
  expect(u.ready.value).toBe(1);
  sim.lastHitter = 0;
  rings.update(sim, 0, true, false);
  expect(u.ready.value).toBe(0);
  expect(u.available.value).toBe(0);
  sim.phase = 'preServe';
  rings.update(sim, 0, true, false);
  expect(rings.mesh.visible).toBe(false);
});
