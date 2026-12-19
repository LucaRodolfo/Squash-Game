import { describe, expect, it } from 'vitest';
import { Contact, stepBall } from '../src/sim/ball';
import { COURT, DT, LUNGE_DIST, LUNGE_COST, PERFECT_RECOVERY, REACH } from '../src/sim/constants';
import { judgeContact, newFlags, trace } from '../src/sim/rules';
import { DRIVE_DEPTH, POWER_SERVE, SERVE_AIM_Y, SERVE_MAX_SPEED, aimAtPoint, makeServe, serveContact, aimPointFrom, serveIsGood, serveVelocity, shotToTarget, serveToTarget, yawTo } from '../src/sim/shots';
import { ENDURANCE_T_REGEN, Idx, Input, Sim, T_SPOT, emptyInput } from '../src/sim/sim';

const heat = 0.55;
const firstContact = (p: { x: number; y: number; z: number }, v: { x: number; y: number; z: number }): Contact => {
  const b = { p: { ...p }, v: { ...v }, heat, resting: false };
  const c: Contact[] = [];
  for (let i = 0; i < 960 && !c.length; i++) stepBall(b, 1 / 240, c);
  return c[0];
};
const idle = (): [Input, Input] => [emptyInput(), emptyInput()];

describe('aiming', () => {
  it('the aimpoint is where the facing direction meets a wall', () => {
    expect(aimPointFrom(1, 6, 0, 1.2)).toMatchObject({ surface: 'front', p: { x: 1, y: 1.2, z: 0 } });
    expect(aimPointFrom(1, 6, Math.PI / 2, 1.2).surface).toBe('right');
    expect(aimPointFrom(1, 6, -Math.PI / 2, 1.2).surface).toBe('left');
    const back = aimPointFrom(1, 6, Math.PI, 1.0);
    expect(back.surface).toBe('back');
    expect(back.p.z).toBeCloseTo(COURT.L);
  });
  it('turning the aim slides the point across the front wall and round onto the side wall', () => {
    const a = aimPointFrom(0, 6, 0.2, 1.2);
    expect(a.surface).toBe('front');
    expect(a.p.x).toBeGreaterThan(0.5);
    const b = aimPointFrom(0, 6, 0.9, 1.2);
    expect(b.surface).toBe('right');
    expect(b.p.x).toBeCloseTo(COURT.HW);
  });
  it('any height can be aimed at: the tin, and above the out-line', () => {
    expect(aimPointFrom(0, 6, 0, 0.2).p.y).toBeCloseTo(0.2);
    expect(aimPointFrom(0, 6, 0, 5.2).p.y).toBeCloseTo(5.2);
  });
  it('yawTo is the inverse of aimPointFrom', () => {
    const p = aimPointFrom(-1, 7, yawTo(-1, 7, 2, 0), 1.5).p;
    expect(p.x).toBeCloseTo(2, 5);
    expect(p.z).toBeCloseTo(0, 5);
  });
  it('with perfect accuracy the ball hits the aimpoint, on any wall', () => {
    const from = { x: 0.8, y: 0.5, z: 6.5 };
    const targets = [
      { x: -2, y: 1.2, z: 0, s: 'front' }, { x: 2.5, y: 3.0, z: 0, s: 'front' }, { x: COURT.HW, y: 1.0, z: 3.5, s: 'right' },
      { x: -COURT.HW, y: 1.4, z: 5, s: 'left' }, { x: 1, y: 1.0, z: COURT.L, s: 'back' },
    ];
    for (const t of targets) for (const speed of [24, 30, 38]) {
      const c = firstContact(from, aimAtPoint(from, heat, t, speed));
      expect(c.surface, JSON.stringify(t)).toBe(t.s);
      expect(Math.hypot(c.p.x - t.x, c.p.y - t.y, c.p.z - t.z)).toBeLessThan(0.06);
    }
  });
  it('aim at the tin and the ball is down; aim above the line and it is out', () => {
    const from = { x: 0, y: 0.5, z: 6 };
    const tin = firstContact(from, aimAtPoint(from, heat, { x: 0, y: 0.25, z: 0 }, 30));
    expect(judgeContact(newFlags(), tin)?.kind).toBe('down');
    const high = firstContact(from, aimAtPoint(from, heat, { x: 0, y: 5.0, z: 0 }, 30));
    expect(judgeContact(newFlags(), high)?.kind).toBe('out');
  });
  it('aiming at a side wall plays a boast', () => {
    const from = { x: 2, y: 0.5, z: 8 };
    const v = shotToTarget('drive', from, { x: COURT.HW, y: 1.3, z: 5 }, heat, 30);
    const tr = trace({ p: from, v, heat, resting: false }, newFlags(), 3);
    expect(tr.wallsBeforeFront).toBe(1);
    expect(tr.reachedFront).toBe(true);
  });
  it('drop and lob modifiers change the pace to the same target', () => {
    const from = { x: 1, y: 0.5, z: 5 };
    const speed = (v: { x: number; y: number; z: number }) => Math.hypot(v.x, v.y, v.z);
    const lowT = { x: 2, y: 0.7, z: 0 };
    const drive = shotToTarget('drive', from, lowT, heat, 30);
    const drop = shotToTarget('drop', from, lowT, heat, 30);
    expect(speed(drop)).toBeLessThan(speed(drive) * 0.6);
    expect(firstContact(from, drop).p.y).toBeCloseTo(0.7, 1);
    const dropLand = trace({ p: from, v: drop, heat, resting: false }, newFlags(), 4).firstBounce!;
    expect(dropLand.z).toBeLessThan(3);
    const highT = { x: 0.6, y: 3.4, z: 0 };
    const lob = shotToTarget('lob', from, highT, heat, 30);
    expect(firstContact(from, lob).p.y).toBeCloseTo(3.4, 1);
    const lobTr = trace({ p: from, v: lob, heat, resting: false }, newFlags(), 4);
    expect(lobTr.end).toBe('twoBounces'); // stays in court
    expect(lobTr.firstBounce!.z).toBeGreaterThan(6.5);
    // a cross-court lob to a high target lands as deep as it can without going out
    const cross = trace({ p: from, v: shotToTarget('lob', from, { x: -1.5, y: 3.6, z: 0 }, heat, 30), heat, resting: false }, newFlags(), 4);
    expect(cross.end).toBe('twoBounces');
    expect(cross.firstBounce!.z).toBeGreaterThan(dropLand.z + 2);
  });
  it('a serve aimed at a sensible spot on the front wall is a good serve', () => {
    for (const box of ['R', 'L'] as const) {
      const side = box === 'R' ? 1 : -1;
      const p = { x: side * 2.1, y: 1.2, z: 5.94 };
      for (const [type, y] of [['drive', 2.6], ['lob', 3.8], ['drop', 2.2]] as const) {
        const v = serveToTarget(type, p, { x: -side * 0.3, y, z: 0 }, heat);
        const tr = trace({ p, v, heat, resting: false }, newFlags(true, box), 4);
        expect(tr.end, `${type} serve from ${box}`).toBe('twoBounces');
      }
    }
  });
  it('a drive is eased off by court position so it lands about three quarters back, never out', () => {
    const speed = (v: { x: number; y: number; z: number }) => Math.hypot(v.x, v.y, v.z);
    const report: string[] = [];
    for (const driveSpeed of [23, 30.5, 38]) {
      for (const z of [1.5, 2.5, 3.5, 4.5, 6, 7.5, 9]) {
        for (const x of [-2.4, 0, 2.4]) {
          for (const ty of [0.8, 1.4, 2.0, 2.8, 3.6]) {
            for (const tx of [x, -x * 0.5]) {
              const from = { x, y: 0.6, z };
              const target = { x: tx, y: ty, z: 0 };
              const v = shotToTarget('drive', from, target, heat, driveSpeed);
              const label = `pace ${driveSpeed} from (${x}, ${z}) to (${tx}, ${ty})`;
              expect(speed(v), label).toBeLessThanOrEqual(driveSpeed * 1.001 + 1e-6);
              const fc = firstContact(from, v);
              expect(fc.surface, label).toBe('front');
              expect(fc.p.y, label).toBeCloseTo(ty, 1);
              const tr = trace({ p: from, v, heat, resting: false }, newFlags(), 4, null, DT);
              expect(tr.end, label).toBe('twoBounces'); // in court
              expect(tr.backBeforeBounce, label).toBeFalsy();
              expect(tr.firstBounce!.z, label).toBeLessThan(DRIVE_DEPTH + 0.6);
              // eased-off drives land on the mark; full-pace ones may fall short of it
              const eased = speed(v) < driveSpeed * 0.98;
              // -- unless a steep or cross-court one cannot get there: then a little more pace is out
              if (eased && tr.firstBounce!.z < DRIVE_DEPTH - 0.6) {
                const harder = aimAtPoint(from, heat, target, speed(v) * 1.15);
                const hTr = trace({ p: from, v: harder, heat, resting: false }, newFlags(), 4, null, DT);
                expect(hTr.end, `${label}: short of the mark with room for more pace`).toBe('out');
              }
              if (driveSpeed === 30.5 && x === 0 && ty === 2.0 && tx === x) report.push(`z=${z}: ${speed(v).toFixed(1)} m/s lands ${tr.firstBounce!.z.toFixed(2)}`);
            }
          }
        }
      }
    }
    expect(report.length).toBeGreaterThan(0);
  });
  it('a normal serve is struck overhead and travels downwards; only a lob serve goes up', () => {
    for (const box of ['R', 'L'] as const) {
      const side = box === 'R' ? 1 : -1;
      for (const tx of [-side * 0.3, 0, side * 0.8]) {
        for (const power of [false, true]) {
          for (const type of ['drive', 'drop'] as const) {
            const p = serveContact(side * 2.1, 5.94, box, false);
            const v = serveVelocity(type, p, { x: tx, y: SERVE_AIM_Y, z: 0 }, heat, power, box);
            const label = `${type} serve from ${box} to x ${tx}${power ? ', power' : ''}`;
            expect(v.y, label).toBeLessThan(0); // leaves the racket going down
            const tr = trace({ p, v, heat, resting: false }, newFlags(true, box), 4, null, DT);
            expect(tr.end, label).toBe('twoBounces'); // and is a good serve
            // it never climbs: the highest point of the whole flight is the racket
            expect(Math.max(...tr.samples.map((s) => s.p.y)), label).toBeLessThanOrEqual(p.y + 0.01);
            if (!power) expect(Math.hypot(v.x, v.y, v.z), label).toBeLessThanOrEqual(SERVE_MAX_SPEED + 0.01);
          }
        }
        const p = serveContact(side * 2.1, 5.94, box, true);
        const lob = serveVelocity('lob', p, { x: tx, y: 3.0, z: 0 }, heat, false, box);
        expect(lob.y).toBeGreaterThan(0);
      }
      // the computer's serves come down too
      for (const t of ['standard', 'power'] as const) {
        const p = serveContact(side * 2.1, 5.94, box, false);
        const v = makeServe(t, p, box, 0, heat);
        expect(v.y, `computer ${t} serve`).toBeLessThan(0);
        expect(trace({ p, v, heat, resting: false }, newFlags(true, box), 4, null, DT).end).toBe('twoBounces');
      }
    }
  });
  it('even the weakest player reaches the front wall from the back corners', () => {
    for (const x of [-2.8, 2.8]) {
      const from = { x, y: 0.3, z: 9.2 };
      const v = shotToTarget('drive', from, { x, y: 1.0, z: 0 }, heat, 23);
      expect(firstContact(from, v).surface).toBe('front');
    }
  });
});

