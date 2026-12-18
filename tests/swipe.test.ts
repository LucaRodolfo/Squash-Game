import { describe, expect, it } from 'vitest';
import { COURT, DT } from '../src/sim/constants';
import { newFlags, trace } from '../src/sim/rules';
import { SERVE_AIM_Y, serveContact, serveIsGood, serveVelocity } from '../src/sim/shots';
import { swipeBoast, readSwipe, swipeError, swipeShot } from '../src/sim/swipe';

describe('swipe aiming', () => {
  it('banks once off the selected or nearest wall with distinct legal heights', () => {
    for (const x of [-2, 1]) for (const z of [1.5, 5, 9]) for (const lane of [-1, 0, 1] as const) {
      const p = { x, y: 1, z };
      let last = COURT.TIN;
      for (const style of ['attacking', 'standard', 'defensive'] as const) {
        const v = swipeBoast(style, lane, p, 0.5, 29);
        expect(Math.sign(v.x)).toBe(lane || Math.sign(x));
        const tr = trace({ p, v, heat: 0.5, resting: false }, newFlags(), 4, null, DT, 'bounce');
        expect(tr.wallsBeforeFront).toBe(1);
        expect(tr.firstBounce).toBeTruthy();
        expect(tr.frontPoint!.y).toBeGreaterThan(last);
        last = tr.frontPoint!.y;
      }
    }
  });

  it('ignores jitter and recognises all nine selections', () => {
    for (const lane of [-1, 0, 1]) for (const y of [-1, 0, 1]) {
      expect(readSwipe(60 * lane + 3, 60 * y - 4)).toEqual({ lane, shot: y < 0 ? 'lob' : y > 0 ? 'drop' : 'drive' });
    }
  });

  it('penalises waiting too long for contact, hitting late and reaching behind the body', () => {
    const pl = { x: 0, z: 4, vx: 0, vz: 0, face: 0, swingT: 0.06 };
    const p = { x: 0.7, y: 0.8, z: 3.8 };
    const v = { x: 0, y: 0, z: 9 };
    expect(swipeError(pl, p, v)).toBe(0);
    expect(swipeError({ ...pl, swingT: 0.25 }, p, v)).toBeGreaterThan(0.6);
    expect(swipeError(pl, { ...p, z: 4.65 }, v)).toBeGreaterThan(0.5);
    expect(swipeError(pl, p, { ...v, x: 12 })).toBeGreaterThan(0);
  });

  it('the centred precision target serves into the opposite quarter from both boxes', () => {
    for (const box of ['L', 'R'] as const) for (const shot of ['drive', 'drop', 'lob'] as const) {
      const p = serveContact(box === 'L' ? -2.35 : 2.35, 6.3, box, shot === 'lob');
      for (const power of [false, true]) {
        const v = serveVelocity(shot, p, { x: 0, y: SERVE_AIM_Y, z: 0 }, 0.55, power, box);
        expect(serveIsGood(p, v, 0.55, box), shot).toBe(true);
      }
    }
  });

  it('lifts low neutral swipes near the front while keeping length in all three lanes', () => {
    for (const lane of [-1, 0, 1] as const) {
      const heights = [0.65, 1.5, 3, 4.8, 6].map(z => {
        const p = { x: lane * 2.3, y: 0.12, z };
        const v = swipeShot('drive', lane, 0.5, p, 0.55, 30);
        const tr = trace({ p, v, heat: 0.55, resting: false }, newFlags(), 4, null, DT, 'bounce');
        expect(tr.firstBounce?.z).toBeGreaterThan(6.5);
        expect(tr.firstBounce?.z).toBeLessThan(8);
        return tr.frontPoint!.y;
      });
      expect(heights[0]).toBeGreaterThan(COURT.TIN + 0.25);
      expect(heights[1]).toBeGreaterThan(heights[2]);
      expect(heights[2]).toBeGreaterThan(heights[3]);
      expect(heights[3]).toBeGreaterThan(1);
      expect(heights[3]).toBeGreaterThan(heights[4]);
    }
  });

  it('lands clean shots in the selected lane at contact', () => {
    const errors = [];
    for (const shot of ['drive','drop','lob','smash'] as const) for (const lane of [-1,0,1] as const) {
      for (const heat of [0.3, 0.55, 1]) for (const z of [0.65, 1.2, 4.8, 8.8, 9.5]) for (const x of [-2.4, 0, 2.4]) for (const y of [0.08, 0.3, 1.1, 1.9, 2.3]) {
        if (shot === 'smash' && y <= 1.9) continue;
        const p = {x,y,z};
        const player = x - 0.5;
        const v = swipeShot(shot, lane, player, p, heat, 30);
        if (shot === 'smash') {
          expect(Math.hypot(v.x, v.y, v.z)).toBeCloseTo(39);
          expect(v.y).toBeLessThan(0);
        }
        const tr = trace({p,v,heat,resting:false}, newFlags(), 4, null, DT, 'bounce');
        const b = tr.firstBounce;
        if (!b || Math.abs(b.x - (lane ? 2.85 * lane : player)) > 0.65 || (shot === 'drop' && b.z > 3) || (shot === 'lob' && b.z < 6))
          errors.push([shot,heat,lane,x,y,z,tr.end,b?.x.toFixed(2),b?.z.toFixed(2)].join(' '));
      }
    }
    expect(errors).toEqual([]);
  });
});
