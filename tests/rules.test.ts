import { describe, expect, it } from 'vitest';
import { Contact, newBall, stepBall } from '../src/sim/ball';
import { BALL_R, COURT, sideOutHeight } from '../src/sim/constants';
import {
  decideBallHitsNonStriker, decideBallHitsOnReturn, decideInterference, footInBox, gameWon, gamesCall,
  inOppositeQuarter, InterferenceCtx, isOut, judgeContact, newFlags, scoreCall, trace, traceIsGood,
} from '../src/sim/rules';
import { aimFrontWall, makeServe, makeShot, serveContact, solveToLanding } from '../src/sim/shots';

const c = (surface: Contact['surface'], x: number, y: number, z: number, dead = false): Contact => ({ surface, p: { x, y, z }, speed: 5, dead });

describe('court dimensions (WSF court specification)', () => {
  it('matches the official numbers', () => {
    expect(COURT.L).toBe(9.75);
    expect(COURT.W).toBe(6.4);
    expect(COURT.FRONT_OUT).toBe(4.57);
    expect(COURT.BACK_OUT).toBe(2.13);
    expect(COURT.SERVICE_LINE).toBe(1.78);
    expect(COURT.TIN).toBe(0.48);
    expect(COURT.SHORT_Z).toBeCloseTo(5.49, 6);
    expect(COURT.BOX).toBe(1.6);
    expect(COURT.LINE).toBe(0.05);
  });
  it('side wall line runs diagonally from the front line to the back line', () => {
    expect(sideOutHeight(0)).toBeCloseTo(4.57);
    expect(sideOutHeight(9.75)).toBeCloseTo(2.13);
    expect(sideOutHeight(9.75 / 2)).toBeCloseTo(3.35);
  });
});

describe('ball physics', () => {
  it('never leaves the court, even at extreme speed', () => {
    const b = newBall();
    b.p = { x: 0, y: 1, z: 5 };
    b.v = { x: 83, y: 31, z: -97 };
    for (let i = 0; i < 2400; i++) {
      stepBall(b, 1 / 240, null);
      expect(Math.abs(b.p.x)).toBeLessThanOrEqual(COURT.HW - BALL_R + 1e-9);
      expect(b.p.z).toBeGreaterThanOrEqual(BALL_R - 1e-9);
      expect(b.p.z).toBeLessThanOrEqual(COURT.L - BALL_R + 1e-9);
      expect(b.p.y).toBeGreaterThanOrEqual(BALL_R - 1e-9);
    }
  });
  it('loses energy on each bounce and comes to rest', () => {
    const b = newBall();
    b.p = { x: 0, y: 2, z: 5 };
    b.v = { x: 0, y: 0, z: 0 };
    const contacts: Contact[] = [];
    for (let i = 0; i < 240 * 8; i++) stepBall(b, 1 / 240, contacts);
    expect(b.resting).toBe(true);
    const floor = contacts.filter((k) => k.surface === 'floor');
    expect(floor.length).toBeGreaterThan(1);
    for (let i = 1; i < floor.length; i++) expect(floor[i].speed).toBeLessThan(floor[i - 1].speed);
  });
  it('a hot ball bounces higher than a cold one', () => {
    const apex = (heat: number) => {
      const b = newBall(heat);
      b.p = { x: 0, y: 2.5, z: 5 };
      let hit = false, top = 0;
      for (let i = 0; i < 480; i++) {
        const k: Contact[] = [];
        stepBall(b, 1 / 240, k);
        if (k.length) hit = true;
        if (hit) top = Math.max(top, b.p.y);
      }
      return top;
    };
    expect(apex(1)).toBeGreaterThan(apex(0.3) * 1.15);
  });
  it('reports the contact point on the front wall', () => {
    const b = newBall();
    b.p = { x: 1, y: 1, z: 3 };
    b.v = { x: 0, y: 0, z: -30 };
    const contacts: Contact[] = [];
    for (let i = 0; i < 60 && !contacts.length; i++) stepBall(b, 1 / 240, contacts);
    expect(contacts[0].surface).toBe('front');
    expect(contacts[0].p.x).toBeCloseTo(1, 2);
    expect(b.v.z).toBeGreaterThan(0);
  });
});

