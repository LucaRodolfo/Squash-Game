import { expect, it } from 'vitest';
import { ShotReplay } from '../src/render/replay';
import { Sim } from '../src/sim/sim';
import { POINT_BREAK } from '../src/sim/constants';

function recordShot() {
  const sim = new Sim({ seed: 1 });
  const replay = new ShotReplay();
  sim.phase = 'live';
  for (let i = 0; i < 120; i++) {
    sim.time = i / 60;
    sim.ball.p.z = sim.players[0].z = i / 20;
    const player = i === 0 ? 0 : 1;
    replay.record(sim, i === 0 || i === 60 ? {
      type: 'hit', player, shot: 'drive', p: { ...sim.ball.p }, v: { ...sim.ball.v },
      quality: 1, speed: 3,
    } : undefined);
  }
  sim.time = 2;
  sim.ball.p.z = 6;
  sim.phase = 'dead';
  return { sim, replay };
}

it('replays only the last stroke, at a constant slow speed and an isolated picture', () => {
  const { sim, replay } = recordShot();
  expect(replay.start(sim, false, 1)).toBe(true);
  const contacts: number[] = [];
  const step = () => replay.sample(1 / 60, hit => contacts.push(hit.player));
  const first = step()!;
  expect(first.time).toBeGreaterThan(0.8);
  expect(first.time).toBeLessThan(1);
  expect(first.players[0].z).toBeCloseTo(first.ball.p.z);
  const start = first.time;
  for (let i = 0; i < 30; i++) step();
  expect(first.time - start).toBeCloseTo(0.19);
  // The second half used to accelerate after the contact window.
  for (let i = 0; i < 120; i++) step();
  expect(first.time - start).toBeCloseTo(0.95);
  for (let i = 0; i < 120; i++) step();
  expect(step()).toBeNull();
  expect(contacts).toEqual([1]);
  expect(first.ball.p.z).toBeCloseTo(6);
  expect(sim.time).toBe(2);
  expect(sim.ball.p.z).toBe(6);
  expect(sim.phase).toBe('dead');
});

it('ends before the next online serve and discards the recording on skip', () => {
  const { sim, replay } = recordShot();
  expect(replay.start(sim, true, 1)).toBe(true);
  const start = replay.sample(0, () => {})!.time;
  expect(replay.sample(1, () => {})!.time - start).toBeCloseTo(0.38);
  for (let i = 60; i < POINT_BREAK * 60; i++) replay.sample(1 / 60, () => {});
  expect(replay.sample(0, () => {})).toBeNull();
  replay.clear();
  expect(replay.active).toBe(false);
  expect(replay.start(sim, false, 1)).toBe(false);
});

it('uses the same service positions for an online preview and the real next serve', () => {
  const { sim, replay } = recordShot();
  sim.server = 1;
  sim.serveBox = 'L';
  const positions = (s: Sim) => s.players.map(p => [p.x, p.z, p.face, p.swingT]);
  const original = positions(sim);
  const preview = replay.servicePreview(sim);
  expect(positions(sim)).toEqual(original);
  expect(sim.phase).toBe('dead');
  expect(preview.phase).toBe('preServe');
  sim.finishPointBreak();
  expect(sim.phase).toBe('preServe');
  expect(positions(sim)).toEqual(positions(preview));
  expect(sim.ball.p).toEqual(preview.ball.p);
  expect(sim.drainEvents().map(e => e.type)).toEqual(['serveSetup']);
});
