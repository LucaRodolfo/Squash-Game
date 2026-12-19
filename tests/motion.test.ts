import { expect, it } from 'vitest';
import { DT, CUT_DURATION } from '../src/sim/constants';
import { advanceMotion, brakePlant, BRAKE_TIME, SPLIT_TIME, tossSeconds } from '../src/sim/motion';
import { applySnapshot, poseOf, takeSnapshot } from '../src/sim/online';
import { Sim, emptyInput } from '../src/sim/sim';
import { Stroke } from '../src/render/stroke';
import { Locomotion } from '../src/render/locomotion';

it.each([
  ['drive', false, 'standard'], ['drive', true, 'power'], ['drop', false, 'short'], ['lob', false, 'lob'],
] as const)('commits %s (power %s), then emits a single %s impact after the toss', (shot, power, delivery) => {
  const s = new Sim({ seed: 10 });
  s.startMatch(0);
  for (let i = 0; i < 150; i++) s.step([emptyInput(), emptyInput()]);
  const p = s.players[0], x = p.x;
  s.step([{ ...emptyInput(), swing: shot, power }, emptyInput()]);
  expect(p.toss).toBe(0);
  expect(p.delivery).toBe(delivery);
  const start = s.time;
  for (let j = 0; j < 120 && s.phase === 'preServe'; j++) {
    s.step([{ ...emptyInput(), swing: 'drop', box: 'L', mx: 1 }, emptyInput()]);
  }
  expect(p.x).toBe(x);
  expect(s.time - start).toBeCloseTo(tossSeconds(delivery), 5);
  expect(p.toss).toBe(-1);
  expect(s.players[1].split).toBe(SPLIT_TIME);
  const hits = s.drainEvents().filter(e => e.type === 'hit');
  expect(hits).toHaveLength(1);
  expect(hits[0]).toMatchObject({ shot: 'serve', delivery, p: s.ball.p });
});

it('reproduces foot cadence, plant and toss on a remote rig without changing the local player', () => {
  const host = new Sim(), guest = new Sim();
  host.startMatch(0);
  guest.startMatch(0);
  const p = host.players[0], local = { ...guest.players[1] };
  Object.assign(p, { stride: 0.991, brake: 0.13, brakeAngle: -1.2, split: 0.11, breathPhase: 2.8,
    lungeAngle: 0.45, toss: 0.43, delivery: 'lob', ready: true, shuffling: true });
  const state = takeSnapshot(host, 0, [], 0, 0, 0);
  applySnapshot(guest, state, { me: 1, holdRally: false, lead: 0 });
  expect(poseOf(guest, 0)).toEqual(state.pose);
  expect(guest.players[1]).toEqual(local);
  const a = new Locomotion(), b = new Locomotion();
  a.update(DT, p, 0);
  b.update(DT, guest.players[0], 0);
  expect(b).toEqual(a);
});

it('shares a single brake pulse between the squeak and the planted foot on reversal', () => {
  const p = new Sim().players[0];
  Object.assign(p, { vx: 1.9, cut: CUT_DURATION });
  expect(brakePlant(p, 2.7, 0, DT)).toBe(true);
  expect(p.brake).toBe(BRAKE_TIME);
  const g = new Locomotion();
  for (let i = 0; i < 10; i++) {
    advanceMotion(p, DT);
    g.update(DT, p, 0);
    expect(brakePlant(p, 2.7, 0, DT)).toBe(false);
  }
  expect(g.brake).toBeGreaterThan(0.8);
  expect(g.bank).toBeLessThan(0);
});

it('shortens volleys and holds the smash for the first 36 ms of the hit effect', () => {
  const p = Object.assign(new Sim().players[0], { x: 0, z: 0 });
  const ball = { x: 0.54, y: 1.4, z: -0.51 };
  const swing = (volley: boolean, smash = false) => {
    const stroke = new Stroke();
    stroke.contact(ball, smash ? 'smash' : 'drive', volley);
    stroke.update(DT, p, 0, ball, true);
    return stroke;
  };
  const volley = swing(true), drive = swing(false), smash = swing(false, true);
  for (const stroke of [drive, volley]) stroke.update(0.24, p, 0, ball, true);
  expect(volley.weight).toBeLessThan(drive.weight);
  smash.update(0.035, p, 0, ball, true);
  expect(smash.head.toArray()).toEqual([ball.x, ball.y, ball.z]);
  smash.update(0.04, p, 0, ball, true);
  expect(smash.head.y).toBeLessThan(ball.y);
});
