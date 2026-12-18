import { describe, expect, it } from 'vitest';
import { Sim, emptyInput } from '../src/sim/sim';
import { lessons, Tutorial } from '../src/sim/tutorial';
import { SERVE_AIM_Y } from '../src/sim/shots';

function practice(id: string) {
  const t = new Tutorial();
  const s = new Sim({ seed: 2 });
  t.index = lessons.findIndex(l => l.id === id);
  t.setup(s);
  return { s, t };
}

describe('tutorial', () => {
  it('requires three player points in the Easy match, ignoring lets, losses and practice', () => {
    const { t } = practice('power');
    t.recordPoint(0);
    expect(t.points).toBe(0);
    t.index = lessons.length - 1;
    t.setup(new Sim({ seed: 1 }));
    for (const winner of [0, 1, null, 0, 1] as const) t.recordPoint(winner);
    expect(t.complete).toBe(false);
    expect(t.points).toBe(2);
    t.setup(new Sim({ seed: 3 }));
    t.recordPoint(0);
    expect(t.complete).toBe(true);
  });

  it('waits for the player and gives a new feed after the wrong direction or a miss', () => {
    const { t, s } = practice('left');
    for (let i = 0; i < 1000; i++) t.step(s, emptyInput());
    expect(s.ballVisible).toBe(false);
    for (let i = 0; i < 500 && !s.inReach(0); i++) t.step(s, { ...emptyInput(), ready: true });
    t.step(s, { ...emptyInput(), swing: 'drive', swipe: 1 });
    for (let i = 0; i < 1500 && !t.next; i++) t.step(s, emptyInput());
    expect(t.next).toBe(true);
    expect(t.passed).toBe(false);
    const retry = new Sim({ seed: 4 });
    t.setup(retry);
    expect(t.lesson.id).toBe('left');
    for (let i = 0; i < 1500 && !t.next; i++) t.step(retry, { ...emptyInput(), ready: true });
    expect(t.feedback).toContain('Missed');
    expect(t.passed).toBe(false);
  });

  it('requires the right wall, boast style and a legal bounce in each swipe drill', () => {
    for (const id of ['bank', 'defend', 'attack']) for (const correct of [true, false]) {
      const { t, s } = practice(id);
      for (let i = 0; i < 500 && !s.inReach(0); i++) t.step(s, { ...emptyInput(), ready: true });
      t.step(s, { ...emptyInput(), swing: correct ? 'boast' : 'drive', swipe: t.lesson.lane, boast: correct ? t.lesson.boast : undefined });
      for (let i = 0; i < 1500 && !t.feedback; i++) t.step(s, emptyInput());
      expect(t.feedback).toBeTruthy();
      expect(t.passed, id + ' ' + t.feedback).toBe(correct);
    }
  });

  it('requires a timed power serve and a legal landing', () => {
    for (const [power, y, ok] of [[false, SERVE_AIM_Y, false], [true, 1, false], [true, SERVE_AIM_Y, true]] as const) {
      const { s, t } = practice('power');
      for (let i = 0; i < 150; i++) t.step(s, emptyInput());
      t.step(s, { ...emptyInput(), swing: 'drive', power, target: { x: 0, y, z: 0 } });
      for (let i = 0; i < 800 && !t.feedback; i++) t.step(s, emptyInput());
      expect(t.feedback).toBeTruthy();
      expect(t.passed).toBe(ok);
    }
  });
});