function liveSim(opts = {}): Sim {
  const s = new Sim({ seed: 5, sigmas: [0, 0], ...opts });
  s.startMatch(1);
  s.phase = 'live';
  s.ballVisible = true;
  s.lastHitter = 1;
  s.flags = { ...newFlags(false, 'R'), reachedFront: true };
  (s as any).rallyStart = s.time;
  s.ball.p = { x: 2.9, y: 3, z: 1 };
  s.ball.v = { x: 0, y: 0, z: 0 };
  s.players[0].x = -2; s.players[0].z = 8; s.players[1].x = 2.5; s.players[1].z = 3;
  return s;
}
const move = (s: Sim, seconds: number, set: (i: Input) => void) => {
  for (let k = 0; k < seconds * 240 && s.phase === 'live'; k++) { const a = idle(); set(a[0]); s.step(a); }
};

describe('movement, endurance, shuffle and lunge', () => {
  it.each([-0.12, -0.05, 0, 0.075, 0.16, 0.2])('pairs a reversal with shuffle release at offset %s', offset => {
    const s = liveSim();
    move(s, 0.3, i => { i.mx = -1; i.shuffle = true; });
    move(s, Math.abs(offset), i => { i.mx = offset < 0 ? 1 : -1; i.shuffle = offset < 0; });
    expect(s.players[0].cut).toBe(0);
    move(s, DT, i => { i.mx = 1; });
    expect(s.players[0].cut > 0).toBe(offset > -0.09 && offset < 0.18);
  });

  it('keeps the shuffle heading across a gap between movement keys', () => {
    const s = liveSim();
    move(s, 0.3, i => { i.mx = 1; i.shuffle = true; });
    move(s, 0.14, () => {});
    move(s, 0.08, i => { i.mx = -1; });
    expect(s.players[0].cut).toBeGreaterThan(0);
    expect(-s.players[0].vx).toBeGreaterThan(s.players[0].speed);
  });

  it('boosts a perpendicular push-off once, then expires and respects cooldown', () => {
    const s = liveSim();
    move(s, 0.3, i => { i.mx = 1; i.shuffle = true; });
    move(s, 0.08, i => { i.mz = -1; });
    expect(-s.players[0].vz).toBeGreaterThan(s.players[0].speed);
    move(s, 0.17, i => { i.mz = -1; i.shuffle = true; });
    expect(s.players[0].cut).toBe(0);
    move(s, 0.04, i => { i.mx = 1; });
    expect(s.players[0].cut).toBe(0);
  });

  it('does not boost a straight run or a turn from rest', () => {
    const s = liveSim();
    move(s, DT, i => { i.mx = 1; i.shuffle = true; });
    move(s, DT, i => { i.mx = -1; });
    expect(s.players[0].cut).toBe(0);
    move(s, 0.15, i => { i.mx = -1; i.shuffle = true; });
    move(s, 0.25, i => { i.mx = -1; });
    move(s, DT, i => { i.mx = 1; });
    expect(s.players[0].cut).toBe(0);
  });

  it('recognises a quick stick sweep through a diagonal without rewarding a gradual turn', () => {
    for (const duration of [0.05, 0.2]) {
      const s = liveSim();
      move(s, 0.3, i => { i.mx = 1; i.shuffle = true; });
      move(s, duration, i => { i.mx = 0.7; i.mz = -0.7; i.shuffle = true; });
      move(s, DT, i => { i.mz = -1; });
      expect(s.players[0].cut > 0).toBe(duration < 0.09);
    }
  });
  it('sprinting is the default and drains endurance; shuffling is slower and free', () => {
    const a = liveSim();
    move(a, 1.2, (i) => { i.mx = 1; });
    const sprint = a.players[0].x + 2;
    expect(a.players[0].endurance).toBeLessThan(0.995);
    const b = liveSim();
    move(b, 1.2, (i) => { i.mx = 1; i.shuffle = true; });
    const shuffle = b.players[0].x + 2;
    expect(shuffle).toBeLessThan(sprint * 0.65);
    expect(shuffle).toBeGreaterThan(1);
    expect(b.players[0].endurance).toBe(1);
  });
  it('standing on the T restores endurance faster than standing elsewhere', () => {
    const onT = liveSim(); onT.players[0].x = T_SPOT.x; onT.players[0].z = T_SPOT.z; onT.players[0].endurance = 0.3;
    const off = liveSim(); off.players[0].endurance = 0.3;
    move(onT, 2, () => {}); move(off, 2, () => {});
    expect(onT.players[0].endurance - 0.3).toBeGreaterThan((off.players[0].endurance - 0.3) * 3);
  });
  it('an exhausted player runs slower', () => {
    const s = liveSim();
    s.players[0].endurance = 0;
    expect(s.topSpeed(0)).toBeLessThan(s.players[0].speed * 0.7);
    s.players[0].endurance = 1;
    expect(s.topSpeed(0)).toBe(s.players[0].speed);
  });
  it('the speed stat sets how fast the player runs', () => {
    const slow = liveSim({ speeds: [4.0, 4.4] });
    const fast = liveSim({ speeds: [6.2, 4.4] });
    move(slow, 1, (i) => { i.mx = 1; }); move(fast, 1, (i) => { i.mx = 1; });
    expect(fast.players[0].x).toBeGreaterThan(slow.players[0].x + 1.2);
  });
  it('the player turns to face the way they sprint, and squares up when they stop', () => {
    const s = liveSim();
    move(s, 0.6, (i) => { i.mx = 1; });
    expect(s.players[0].face).toBeGreaterThan(1.2); // facing right
    move(s, 1.5, () => {});
    expect(Math.abs(s.players[0].face)).toBeLessThan(0.2); // facing the front wall again
  });
  it('needs a full segment and charges exactly one on a successful dash', () => {
    const s = liveSim();
    s.ball.p = { x: 0, y: 0.8, z: 6 };
    const p = s.players[0];
    p.x = -1.5; p.z = 6.3;
    p.endurance = LUNGE_COST - 0.001;
    const a = idle(); a[0].lunge = true;
    s.step(a);
    expect(p.lunge).toBeNull();
    p.endurance = 0.6 - 2 * LUNGE_COST;
    s.step(a);
    expect(p.lunge).not.toBeNull();
    expect(p.endurance).toBeCloseTo(0);
  });

  it.each([
    [0.75, 0, 0.4, 0.4 + PERFECT_RECOVERY],
    [0.75, 0, 0.99, 1],
    [0.75, 0.5, 0.4, 0.4],
    [0.15, 0, 0.4, 0.4],
  ])('rewards clean unassisted contact at distance %s with lunge bonus %s and stamina %s', (d, bonus, start, expected) => {
    const s = liveSim(), p = s.players[0];
    s.ball.p = { x: p.x + d, y: 1, z: p.z };
    p.endurance = start;
    p.lungeBonus = bonus;
    p.swingT = 0.07;
    s.step(idle());
    expect(p.swingHit).toBe(true);
    expect(p.endurance).toBeCloseTo(expected);
  });

  it('a lunge dashes to the perfect position when the ball is within lunging distance', () => {
    const s = liveSim();
    s.ball.p = { x: 0, y: 0.8, z: 6 }; s.ball.v = { x: 0, y: 1.5, z: 0.3 };
    s.players[0].x = -1.5; s.players[0].z = 6.3;
    const e0 = s.players[0].endurance;
    const a = idle(); a[0].lunge = true; s.step(a);
    expect(s.players[0].lunge).not.toBeNull();
    expect(s.players[0].endurance).toBeCloseTo(e0 - LUNGE_COST);
    move(s, 0.25, () => {});
    const d = Math.hypot(s.players[0].x - s.ball.p.x, s.players[0].z - s.ball.p.z);
    expect(d).toBeGreaterThan(0.5);
    expect(d).toBeLessThan(1.0);
    expect(s.players[0].lungeBonus).toBeGreaterThan(0);
    expect(s.inReach(0)).toBe(true);
  });
  it('only converts a down swipe to a smash when contact is overhead', () => {
    for (const [y, vy, swipe, expected] of [
      [2.2, 0, 0, 'smash'], [2.2, 0, -1, 'smash'], [2.2, 0, 1, 'smash'],
      [2.2, 0, undefined, 'drop'], [2, -6, 0, 'drop'], [1.8, 6, 0, 'smash'],
    ] as const) {
      const s = liveSim();
      s.ball.p = { x: 0.75, y, z: 6 };
      s.ball.v = { x: 0, y: vy, z: 0 };
      s.players[0].x = 0; s.players[0].z = 6.1;
      const a = idle();
      a[0].swing = 'drop';
      a[0].swipe = swipe;
      s.step(a);
      for (let k = 0; k < 60 && !s.players[0].swingHit; k++) s.step(idle());
      expect(s.drainEvents().find(e => e.type === 'hit')?.shot).toBe(expected);
    }
  });
  it('a lunge does nothing when the ball is too far away', () => {
    const s = liveSim();
    s.ball.p = { x: 2.8, y: 0.8, z: 1 }; s.ball.v = { x: 0, y: 1, z: 0 };
    s.players[0].x = -2.5; s.players[0].z = 9;
    expect(Math.hypot(5.3, 8)).toBeGreaterThan(LUNGE_DIST);
    const a = idle(); a[0].lunge = true; s.step(a);
    expect(s.players[0].lunge).toBeNull();
    expect(s.players[0].endurance).toBe(1);
  });
  it.each(['precision', 'swipe'])('uses shuffle at contact and keeps lunge accuracy for %s shots', mode => {
    const yaw = (shuffle: boolean, lunge: 'none' | 'active' | 'bonus', sigma: number) => {
      const s = liveSim({ sigmas: [sigma, 0] });
      const p = s.players[0];
      p.x = 0; p.z = 6.1;
      s.ball.p = { x: 0.75, y: 0.8, z: 6 };
      if (lunge === 'active') p.lunge = { x: 0, z: 5 };
      if (lunge === 'bonus') p.lungeBonus = 1;
      for (let k = 0; k < 80; k++) {
        const a = idle();
        // Switch stance during the wind-up to distinguish release from contact.
        a[0].shuffle = k === 0 ? !shuffle : shuffle;
        if (k === 0) {
          a[0].swing = 'drive';
          if (mode === 'swipe') a[0].swipe = 0;
          else a[0].target = { x: 0, y: 1.3, z: 0 };
        }
        s.step(a);
        const hit = s.drainEvents().find(e => e.type === 'hit');
        if (hit) {
          expect(!!p.lunge).toBe(lunge === 'active');
          return Math.atan2(hit.v.x, -hit.v.z);
        }
      }
      throw new Error('Expected a return');
    };
    // Identical seeds isolate the stat-based spread from timing and contact geometry.
    const error = (shuffle: boolean, lunge: 'none' | 'active' | 'bonus') =>
      Math.abs(yaw(shuffle, lunge, 0.03) - yaw(shuffle, lunge, 0));
    const normal = error(true, 'none');
    expect(normal).toBeGreaterThan(0);
    expect(error(false, 'none')).toBeCloseTo(normal * 1.5, 8);
    for (const lunge of ['active', 'bonus'] as const) {
      expect(error(false, lunge)).toBeGreaterThan(0);
      expect(error(false, lunge)).toBeCloseTo(error(true, lunge), 8);
    }
  });
  it('accuracy: a perfect-accuracy player hits the aimpoint; an inaccurate one scatters; a lunge tightens it', () => {
    const spread = (sigma: number, lunge: boolean): number => {
      let sum = 0;
      const target = { x: -1.5, y: 1.4, z: 0 };
      for (let seed = 1; seed <= 12; seed++) {
        const s = liveSim({ seed, sigmas: [sigma, 0] });
        s.ball.p = { x: 0.75, y: 0.6, z: 6 }; s.ball.v = { x: 0, y: 1, z: 0.2 };
        s.players[0].x = 0; s.players[0].z = 6.1;
        if (lunge) s.players[0].lungeBonus = 1;
        let hit: Contact | null = null;
        for (let k = 0; k < 480 && !hit && s.phase === 'live'; k++) {
          const a = idle();
          if (k === 0) { a[0].swing = 'drive'; a[0].target = target; }
          a[0].shuffle = true; a[0].mx = 0.2; // moving, so the contact is not perfect
          s.step(a);
          for (const e of s.drainEvents()) if (e.type === 'bounce' && e.surface === 'front') hit = { surface: 'front', p: e.p, speed: e.speed };
        }
        sum += hit ? Math.hypot(hit.p.x - target.x, hit.p.y - target.y) : 3;
      }
      return sum / 12;
    };
    expect(spread(0, false)).toBeLessThan(0.08);
    const wild = spread(0.03, false);
    expect(wild).toBeGreaterThan(0.12);
    expect(spread(0.03, true)).toBeLessThan(wild * 0.75);
  });
  it('strength: a stronger player hits a faster ball and warms it more', () => {
    const play = (driveSpeed: number, hitHeat: number) => {
      const s = liveSim({ driveSpeeds: [driveSpeed, 29], hitHeats: [hitHeat, 0.008] });
      s.ball.p = { x: 0.75, y: 0.6, z: 6 }; s.ball.v = { x: 0, y: 1, z: 0.2 };
      s.players[0].x = 0; s.players[0].z = 6.1;
      const h0 = s.ball.heat;
      let speed = 0;
      for (let k = 0; k < 120 && !speed; k++) {
        const a = idle();
        // a low drive: only those are hit flat out now that higher ones are eased off for length
        if (k === 0) { a[0].swing = 'drive'; a[0].target = { x: 0, y: 0.7, z: 0 }; }
        s.step(a);
        for (const e of s.drainEvents()) if (e.type === 'hit') speed = e.speed;
      }
      return { speed, warmed: s.ball.heat - h0 };
    };
    const weak = play(23, 0.003), strong = play(38, 0.023);
    expect(strong.speed).toBeGreaterThan(weak.speed + 10);
    expect(strong.warmed).toBeGreaterThan(weak.warmed * 3);
  });
  it('drives from the front half stay in court through the real hit, aiming error included', () => {
    let hits = 0, outs = 0;
    for (const [driveSpeed, sigma] of [[38, 0.036], [30.5, 0.02]] as const) {
      for (let seed = 1; seed <= 6; seed++) {
        for (const z of [2, 3, 4]) {
          for (const ty of [1.0, 1.5, 2.0]) {
            const s = liveSim({ seed, sigmas: [sigma, 0], driveSpeeds: [driveSpeed, 29] });
            s.ball.p = { x: 0.75, y: 0.6, z }; s.ball.v = { x: 0, y: 1, z: 0.2 };
            s.players[0].x = 0; s.players[0].z = z + 0.1;
            for (let k = 0; k < 120; k++) {
              const a = idle();
              if (k === 0) { a[0].swing = 'drive'; a[0].target = { x: 0.75, y: ty, z: 0 }; }
              s.step(a);
              if (s.drainEvents().some((e) => e.type === 'hit')) {
                hits++;
                const tr = trace({ p: { ...s.ball.p }, v: { ...s.ball.v }, heat: s.ball.heat, resting: false }, newFlags(), 4, null, DT);
                if (tr.end === 'out' || tr.backBeforeBounce) outs++;
                break;
              }
            }
          }
        }
      }
    }
    expect(hits).toBe(108);
    expect(outs).toBe(0);
  });
  it('a lunge in the front half sets up a rail that lands at length, wherever the ball was when Space went down', () => {
    let hits = 0;
    for (const [driveSpeed, sigma] of [[23, 0], [30.5, 0.0146], [38, 0.036]] as const) {
      // the ball just off the front wall: high, at the ceiling, or skimming the floor after its bounce
      for (const [bz, by, vy, vz] of [[1.2, 2.6, 0, 3], [1.5, 1.8, 1, 2.5], [2.5, 1.2, 2, 2], [3, 0.05, 3.5, 1.5], [1.5, 4.4, -2, 2], [3.5, 2.2, 0, 4], [1, 0.9, 1, 1.5], [2.2, 0.03, 3, 1]]) {
        for (const clickDelay of [0, 0.3]) {
          for (let seed = 1; seed <= 8; seed++) {
            const s = liveSim({ seed, sigmas: [sigma, 0], driveSpeeds: [driveSpeed, 29] });
            s.ball.p = { x: 1.2, y: by, z: bz }; s.ball.v = { x: 0.3, y: vy, z: vz };
            s.players[0].x = 0.2; s.players[0].z = bz + 1.0;
            s.players[1].x = -2; s.players[1].z = 7.5;
            let swung = false;
            for (let k = 0; k < 480 && s.phase === 'live'; k++) {
              const a = idle();
              if (k === 0) a[0].lunge = true;
              if (!swung && k >= Math.round(clickDelay / DT) && (s as any).inReach(0)) {
                // the aim height sent with the swing is stale on purpose: the rail settles it at contact
                a[0].swing = 'drive'; a[0].target = { x: s.players[0].x, y: Math.min(5.5, Math.max(0.63, s.ball.p.y)), z: 0 }; a[0].rail = true; swung = true;
              }
              s.step(a);
              if (s.drainEvents().some((e) => e.type === 'hit' && e.player === 0)) {
                hits++;
                const label = `pace ${driveSpeed}, ball at z ${bz} y ${by}, click +${clickDelay}, seed ${seed}`;
                const tr = trace({ p: { ...s.ball.p }, v: { ...s.ball.v }, heat: s.ball.heat, resting: false }, newFlags(), 4, null, DT);
                expect(tr.end, label).toBe('twoBounces');
                expect(tr.backBeforeBounce, label).toBeFalsy();
                // perfect accuracy lands on the mark; aiming error spreads it but keeps it a length shot
                expect(tr.firstBounce!.z, label).toBeGreaterThan(sigma === 0 ? DRIVE_DEPTH - 0.7 : 5.2);
                break;
              }
            }
          }
        }
      }
    }
    expect(hits).toBe(3 * 8 * 2 * 8);
  });
  it('holding the racket ready is not a swing: no attempt, no hit', () => {
    const s = liveSim();
    s.ball.p = { x: 0.75, y: 0.6, z: 6 }; s.ball.v = { x: 0, y: 1, z: 0.2 };
    s.players[0].x = 0; s.players[0].z = 6.1;
    for (let k = 0; k < 40; k++) { const a = idle(); a[0].ready = true; a[0].target = { x: 0, y: 1, z: 0 }; s.step(a); }
    expect(s.players[0].ready).toBe(true);
    expect(s.attempts[0]).toBe(0);
    expect(s.lastHitter).toBe(1 as Idx);
  });
});

