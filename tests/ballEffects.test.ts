import { describe, expect, it, vi } from 'vitest';
import { Group, PerspectiveCamera, Vector3 } from 'three';
import { BallEffects } from '../src/render/ballEffects';

const camera = new PerspectiveCamera();
camera.position.set(0, 5, 16);
camera.lookAt(0, 1, 3);
camera.updateMatrixWorld();
const hit = {
  type: 'hit', player: 0, shot: 'smash', quality: 1, speed: 36,
  p: { x: 2, y: 2.1, z: 6 }, v: { x: -8, y: -5, z: -34 },
} as const;

describe('ball effects', () => {
  it('preserves contact anchors, releases squash and resets between points', () => {
    const fx = new BallEffects(), ball = new Group();
    const wall = { x: 1, y: 1.2, z: 0.02 };
    fx.hit(hit);
    fx.bounce(wall, { x: 0, y: 0, z: 1 }, 30, 'front', false);
    ball.position.set(1, 1.1, 0.25);
    fx.update(0.016, camera, ball, hit.v, true);
    expect(ball.scale.z).toBeLessThan(1);
    expect(ball.scale.x * ball.scale.y * ball.scale.z).toBeCloseTo(1);
    const center = new Vector3().fromBufferAttribute(fx.trail.geometry.getAttribute('position'), 7);
    expect(center.distanceTo(wall)).toBeLessThan(1e-5);
    expect(ball.position.toArray()).toEqual([1, 1.1, 0.25]);
    fx.update(0.08, camera, ball, hit.v, true);
    fx.update(0.016, camera, ball, hit.v, true);
    expect(ball.scale.z).toBeGreaterThan(1);
    fx.reset();
    expect(fx.sparks.geometry.drawRange.count).toBe(0);
    expect(fx.trail.geometry.drawRange.count).toBe(0);
  });

  it('scales particles and keeps the tracer in every mode', () => {
    const counts = (['minimal', 'standard', 'cinematic'] as const).map(level => {
      const fx = new BallEffects(), ball = new Group();
      fx.intensity = level;
      fx.hit(hit);
      ball.position.set(2, 2, 5.7);
      fx.update(0.016, camera, ball, hit.v, true);
      expect(fx.trail.geometry.drawRange.count).toBeGreaterThan(0);
      return fx.sparks.geometry.drawRange.count;
    });
    expect(counts[0]).toBe(0);
    expect(counts[1]).toBeGreaterThan(0);
    expect(counts[2]).toBeGreaterThan(counts[1]);
  });

  it('respects reduced motion even in cinematic mode', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    try {
      const fx = new BallEffects();
      fx.intensity = 'cinematic';
      expect(fx.minimal).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });

  it('distinguishes timing, boasts, smashes and tin contact', () => {
    const fx = new BallEffects();
    expect(fx.hit(hit)).not.toBe(fx.hit({ ...hit, quality: 0.5 }));
    const n = new Vector3(0, 0, 1);
    const fire = fx.bounce(hit.p, n, 35, 'front', false).color;
    fx.hit({ ...hit, shot: 'boast' });
    const purple = fx.bounce(hit.p, n, 20, 'left', false).color;
    expect(purple).not.toBe(fire);
    expect(fx.bounce(hit.p, n, 20, 'front', true).color).toBe(0xff251c);
  });
});