describe('Rule 5.7: the serve', () => {
  it('5.7.3 good only between the service line and the out line', () => {
    expect(judgeContact(newFlags(true, 'R'), c('front', 0, 2.5, 0))).toBeNull();
    expect(judgeContact(newFlags(true, 'R'), c('front', 0, 1.7, 0))?.kind).toBe('fault');
    expect(judgeContact(newFlags(true, 'R'), c('front', 0, 4.6, 0))?.kind).toBe('fault');
  });
  it('5.8 note: touching the service line is a fault (line is 1.78 to 1.83 m)', () => {
    expect(judgeContact(newFlags(true, 'R'), c('front', 0, 1.8, 0))?.kind).toBe('fault');
    expect(judgeContact(newFlags(true, 'R'), c('front', 0, 1.83, 0))?.kind).toBe('fault');
    expect(judgeContact(newFlags(true, 'R'), c('front', 0, 1.84, 0))).toBeNull();
  });
  it('5.7.3 must be struck directly to the front wall', () => {
    expect(judgeContact(newFlags(true, 'R'), c('left', -3.18, 2.5, 3))?.kind).toBe('fault');
    expect(judgeContact(newFlags(true, 'R'), c('floor', 0, 0.02, 3))?.kind).toBe('fault');
  });
  it('5.7.3 front and side walls at the same time is a fault', () => {
    expect(judgeContact(newFlags(true, 'R'), c('front', COURT.HW - BALL_R, 2.5, 0))?.kind).toBe('fault');
  });
  it('5.7.4 first bounce must be in the opposite quarter, not touching a line', () => {
    const served = () => { const f = newFlags(true, 'R'); f.reachedFront = true; return f; };
    expect(judgeContact(served(), c('floor', -1.5, 0.02, 7))).toBeNull(); // opposite (left) quarter
    expect(judgeContact(served(), c('floor', 1.5, 0.02, 7))?.kind).toBe('fault'); // own side
    expect(judgeContact(served(), c('floor', -1.5, 0.02, 5.0))?.kind).toBe('fault'); // short
    expect(judgeContact(served(), c('floor', -1.5, 0.02, 5.47))?.kind).toBe('fault'); // on the short line
    expect(judgeContact(served(), c('floor', -0.02, 0.02, 7))?.kind).toBe('fault'); // on the half-court line
    expect(inOppositeQuarter({ x: 1.5, y: 0, z: 7 }, 'L')).toBe(true);
    expect(inOppositeQuarter({ x: -1.5, y: 0, z: 7 }, 'L')).toBe(false);
  });
  it('5.7.4 a serve may touch the side or back wall after the front wall', () => {
    const f = newFlags(true, 'R'); f.reachedFront = true;
    expect(judgeContact(f, c('left', -3.18, 1.5, 7))).toBeNull();
    expect(judgeContact(f, c('back', -1.5, 1.0, 9.73))).toBeNull();
    expect(judgeContact(f, c('floor', -1.5, 0.02, 8.5))).toBeNull();
  });
  it('5.7.5 a serve that goes out is a fault', () => {
    const f = newFlags(true, 'R'); f.reachedFront = true;
    expect(judgeContact(f, c('left', -3.18, 4.0, 7))?.kind).toBe('fault');
    expect(judgeContact(f, c('back', 0, 2.2, 9.73))?.kind).toBe('fault');
  });
  it('5.7.2 foot fault: a foot must be wholly inside the box', () => {
    expect(footInBox(2.4, 6.3, 'R')).toBe(true);
    expect(footInBox(-2.4, 6.3, 'L')).toBe(true);
    expect(footInBox(2.4, 6.3, 'L')).toBe(false);
    expect(footInBox(2.4, 5.3, 'R')).toBe(false); // in front of the short line
    expect(footInBox(2.4, 5.55, 'R')).toBe(false); // foot touching the short line
    expect(footInBox(2.4, 7.3, 'R')).toBe(false); // behind the box
  });
  it('5.7.2 one foot wholly inside is enough: the other may be outside or on a line', () => {
    // standing square, straddling the inner side line of the right box (x = 1.6): right foot in
    expect(footInBox(1.75, 6.3, 'R')).toBe(true);
    expect(footInBox(-1.75, 6.3, 'L')).toBe(true);
    // turned side-on across the short line: the back foot is inside, the front foot is over it
    const z = COURT.SHORT_Z + 0.05;
    expect(footInBox(2.4, z, 'R', Math.PI / 2)).toBe(true);
    expect(footInBox(2.4, z, 'R', -Math.PI / 2)).toBe(true);
    // the same place standing square has both feet on the line: fault
    expect(footInBox(2.4, z, 'R', 0)).toBe(false);
    // both feet outside
    expect(footInBox(1.2, 6.3, 'R')).toBe(false);
    expect(footInBox(1.72, 6.3, 'R')).toBe(true); // one foot in is enough
    expect(footInBox(1.4, 6.3, 'R')).toBe(false);
  });
});