describe('endurance lasts a game; shuffle and lunge square the player up', () => {
  it('nothing is recovered away from the T or between rallies, and a new game refills the bar', () => {
    const s = liveSim();
    s.players[0].endurance = 0.4;
    move(s, 2, () => {}); // standing still, off the T
    expect(s.players[0].endurance).toBe(0.4);
    s.phase = 'dead';
    for (let k = 0; k < 240; k++) s.step(idle());
    expect(s.players[0].endurance).toBeLessThanOrEqual(0.4);
    (s as any).startNextGame();
    expect(s.players[0].endurance).toBe(1);
  });
  it('sprinting drains the bar slowly over a game, and time on the T wins it back', () => {
    const s = liveSim();
    move(s, 1, (i) => { i.mz = -1; });
    const perSecond = 1 - s.players[0].endurance;
    // a game holds a minute or two of hard running: that must use most of a bar, not all of it at once
    expect(perSecond * 60).toBeGreaterThan(0.5);
    expect(perSecond * 60).toBeLessThan(1.0);
    // and the T gives it back faster than running takes it, so good T play holds the bar level
    expect(ENDURANCE_T_REGEN).toBeGreaterThan(perSecond * 1.5);
  });
  it('the endurance stat changes the size of the bar', () => {
    const s = liveSim({ endurances: [1.4, 0.6] });
    expect(s.players[0].endurance).toBe(1.4);
    expect(s.players[1].enduranceMax).toBe(0.6);
  });
  it('shuffling turns the player square to the front wall almost at once', () => {
    const s = liveSim();
    move(s, 0.6, (i) => { i.mz = 1; }); // sprint towards the back wall: facing away
    expect(Math.abs(s.players[0].face)).toBeGreaterThan(2.5);
    move(s, 0.1, (i) => { i.shuffle = true; });
    expect(Math.abs(s.players[0].face)).toBeLessThan(0.05);
  });
  it('a lunge leaves the player facing the front wall', () => {
    const s = liveSim();
    s.ball.p = { x: 0, y: 0.8, z: 6 }; s.ball.v = { x: 0, y: 1.5, z: 0.3 };
    s.players[0].x = -1.5; s.players[0].z = 6.3; s.players[0].face = 2;
    const a = idle(); a[0].lunge = true; s.step(a);
    move(s, 0.25, () => {});
    const p = s.players[0];
    expect(p.lungeBonus).toBeGreaterThan(0);
    expect(Math.abs(p.face)).toBeLessThan(0.05);
  });
  it('lunge range is 50% beyond normal reach', () => {
    expect(LUNGE_DIST).toBeCloseTo(REACH * 1.5, 6);
    const near = liveSim();
    near.ball.p = { x: 0, y: 0.8, z: 6 }; near.ball.v = { x: 0, y: 1.5, z: 0 };
    near.players[0].x = -(LUNGE_DIST - 0.1); near.players[0].z = 6;
    const a = idle(); a[0].lunge = true; near.step(a);
    expect(near.players[0].lunge).not.toBeNull();
    const far = liveSim();
    far.ball.p = { x: 0, y: 0.8, z: 6 }; far.ball.v = { x: 0, y: 1.5, z: 0 };
    far.players[0].x = -(LUNGE_DIST + 0.15); far.players[0].z = 6;
    const b = idle(); b[0].lunge = true; far.step(b);
    expect(far.players[0].lunge).toBeNull();
  });
});

