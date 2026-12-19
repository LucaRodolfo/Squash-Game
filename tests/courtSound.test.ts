import { expect, it, vi } from 'vitest';
import { Sound } from '../src/audio';
import { rubber, strike } from '../src/courtSound';
import { SPLIT_TIME } from '../src/sim/motion';
import { Sim } from '../src/sim/sim';

it('keeps generated court sounds finite, normalized and faded at the seams', () => {
  const hard = strike(true, 1710), soft = strike(false, 930);
  expect(hard.length).toBeGreaterThan(soft.length);
  for (const data of [hard, soft, rubber(2550, 0.048, 0.13)]) {
    expect(data.every(Number.isFinite)).toBe(true);
    expect(Math.max(...data.map(Math.abs))).toBeCloseTo(1);
    expect(Math.abs(data[0])).toBe(0);
    expect(Math.abs(data[data.length - 1])).toBe(0);
  }
});

it('tracks planted feet through forward, reverse, shuffle and split-step motion', () => {
  const sound = new Sound();
  const shoe = vi.spyOn(sound, 'squeak').mockImplementation(() => {});
  const p = new Sim().players[0];
  const random = vi.spyOn(Math, 'random').mockReturnValue(0);
  try {
    p.vx = 3;
    for (const stride of [0.1, 0.28, 0.65, 0.8, 0.99, 0.01]) {
      p.stride = stride;
      sound.footwork(0, p);
    }
    expect(shoe).toHaveBeenCalledTimes(2);
    for (const stride of [0.98, 0.72, 0.35, 0.19]) {
      p.stride = stride;
      sound.footwork(0, p);
    }
    expect(shoe).toHaveBeenCalledTimes(4);
    p.shuffling = true;
    p.stride = 0.55;
    sound.footwork(0, p);
    expect(shoe).toHaveBeenCalledTimes(5);
    p.vx = 0;
    p.split = SPLIT_TIME;
    sound.footwork(1, p);
    p.split *= 0.5;
    sound.footwork(1, p);
    sound.footwork(1, p);
    expect(shoe).toHaveBeenCalledTimes(6);
    expect(shoe).toHaveBeenLastCalledWith(1, 0.52);
  } finally {
    random.mockRestore();
  }
});