describe('Rule 6.2: a good return', () => {
  it('6.2.2 must hit the front wall above the tin', () => {
    expect(judgeContact(newFlags(), c('front', 0, 0.49, 0))).toBeNull();
    expect(judgeContact(newFlags(), c('front', 0, 0.48, 0))?.kind).toBe('down');
    expect(judgeContact(newFlags(), c('front', 0, 0.2, 0))?.kind).toBe('down');
  });
  it('6.2.2 may reach the front wall via other walls (a boast)', () => {
    const f = newFlags();
    expect(judgeContact(f, c('left', -3.18, 1, 4))).toBeNull();
    expect(f.wallsBeforeFront).toBe(1);
    expect(judgeContact(f, c('front', -1, 1, 0))).toBeNull();
    expect(f.reachedFront).toBe(true);
  });
  it('6.2.2 must not bounce on the floor before the front wall', () => {
    expect(judgeContact(newFlags(), c('floor', 0, 0.02, 2))?.kind).toBe('down');
  });
  it('6.2.1 the ball may bounce once, not twice', () => {
    const f = newFlags(); f.reachedFront = true;
    expect(judgeContact(f, c('floor', 0, 0.02, 6))).toBeNull();
    expect(judgeContact(f, c('floor', 0, 0.02, 7))?.kind).toBe('twoBounces');
  });
  it('a ball that stops bouncing is dead', () => {
    const f = newFlags(); f.reachedFront = true;
    expect(judgeContact(f, c('floor', 0, 0.02, 6, true))?.kind).toBe('twoBounces');
  });
  it('6.2.4 OUT: on or above the out line on any wall, and the ceiling', () => {
    expect(isOut(c('front', 0, 4.57, 0))).toBe(true);
    expect(isOut(c('front', 0, 4.56, 0))).toBe(false);
    expect(isOut(c('back', 0, 2.13, 9.73))).toBe(true);
    expect(isOut(c('back', 0, 2.12, 9.73))).toBe(false);
    expect(isOut(c('left', -3.18, 3.36, 9.75 / 2))).toBe(true);
    expect(isOut(c('right', 3.18, 3.34, 9.75 / 2))).toBe(false);
    expect(isOut(c('ceiling', 0, 5.62, 5))).toBe(true);
    expect(judgeContact(newFlags(), c('front', 0, 4.8, 0))?.kind).toBe('out');
    const f = newFlags(); f.reachedFront = true;
    expect(judgeContact(f, c('right', 3.18, 4.2, 3))?.kind).toBe('out');
  });
});

