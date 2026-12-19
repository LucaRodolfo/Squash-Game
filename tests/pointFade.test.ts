import { expect, it } from 'vitest';
import { PointFade } from '../src/render/pointFade';

it.each([20, 60, 144])('covers both replay cuts with black at %i fps', fps => {
  const fade = new PointFade();
  const dt = 1 / fps;
  for (const action of ['enter', 'endReplay'] as const) {
    fade[action]();
    let result = fade.step(dt, true, false);
    expect(result).toBe('hold');
    for (let i = 0; result === 'hold' && i < fps; i++) {
      const before = fade.opacity;
      result = fade.step(dt, true, false);
      expect(fade.opacity).toBeGreaterThan(before);
    }
    expect(result).toBe(action === 'enter' ? 'draw' : 'finishReplay');
    expect(fade.opacity).toBe(1);
    for (let i = 0; i < fps; i++) expect(fade.step(dt, true, false)).toBe('draw');
    expect(fade.opacity).toBe(0);
  }
  for (let i = 0; i < fps * 0.2; i++) fade.step(dt, true, true);
  expect(fade.opacity).toBe(1);
  for (let i = 0; i < fps * 0.2; i++) fade.step(dt, false, false);
  expect(fade.opacity).toBe(0);
});

it('does not hold a new serve behind an interrupted cut', () => {
  const fade = new PointFade();
  fade.enter();
  fade.step(0.05, true, false);
  fade.endReplay();
  expect(fade.step(0.05, false, false)).toBe('draw');
  fade.reset();
  expect(fade.opacity).toBe(0);
  expect(fade.step(0.01, true, false)).toBe('draw');
});
