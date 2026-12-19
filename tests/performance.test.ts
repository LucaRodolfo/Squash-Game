import { describe, expect, it } from 'vitest';
import { FrameBudget } from '../src/render/frameBudget';
import { newBall } from '../src/sim/ball';
import { DT } from '../src/sim/constants';
import { newFlags, trace } from '../src/sim/rules';
import type { V3 } from '../src/sim/math';

describe('adaptive resolution', () => {
  it.each([.65, .75 / 1.5, .85 / 2])('respects the configured floor %f and hysteresis', minimum => {
    const b = new FrameBudget();
    b.minimum = minimum;
    for (let i=0;i<600;i++) b.sample(1/40);
    expect(b.scale).toBe(minimum);
    for (let i=0;i<240;i++) b.sample(1/144);
    expect(b.scale).toBe(minimum);
    for (let i=0;i<1200;i++) b.sample(1/144);
    expect(b.scale).toBeGreaterThan(minimum);
  });

  it('reacts within a third of a second at 30 FPS and recovers at 60 FPS', () => {
    const b = new FrameBudget();
    for (let i = 0; i < 10; i++) b.sample(1 / 30);
    expect(b.scale).toBeLessThan(1);
    for (let i = 0; i < 1200; i++) b.sample(1 / 60);
    expect(b.scale).toBe(1);
  });

  it('ignores an isolated hitch and hidden-tab gaps but counts persistent 15 FPS', () => {
    const b = new FrameBudget();
    b.sample(0.15);
    b.sample(5);
    for (let i = 0; i < 120; i++) b.sample(1 / 60);
    expect(b.scale).toBe(1);
    for (let i = 0; i < 120; i++) b.sample(1 / 15);
    expect(b.scale).toBe(0.5);
  });
});

it('reuses flight vertices without changing bounces, decisions or the AI path', () => {
  const ball = newBall();
  ball.v = { x: 9, y: 4, z: -18 };
  const path: V3[] = [];
  for (const stop of [null, 'bounce', 'front'] as const) {
    const first = path[0];
    const full = trace(ball, newFlags(), 3, null, DT, stop);
    const ribbon = trace(ball, newFlags(), 3, null, DT, stop, path);
    const solver = trace(ball, newFlags(), 3, null, DT, stop, false);
    expect(ribbon).toEqual({ ...full, samples: [] });
    expect(solver).toEqual(ribbon);
    expect(path).toEqual([ball.p, ...full.samples.map(s => s.p)]);
    if (first) expect(path[0]).toBe(first);
  }
});