describe('Rule 9: ball hitting a player', () => {
  const base = { wouldBeGood: true, direct: true, winning: false, turned: false, furtherAttempt: false };
  it('9.1.1 return would not have been good: non-striker wins', () => {
    expect(decideBallHitsNonStriker({ ...base, wouldBeGood: false }).award).toBe('nonStriker');
  });
  it('9.1.2 going directly to the front wall: stroke to the striker', () => {
    expect(decideBallHitsNonStriker(base)).toMatchObject({ award: 'striker', rule: '9.1.2' });
  });
  it('9.1.3 via another wall: let, unless it would have been a winner', () => {
    expect(decideBallHitsNonStriker({ ...base, direct: false })).toMatchObject({ award: 'let', rule: '9.1.3' });
    expect(decideBallHitsNonStriker({ ...base, direct: false, winning: true })).toMatchObject({ award: 'striker', rule: '9.1.3' });
  });
  it('9.1.4 further attempt: let', () => {
    expect(decideBallHitsNonStriker({ ...base, furtherAttempt: true })).toMatchObject({ award: 'let', rule: '9.1.4' });
  });
  it('9.1.5 striker had turned: stroke to the non-striker', () => {
    expect(decideBallHitsNonStriker({ ...base, turned: true })).toMatchObject({ award: 'nonStriker', rule: '9.1.5' });
  });
  const ret = { strikerAttempts: 0, strikerCausedIt: false, strikerCouldReturn: true, interference: null };
  it('9.2.1 hits the non-striker before any attempt: striker wins, or a let if the striker caused it', () => {
    expect(decideBallHitsOnReturn({ ...ret, hit: 'nonStriker' }).award).toBe('striker');
    expect(decideBallHitsOnReturn({ ...ret, hit: 'nonStriker', strikerCausedIt: true }).award).toBe('let');
  });
  it('9.2.2 hits the non-striker after an attempt: let if a good return was possible', () => {
    expect(decideBallHitsOnReturn({ ...ret, hit: 'nonStriker', strikerAttempts: 1 }).award).toBe('let');
    expect(decideBallHitsOnReturn({ ...ret, hit: 'nonStriker', strikerAttempts: 1, strikerCouldReturn: false }).award).toBe('nonStriker');
  });
  it('9.2.3 hits the striker: non-striker wins unless there was interference', () => {
    expect(decideBallHitsOnReturn({ ...ret, hit: 'striker' }).award).toBe('nonStriker');
    expect(decideBallHitsOnReturn({ ...ret, hit: 'striker', interference: { result: 'let', rule: '8.6.6', reason: '' } }).award).toBe('let');
    expect(decideBallHitsOnReturn({ ...ret, hit: 'striker', interference: { result: 'stroke', rule: '8.6.5', reason: '' } }).award).toBe('striker');
    expect(decideBallHitsOnReturn({ ...ret, hit: 'striker', interference: { result: 'nolet', rule: '8.6.1', reason: '' } }).award).toBe('nonStriker');
  });
});