describe('lunge lines the player up and keeps them out of the ball', () => {
  const lungeRun = (ball: { p: any; v: any }, px: number, pz: number) => {
    const s = liveSim();
    s.ball.p = { ...ball.p }; s.ball.v = { ...ball.v };
    s.players[0].x = px; s.players[0].z = pz;
    s.players[1].x = -2.8; s.players[1].z = 1.2;
    const a = idle(); a[0].lunge = true; s.step(a);
    const started = !!s.players[0].lunge;
    let bodyHit = false, reach = false;
    for (let k = 0; k < 200; k++) {
      if (s.phase !== 'live') break;
      s.step(idle());
      for (const e of s.drainEvents()) if (e.type === 'bodyHit') bodyHit = true;
      if (s.inReach(0) && !s.players[0].lunge) reach = true;
    }
    return { started, bodyHit, reach };
  };
  it('a ball coming straight at the player: the lunge steps beside it, never into it', () => {
    for (const speed of [4, 9, 16, 24]) {
      for (const off of [0, 0.1, -0.2]) {
        const r = lungeRun({ p: { x: off, y: 0.9, z: 4.6 }, v: { x: 0, y: 1.2, z: speed } }, 0, 6.0);
        expect(r.started, `speed ${speed} off ${off}`).toBe(true);
        expect(r.bodyHit, `speed ${speed} off ${off}`).toBe(false);
      }
    }
  });
  it('from any side, inside lunging range, a lunge starts and the ball never hits the lunger', () => {
    let reached = 0, n = 0;
    for (let k = 0; k < 16; k++) {
      const ang = (k / 16) * Math.PI * 2;
      for (const dist of [0.5, 1.0, 1.5]) {
        for (const speed of [2, 8]) {
          const px = 0.3, pz = 5.5;
          const bx = px + Math.sin(ang) * dist, bz = pz - Math.cos(ang) * dist;
          // ball drifting towards the player
          const r = lungeRun({ p: { x: bx, y: 0.8, z: bz }, v: { x: -Math.sin(ang) * speed, y: 1.5, z: Math.cos(ang) * speed } }, px, pz);
          n++;
          expect(r.started, `ang ${k} dist ${dist} speed ${speed}`).toBe(true);
          expect(r.bodyHit, `ang ${k} dist ${dist} speed ${speed}`).toBe(false);
          if (r.reach) reached++;
        }
      }
    }
    expect(reached / n).toBeGreaterThan(0.9); // and nearly always ends with the ball in reach
  });
});

