import { describe, expect, it } from 'vitest';
import { Stroke } from '../src/render/stroke';
import { Sim } from '../src/sim/sim';
import { SWING_END, SWING_TOTAL } from '../src/sim/constants';
import type { ShotType } from '../src/sim/shots';

const player = () => Object.assign(new Sim({ seed: 1 }).players[0], { x: 0, z: 0 });
const ball = { x: 0.7, y: 0.94, z: -0.45 };

describe('racket animation', () => {
  it('coils on opposite sides for a forehand and a backhand', () => {
    const p = player(), stroke = new Stroke();
    p.ready = true;
    stroke.update(0.5, p, 0, ball, true);
    expect(stroke.twist).toBeLessThan(0);
    expect(stroke.head.x).toBeGreaterThan(0);
    stroke.update(0.5, p, 0, { ...ball, x: -0.7 }, true);
    expect(stroke.twist).toBeGreaterThan(0);
    expect(stroke.head.x).toBeLessThan(0);
  });

  it('uses the impact in player space even if the ball has moved away', () => {
    const p = player(), stroke = new Stroke();
    p.x = 1;
    p.z = 5;
    const point = { x: 0.6, y: 0.8, z: 4.3 };
    stroke.contact(point, 'drive');
    point.z = 0;
    stroke.update(1 / 60, p, Math.PI / 2, point, true);
    expect(stroke.head.x).toBeCloseTo(0.7);
    expect(stroke.head.y).toBeCloseTo(0.8);
    expect(stroke.head.z).toBeCloseTo(-0.4);
    expect(stroke.weight).toBe(1);
  });

  it('waits for an incoming ball and finishes a late return after the swing window', () => {
    const p = player(), stroke = new Stroke();
    const v = { x: 0, y: 0, z: 10 };
    for (let i = 0; i <= 10; i++) {
      p.swingT = i / 60;
      stroke.update(1 / 60, p, 0, { ...ball, z: -4 + v.z * p.swingT }, true, v);
    }
    expect(stroke.through).toBe(0);
    expect(stroke.head.y).toBeGreaterThan(1.5);
    p.swingT = SWING_END;
    stroke.contact(ball, 'drive');
    stroke.update(1 / 60, p, 0, ball, true);
    expect(stroke.head.toArray()).toEqual([ball.x, ball.y, ball.z]);
    p.swingT = -1;
    stroke.update(SWING_TOTAL - SWING_END + 0.01, p, 0, ball, true);
    expect(stroke.through).toBeGreaterThan(0.8);
    stroke.update(0.4, p, 0, ball, true);
    expect(stroke.weight).toBeLessThan(0.01);
  });

  it('gives each shot an appropriate finish and recovery', () => {
    const finish = (shot: ShotType) => {
      const p = player(), stroke = new Stroke();
      stroke.contact(shot === 'smash' ? { ...ball, y: 2.1 } : ball, shot);
      stroke.update(1 / 60, p, 0, ball, true);
      stroke.update(0.15, p, 0, ball, true);
      return stroke;
    };
    const drive = finish('drive');
    expect(finish('smash').head.y).toBeLessThan(1);
    expect(finish('lob').head.y).toBeGreaterThan(drive.head.y);
    expect(finish('drop').weight).toBeLessThan(drive.weight);
  });

  it('recovers from a miss and discards a pending strike between points', () => {
    const p = player(), stroke = new Stroke();
    for (let i = 0; i <= 25; i++) {
      p.swingT = i / 60;
      stroke.update(1 / 60, p, 0, { ...ball, z: -8 }, true);
      expect(stroke.head.length()).toBeLessThan(2.5);
    }
    expect(stroke.weight).toBeLessThan(0.02);
    stroke.contact(ball, 'lob');
    stroke.reset();
    p.swingT = -1;
    stroke.update(1 / 60, p, 0, ball, false);
    expect(stroke.weight).toBe(0);
  });
});