describe('Rule 8: interference', () => {
  const base: InterferenceCtx = {
    couldReturn: true, strikerEffort: true, opponentEffort: true, opponentNoTime: false,
    access: 'blocked', swing: 'none', frontWall: 'none', turned: false, furtherAttempt: false, playedOn: false, winning: false,
  };
  const d = (o: Partial<InterferenceCtx>) => decideInterference({ ...base, ...o });
  it('8.6.1 no interference: no let', () => expect(d({ access: 'none' })).toMatchObject({ result: 'nolet', rule: '8.6.1' }));
  it('8.6.2 could not have made a good return: no let', () => expect(d({ couldReturn: false })).toMatchObject({ result: 'nolet', rule: '8.6.2' }));
  it('8.6.3 played on beyond the interference: no let', () => expect(d({ furtherAttempt: true, playedOn: true })).toMatchObject({ result: 'nolet', rule: '8.6.3' }));
  it('a further attempt alone does not cost a let: the general provisions still apply', () => {
    expect(d({ furtherAttempt: true })).toMatchObject({ result: 'let', rule: '8.6.6' });
    expect(d({ furtherAttempt: true, swing: 'prevented', access: 'none' })).toMatchObject({ result: 'stroke', rule: '8.9.2' });
  });
  it('8.6.4 minimal interference: no let', () => expect(d({ access: 'minimal' })).toMatchObject({ result: 'nolet', rule: '8.6.4' }));
  it('8.6.5 opponent not making every effort: stroke', () => expect(d({ opponentEffort: false })).toMatchObject({ result: 'stroke', rule: '8.6.5' }));
  it('8.6.6 opponent making every effort: let', () => expect(d({})).toMatchObject({ result: 'let', rule: '8.6.6' }));
  it('8.6.7 winning return prevented: stroke', () => expect(d({ winning: true })).toMatchObject({ result: 'stroke', rule: '8.6.7' }));
  it('8.8.1 striker did not make every effort: no let', () => expect(d({ strikerEffort: false })).toMatchObject({ result: 'nolet', rule: '8.8.1' }));
  it('8.9.1 swing affected: let, or stroke if it was a winner', () => {
    expect(d({ access: 'none', swing: 'affected' })).toMatchObject({ result: 'let', rule: '8.9.1' });
    expect(d({ access: 'none', swing: 'affected', winning: true })).toMatchObject({ result: 'stroke', rule: '8.9.1' });
  });
  it('8.9.2 swing prevented: stroke even if the opponent tried to clear', () => {
    expect(d({ access: 'none', swing: 'prevented', opponentEffort: true })).toMatchObject({ result: 'stroke', rule: '8.9.2' });
  });
  it('8.11.1 ball would have hit the opponent on a direct path: stroke', () => {
    expect(d({ access: 'none', frontWall: 'direct' })).toMatchObject({ result: 'stroke', rule: '8.11.1' });
  });
  it('8.11.1 ... unless the striker had turned or was making a further attempt: let', () => {
    expect(d({ access: 'none', frontWall: 'direct', turned: true }).result).toBe('let');
    expect(d({ access: 'none', frontWall: 'direct', furtherAttempt: true })).toMatchObject({ result: 'let', rule: '8.11.1' });
  });
  it('8.11.2/3 via a side wall: let, or stroke if a winner', () => {
    expect(d({ access: 'none', frontWall: 'viaSideWall' }).result).toBe('let');
    expect(d({ access: 'none', frontWall: 'viaSideWall', winning: true }).result).toBe('stroke');
  });
  it('8.12.1 further attempt with no time to clear: let', () => {
    expect(d({ furtherAttempt: true, opponentNoTime: true })).toMatchObject({ result: 'let', rule: '8.12.1' });
  });
  it('8.13 turning: stroke if the swing was prevented, otherwise a let', () => {
    expect(d({ turned: true, swing: 'prevented' })).toMatchObject({ result: 'stroke', rule: '8.13.1' });
    expect(d({ turned: true, opponentNoTime: true })).toMatchObject({ result: 'let', rule: '8.13.2' });
    expect(d({ turned: true }).result).toBe('let');
    // turning does not turn minimal interference into a let
    expect(d({ turned: true, access: 'minimal' })).toMatchObject({ result: 'nolet', rule: '8.6.4' });
  });
});

describe('Rule 2: scoring and the calls', () => {
  it('2.2 a game is to 11, win by 2 from 10-all', () => {
    expect(gameWon(11, 9)).toBe(true);
    expect(gameWon(11, 0)).toBe(true);
    expect(gameWon(10, 9)).toBe(false);
    expect(gameWon(11, 10)).toBe(false);
    expect(gameWon(12, 10)).toBe(true);
    expect(gameWon(15, 14)).toBe(false);
    expect(gameWon(16, 14)).toBe(true);
  });
  it('the server\'s score is called first', () => {
    expect(scoreCall(0, 0)).toBe('love-all');
    expect(scoreCall(4, 3)).toBe('4\u20133');
    expect(scoreCall(1, 0)).toBe('1\u2013love');
    expect(scoreCall(10, 10)).toBe('10-all');
  });
  it('games calls', () => {
    expect(gamesCall([1, 0], ['Smith', 'Jones'])).toBe('Smith leads 1 game to love');
    expect(gamesCall([1, 2], ['Smith', 'Jones'])).toBe('Jones leads 2 games to 1');
    expect(gamesCall([2, 2], ['Smith', 'Jones'])).toBe('2 games all');
  });
});