describe('power serve', () => {
  const speed = (v: { x: number; y: number; z: number }) => Math.hypot(v.x, v.y, v.z);
  it('goes to the same aimpoint, clearly faster, and is still a good serve', () => {
    for (const box of ['R', 'L'] as const) {
      const side = box === 'R' ? 1 : -1;
      const p = { x: side * 2.1, y: 1.2, z: COURT.SHORT_Z + 0.45 };
      for (const tx of [0.2, 0.5, 0.9]) {
        for (const ty of [2.2, 2.6, 3.2]) {
          const target = { x: side * tx, y: ty, z: 0 };
          const normal = serveVelocity('drive', p, target, 0.2, false, box);
          if (!serveIsGood(p, normal, 0.2, box)) continue;
          const power = serveVelocity('drive', p, target, 0.2, true, box);
          expect(serveIsGood(p, power, 0.2, box), `${box} ${tx} ${ty}`).toBe(true);
          expect(speed(power)).toBeGreaterThanOrEqual(speed(normal));
          expect(speed(power)).toBeLessThanOrEqual(speed(normal) * POWER_SERVE + 1e-6);
          const c = firstContact(p, power);
          expect(c.surface).toBe('front');
          expect(Math.hypot(c.p.x - target.x, c.p.y - target.y)).toBeLessThan(0.06);
        }
      }
    }
    // the standard serve position and aim gets a real boost
    const p = { x: 2.1, y: 1.2, z: COURT.SHORT_Z + 0.45 };
    const t = { x: 0.5, y: 2.6, z: 0 };
    expect(speed(serveVelocity('drive', p, t, 0.2, true, 'R'))).toBeGreaterThan(speed(serveVelocity('drive', p, t, 0.2, false, 'R')) * 1.1);
  });
  it('the simulation serves harder when the timing bar was hit', () => {
    const serve = (power: boolean): number => {
      const s = new Sim({ seed: 3, sigmas: [0, 0] });
      s.startMatch(0);
      let v = 0;
      for (let k = 0; k < 600 && !v; k++) {
        const a = idle();
        if (k === 300) { a[0].swing = 'drive'; a[0].target = { x: 0.5, y: 2.6, z: 0 }; a[0].power = power; }
        s.step(a);
        for (const e of s.drainEvents()) if (e.type === 'hit') v = e.speed;
      }
      return v;
    };
    expect(serve(true)).toBeGreaterThan(serve(false) * 1.1);
  });
  it('the previewed flight of a serve is the flight the ball then takes, power or not', () => {
    for (const power of [false, true]) {
      for (const target of [{ x: 0.5, y: 2.6, z: 0 }, { x: 0.2, y: 3.4, z: 0 }, { x: 1.2, y: 2.1, z: 0 }]) {
        const s = new Sim({ seed: 3, sigmas: [0, 0] });
        s.startMatch(0);
        for (let k = 0; k < 300; k++) s.step(idle());
        const pl = s.players[0];
        const p = serveContact(pl.x, pl.z, s.serveBox, false);
        const v = serveVelocity('drive', p, target, s.ball.heat, power, s.serveBox);
        const predict = (dt: number) => trace({ p: { ...p }, v: { ...v }, heat: s.ball.heat, resting: false }, newFlags(true, s.serveBox), 4, null, dt);
        const fine = predict(1 / 240);
        const coarse = predict(1 / 120);
        const a = idle(); a[0].swing = 'drive'; a[0].target = target; a[0].power = power;
        s.step(a);
        for (let i = 0; i < 120 && s.phase === 'preServe'; i++) s.step(idle());
        expect(s.phase).toBe('live');
        s.drainEvents();
        // follow the real ball for a second and a half; the preview must stay on top of it
        let worst = 0, worstCoarse = 0;
        for (let k = 0; k < 360 && s.phase === 'live' && k < fine.samples.length - 1; k++) {
          s.players[1].x = -3; s.players[1].z = 0.6; // keep the receiver out of the way
          s.step(idle());
          const q = fine.samples[k].p, b = s.ball.p;
          worst = Math.max(worst, Math.hypot(q.x - b.x, q.y - b.y, q.z - b.z));
          const c = coarse.samples[Math.min(coarse.samples.length - 1, Math.floor((k + 1) / 2))].p;
          if (k % 2 === 1) worstCoarse = Math.max(worstCoarse, Math.hypot(c.x - b.x, c.y - b.y, c.z - b.z));
        }
        expect(worst).toBeLessThan(0.02);
      }
    }
  });
});