describe('shot solving', () => {
  const heat = 0.55;
  it('a drive meets the front wall where it was aimed', () => {
    const p = { x: 1.5, y: 0.5, z: 7 };
    const v = aimFrontWall(p, heat, -2, 1.2, 31)!;
    const tr = trace({ p, v, heat, resting: false }, newFlags(), 3);
    expect(tr.frontPoint!.x).toBeCloseTo(-2, 1);
    expect(tr.frontPoint!.y).toBeCloseTo(1.2, 1);
  });
  it('a boast goes via the side wall and still reaches the front wall above the tin', () => {
    for (const p of [{ x: 2.4, y: 0.4, z: 8.3 }, { x: -2.5, y: 0.5, z: 7.5 }, { x: 2.0, y: 0.6, z: 6 }]) {
      const plan = makeShot('boast', p, 0, 0.2, heat);
      const tr = trace({ p, v: plan.v, heat, resting: false }, newFlags(), 3);
      expect(tr.wallsBeforeFront).toBeGreaterThanOrEqual(1);
      expect(traceIsGood(tr)).toBe(true);
    }
  });
  it('every shot type from around the court is a good return when hit cleanly', () => {
    const spots = [{ x: 2.5, y: 0.4, z: 8.5 }, { x: -2.5, y: 0.4, z: 8.5 }, { x: 0, y: 0.6, z: 5.5 }, { x: 2, y: 0.3, z: 2 }, { x: -1.5, y: 1.2, z: 3.5 }];
    for (const p of spots) for (const type of ['drive', 'drop', 'lob', 'boast'] as const) for (const ax of [-0.9, 0, 0.9]) {
      const plan = makeShot(type, p, ax, 0.3, heat);
      const tr = trace({ p, v: plan.v, heat, resting: false }, newFlags(), 4);
      expect(traceIsGood(tr), `${type} from ${JSON.stringify(p)} aim ${ax} ended ${tr.end}`).toBe(true);
    }
  });
  it('a lob lands deep and a drop lands short', () => {
    const p = { x: 1, y: 0.5, z: 4 };
    const lob = trace({ p, v: makeShot('lob', p, -0.8, 0.5, heat).v, heat, resting: false }, newFlags(), 4);
    const drop = trace({ p, v: makeShot('drop', p, 0.8, 0.2, heat).v, heat, resting: false }, newFlags(), 4);
    expect(lob.firstBounce!.z).toBeGreaterThan(7);
    expect(drop.firstBounce!.z).toBeLessThan(3);
  });
  it('all three serves from both boxes are good serves', () => {
    for (const box of ['L', 'R'] as const) for (const type of ['lob', 'standard', 'power'] as const) for (const ax of [-0.5, 0, 0.5]) {
      const side = box === 'R' ? 1 : -1;
      const p = serveContact(side * 2.1, 5.94, box, type === 'lob');
      const v = makeServe(type, p, box, ax, heat);
      const tr = trace({ p, v, heat, resting: false }, newFlags(true, box), 4);
      expect(tr.end, `${type} serve from ${box} aim ${ax}`).toBe('twoBounces');
    }
  });
  it('solveToLanding puts the first bounce near the requested spot', () => {
    const p = { x: 1, y: 0.5, z: 6 };
    const v = solveToLanding(p, heat, 1.2, 2.7, 8.2, 30)!;
    const tr = trace({ p, v, heat, resting: false }, newFlags(), 4);
    expect(tr.firstBounce!.x).toBeCloseTo(2.7, 0);
    expect(Math.abs(tr.firstBounce!.z - 8.2)).toBeLessThan(0.6);
  });
});
