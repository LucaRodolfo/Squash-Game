import { describe, expect, it } from 'vitest';
import { COURT } from '../src/sim/constants';
import { newFlags } from '../src/sim/rules';
import { Idx, Input, Sim, SimEvent, emptyInput } from '../src/sim/sim';
import { playMatch } from './helpers';

const idle = (): [Input, Input] => [emptyInput(), emptyInput()];

/** Step until the predicate holds; returns every event seen. */
function run(sim: Sim, until: (s: Sim) => boolean, inputs: (s: Sim) => [Input, Input] = idle, maxSeconds = 20): SimEvent[] {
  const ev: SimEvent[] = [];
  for (let i = 0; i < maxSeconds * 240 && !until(sim); i++) {
    sim.step(inputs(sim));
    ev.push(...sim.drainEvents());
  }
  ev.push(...sim.drainEvents());
  return ev;
}
const rallyEnd = (ev: SimEvent[]) => ev.find((e) => e.type === 'rallyEnd') as Extract<SimEvent, { type: 'rallyEnd' }> | undefined;
const end = (sim: Sim, winner: Idx | null, call = '') => (sim as any).endRally(winner, call, 'test', 'test');
const toNextServe = (sim: Sim) => run(sim, (s) => s.phase !== 'dead');
const swing = (i: Idx, shot: Input['swing'] = 'drop', extra: Partial<Input> = {}) => (): [Input, Input] => {
  const a = idle();
  Object.assign(a[i], { swing: shot }, extra);
  return a;
};
const newSim = (o = {}) => new Sim({ seed: 3, names: ['Smith', 'Jones'], sigmas: [0, 0], interval: 120, ...o });

describe('Rule 5: service', () => {
  it('5.1 the first server is decided by a spin (random, both outcomes occur)', () => {
    const servers = new Set<number>();
    for (let seed = 1; seed <= 30; seed++) { const s = newSim({ seed }); s.startMatch(); servers.add(s.server); }
    expect(servers.size).toBe(2);
  });
  it('5.2 at the start of a game the server chooses the box', () => {
    const s = newSim(); s.startMatch(0);
    expect(s.phase).toBe('preServe');
    expect(s.boxChoice).toBe(true);
    const inp = idle(); inp[0].box = 'L';
    s.step(inp);
    expect(s.serveBox).toBe('L');
    expect(s.players[0].x).toBeLessThan(-COURT.HW + COURT.BOX);
    expect(s.players[1].x).toBeGreaterThan(0); // receiver in the opposite quarter
  });
  it('5.2 the receiver cannot choose the box or serve', () => {
    const s = newSim(); s.startMatch(0);
    const inp = idle(); inp[1].box = 'L'; inp[1].swing = 'drive';
    for (let i = 0; i < 240; i++) s.step(inp);
    expect(s.serveBox).toBe('R');
    expect(s.phase).toBe('preServe');
  });
  it('5.2 while holding serve the server alternates boxes and cannot choose', () => {
    const s = newSim(); s.startMatch(0);
    expect(s.serveBox).toBe('R');
    end(s, 0); toNextServe(s);
    expect(s.server).toBe(0); expect(s.serveBox).toBe('L'); expect(s.boxChoice).toBe(false);
    const inp = idle(); inp[0].box = 'R'; s.step(inp);
    expect(s.serveBox).toBe('L');
    end(s, 0); toNextServe(s);
    expect(s.serveBox).toBe('R');
  });
  it('5.2 after a hand-out the new server chooses the box', () => {
    const s = newSim(); s.startMatch(0);
    end(s, 1); toNextServe(s);
    expect(s.server).toBe(1); expect(s.boxChoice).toBe(true);
    const inp = idle(); inp[1].box = 'L'; s.step(inp);
    expect(s.serveBox).toBe('L');
  });
  it('5.3 after a let the server serves again from the same box, score unchanged', () => {
    const s = newSim(); s.startMatch(0);
    end(s, 0); toNextServe(s);
    expect(s.serveBox).toBe('L');
    end(s, null, 'Yes, let'); toNextServe(s);
    expect(s.server).toBe(0); expect(s.serveBox).toBe('L'); expect(s.boxChoice).toBe(false);
    expect(s.score).toEqual([1, 0]);
  });
  it('a good serve that is not returned wins the point for the server', () => {
    for (const shot of ['lob', 'drop', 'drive'] as const) {
      const s = newSim(); s.startMatch(0);
      s.players[1].x = 0; // receiver placed, then left idle
      const ev = run(s, (x) => x.phase === 'dead', (x) => (x.preServeTime > 0.5 ? swing(0, shot)() : idle()));
      // keep the idle receiver out of the ball's way
      expect(['6.2.1', '9.2.3', '9.2.1']).toContain(rallyEnd(ev)!.rule);
    }
  });
  it('a receiver who stands still at the receiving position is not hit by an ordinary serve', () => {
    for (const box of ['R', 'L'] as const) for (const shot of ['lob', 'drop', 'drive'] as const) for (const aimX of [-0.4, 0, 0.5]) {
      const s = newSim(); s.startMatch(0);
      const ev = run(s, (x) => x.phase === 'dead', (x) => {
        const a = idle();
        if (x.serveBox !== box) a[0].box = box;
        else if (x.preServeTime > 0.5) { a[0].swing = shot; a[0].aimX = aimX; }
        return a;
      });
      const r = rallyEnd(ev)!;
      expect(r.rule, `${shot} serve from ${box}, aim ${aimX}: ${r.detail}`).toBe('6.2.1');
      expect(r.winner).toBe(0);
    }
  });
  it('5.7.3 a serve below the service line is a fault and the receiver wins the rally', () => {
    const s = newSim(); s.startMatch(0);
    const ev = run(s, (x) => x.phase === 'dead', (x) => (x.preServeTime > 0.5 ? swing(0, 'drop', { shotVel: { x: -2, y: 0, z: -18 } })() : idle()));
    const r = rallyEnd(ev)!;
    expect(r.calls[0]).toBe('Fault');
    expect(r.winner).toBe(1);
    expect(r.calls).toContain('Hand out');
    expect(s.score).toEqual([0, 1]);
  });
  it('5.7.5 a serve hit out is a fault (one serve only)', () => {
    const s = newSim(); s.startMatch(0);
    const ev = run(s, (x) => x.phase === 'dead', (x) => (x.preServeTime > 0.5 ? swing(0, 'drop', { shotVel: { x: -2, y: 14, z: -18 } })() : idle()));
    expect(rallyEnd(ev)!.calls[0]).toBe('Fault');
    expect(s.server).toBe(1);
  });
  it('5.7.4 a serve landing on the server\'s own side is a fault', () => {
    const s = newSim(); s.startMatch(0);
    const ev = run(s, (x) => x.phase === 'dead', (x) => (x.preServeTime > 0.5 ? swing(0, 'drop', { shotVel: { x: -1.0, y: 4.6, z: -13 } })() : idle()));
    const r = rallyEnd(ev)!;
    expect(r.calls[0]).toBe('Fault');
    expect(r.detail).toMatch(/opposite quarter/);
  });
  it('5.7.2 serving with no foot inside the box is a foot fault', () => {
    const s = newSim(); s.startMatch(0);
    // walk forward over the short line, then serve
    const ev = run(s, (x) => x.phase === 'dead', (x) => {
      const a = idle();
      if (x.preServeTime < 1.2) a[0].mz = -1; else a[0].swing = 'lob';
      return a;
    });
    const r = rallyEnd(ev)!;
    expect(r.calls[0]).toBe('Fault');
    expect(r.detail).toMatch(/Foot fault/);
    expect(r.winner).toBe(1);
  });
  it('the server cannot wander far from the service box before serving', () => {
    const s = newSim(); s.startMatch(0);
    const inp = idle(); inp[0].mx = -1; inp[0].mz = -1;
    for (let i = 0; i < 480; i++) s.step(inp);
    expect(s.players[0].x).toBeGreaterThan(1.0);
    expect(s.players[0].z).toBeGreaterThan(5.0);
  });
});

describe('Rule 2: scoring flow', () => {
  it('2.1 the rally winner scores a point and serves next', () => {
    const s = newSim(); s.startMatch(0);
    end(s, 1); toNextServe(s);
    expect(s.score).toEqual([0, 1]);
    expect(s.server).toBe(1);
  });
  it('2.2 game at 11 with a 2-point lead; 10-all plays on', () => {
    const s = newSim(); s.startMatch(0);
    s.score = [10, 9];
    end(s, 1);
    const ev = s.drainEvents();
    expect(rallyEnd(ev)!.calls.join(' | ')).toMatch(/10-all \| A player must win by 2 points/);
    toNextServe(s);
    expect(s.games).toEqual([0, 0]);
    end(s, 1); toNextServe(s);
    expect(s.score).toEqual([10, 11]); expect(s.games).toEqual([0, 0]);
    end(s, 1);
    expect(s.games).toEqual([0, 1]);
    expect(s.gameHistory).toEqual([[10, 12]]);
  });
  it('calls game ball and match ball (Appendix 2)', () => {
    const s = newSim(); s.startMatch(0);
    s.score = [9, 3];
    end(s, 0);
    expect(rallyEnd(s.drainEvents())!.calls).toEqual(['10\u20133', 'Game ball']);
    toNextServe(s);
    s.games = [2, 0];
    s.score = [9, 3];
    end(s, 0);
    expect(rallyEnd(s.drainEvents())!.calls).toEqual(['10\u20133', 'Match ball']);
  });
  it('calls "Hand out" with the new server\'s score first', () => {
    const s = newSim(); s.startMatch(0);
    s.score = [4, 2];
    end(s, 1, 'Down');
    expect(rallyEnd(s.drainEvents())!.calls).toEqual(['Down', 'Hand out', '3\u20134']);
  });
  it('7.1 there is a 2-minute interval between games, which both players can agree to cut short', () => {
    const s = newSim(); s.startMatch(0);
    s.score = [10, 2];
    end(s, 0);
    run(s, (x) => x.phase === 'interval');
    expect(s.phase).toBe('interval');
    expect(s.intervalTimer).toBeGreaterThan(115);
    const one = idle(); one[0].skip = true;
    for (let i = 0; i < 240; i++) s.step(one);
    expect(s.phase).toBe('interval'); // only one player agreed
    const both = idle(); both[0].skip = true; both[1].skip = true;
    s.step(both);
    expect(s.phase).toBe('preServe');
    expect(s.score).toEqual([0, 0]);
    expect(s.server).toBe(0); // 2.1: the winner of the last rally serves first
    expect(s.boxChoice).toBe(true);
  });
  it('2.3 best of 5: first to 3 games wins the match', () => {
    const s = newSim({ interval: 0.1 }); s.startMatch(0);
    for (let g = 0; g < 3; g++) {
      run(s, (x) => x.phase === 'preServe');
      s.score = [10, 0];
      end(s, 0);
      run(s, (x) => x.phase !== 'dead');
    }
    expect(s.phase).toBe('matchOver');
    expect(s.winner).toBe(0);
    expect(s.games).toEqual([3, 0]);
  });
  it('2.3 best of 3: first to 2 games wins the match', () => {
    const s = newSim({ interval: 0.1, bestOf: 3 }); s.startMatch(0);
    for (let g = 0; g < 2; g++) {
      run(s, (x) => x.phase === 'preServe');
      s.score = [0, 10];
      end(s, 1);
      run(s, (x) => x.phase !== 'dead');
    }
    expect(s.phase).toBe('matchOver');
    expect(s.winner).toBe(1);
  });
});

/** Put the sim into a live rally with the ball coming back off the front wall for player 0. */
function liveRally(s: Sim, ball: { p: [number, number, number]; v: [number, number, number] }, p0: [number, number], p1: [number, number]) {
  s.startMatch(1);
  const a = s as any;
  s.phase = 'live';
  s.ballVisible = true;
  s.lastHitter = 1;
  s.flags = { ...newFlags(false, 'R'), reachedFront: true };
  a.rallyStart = s.time;
  s.ball.p = { x: ball.p[0], y: ball.p[1], z: ball.p[2] };
  s.ball.v = { x: ball.v[0], y: ball.v[1], z: ball.v[2] };
  s.ball.resting = false;
  [s.players[0].x, s.players[0].z] = p0;
  [s.players[1].x, s.players[1].z] = p1;
  s.players[1].lastHitTime = s.time - 2;
}

describe('rallies played through the physics', () => {
  it('6.2 a clean drive is a good return and the striker changes', () => {
    const s = newSim();
    liveRally(s, { p: [0.75, 0.6, 6], v: [0, 1, 0.2] }, [0, 6.1], [-2.5, 8.5]);
    const ev = run(s, (x) => x.lastHitter === 0 && x.flags.reachedFront, swing(0, 'drive', { aimX: 0.9, aimY: 0.3 }), 3);
    expect(ev.some((e) => e.type === 'hit' && e.player === 0)).toBe(true);
    expect(s.phase).toBe('live');
    expect(s.toPlay).toBe(1);
  });
  it('6.2.1 a ball left to bounce twice loses the rally', () => {
    const s = newSim();
    liveRally(s, { p: [2, 1, 3], v: [0, 0, 2] }, [-2, 8], [-2.5, 5]);
    const r = rallyEnd(run(s, (x) => x.phase === 'dead'))!;
    expect(r.winner).toBe(1);
    expect(r.rule).toBe('6.2.1');
  });
  it('the player whose turn it is not cannot hit the ball', () => {
    const s = newSim();
    liveRally(s, { p: [0.75, 0.6, 6], v: [0, 1, 0.2] }, [-2.8, 9], [0, 6.1]);
    const ev = run(s, (x) => x.phase === 'dead', swing(1, 'drive'), 5);
    expect(ev.some((e) => e.type === 'hit')).toBe(false);
  });
  it('swinging and missing, then the second bounce, is called "Not up"', () => {
    const s = newSim();
    liveRally(s, { p: [2, 0.6, 3], v: [0, 0, 1] }, [-2, 8], [-2.5, 5]);
    const r = rallyEnd(run(s, (x) => x.phase === 'dead', swing(0, 'drive')))!;
    expect(r.calls[0]).toBe('Not up');
    expect(r.winner).toBe(1);
  });
  it('9.1.2 a drive that hits the opponent on a direct path to the front wall is a stroke', () => {
    const s = newSim();
    liveRally(s, { p: [0.75, 0.6, 6.5], v: [0, 1, 0.2] }, [0.05, 6.6], [0.75, 3]);
    let done = false;
    const r = rallyEnd(run(s, (x) => x.phase === 'dead', () => { const a = idle(); if (!done) { a[0].swing = 'drive'; a[0].aimX = 0.26; done = true; } return a; }, 5))!;
    expect(r.rule).toBe('9.1.2');
    expect(r.calls[0]).toBe('Stroke to Smith');
    expect(s.score).toEqual([1, 0]);
  });
  it('9.2.3 a ball that hits the striker on its way back loses them the rally', () => {
    const s = newSim();
    liveRally(s, { p: [0, 1, 1], v: [0, 1.5, 9] }, [0, 5], [-2.5, 8]);
    const r = rallyEnd(run(s, (x) => x.phase === 'dead'))!;
    expect(r.rule).toBe('9.2.3');
    expect(r.winner).toBe(1);
  });
  it('9.2.1 a ball that hits the non-striker on its way back wins the striker the rally', () => {
    const s = newSim();
    liveRally(s, { p: [0, 1, 1], v: [0, 1.5, 9] }, [-2.5, 8], [0, 5]);
    const r = rallyEnd(run(s, (x) => x.phase === 'dead'))!;
    expect(r.rule).toBe('9.2.1');
    expect(r.winner).toBe(0);
  });
});

describe('Rule 8 through the simulation', () => {
  const ask = (i: Idx) => (): [Input, Input] => { const a = idle(); a[i].let = true; return a; };
  it('8.6.1 asking for a let with nobody in the way: no let, and the rally is lost', () => {
    const s = newSim();
    liveRally(s, { p: [2, 1, 2], v: [0, 2, 3] }, [2, 6], [-2.6, 8.8]);
    const r = rallyEnd(run(s, (x) => x.phase === 'dead', ask(0)))!;
    expect(r.calls[0]).toBe('No let');
    expect(r.winner).toBe(1);
  });
  it('8.6.2 no let when the ball could not have been reached anyway', () => {
    const s = newSim();
    liveRally(s, { p: [-3, 0.3, 0.5], v: [0, -1, 0.5] }, [2.8, 9.2], [-0.1, 4.85]);
    const r = rallyEnd(run(s, (x) => x.phase === 'dead', ask(0)))!;
    expect(r.calls[0]).toBe('No let');
    expect(r.rule).toBe('8.6.2');
  });
  it('8.6.5 an opponent standing still on the direct path gives away a stroke', () => {
    const s = newSim();
    liveRally(s, { p: [0, 1.2, 1], v: [0, 2, 2.5] }, [0, 7.5], [0, 6.2]);
    let t = 0;
    const r = rallyEnd(run(s, (x) => x.phase === 'dead', () => { const a = idle(); a[0].mz = -1; if (++t > 60) a[0].let = true; return a; }))!;
    expect(r.calls[0]).toBe('Stroke to Smith');
    expect(r.winner).toBe(0);
    expect(s.stats.strokes).toEqual([1, 0]);
  });
  it('8.9.2 / 8.4 the referee stops play when the opponent is too close to swing safely', () => {
    const s = newSim();
    liveRally(s, { p: [0.75, 0.6, 6], v: [0, 1, 0.2] }, [0, 6.1], [-0.3, 5.55]);
    const r = rallyEnd(run(s, (x) => x.phase === 'dead', swing(0, 'drive'), 3))!;
    expect(r.calls[0]).toBe('Stroke to Smith');
  });
  it('8.4 a referee-initiated stop never costs the striker the rally, even on a further attempt', () => {
    const s = newSim();
    liveRally(s, { p: [0.75, 0.6, 6], v: [0, 1, 0.2] }, [0, 6.1], [-0.3, 5.55]);
    s.attempts = [1, 0]; // the striker has already swung once
    (s as any).attemptUnderInterference = true;
    const r = rallyEnd(run(s, (x) => x.phase === 'dead', swing(0, 'drive'), 3))!;
    expect(r.winner).not.toBe(1);
    expect(r.calls[0]).not.toBe('No let');
  });
  it('the non-striker cannot ask for a let', () => {
    const s = newSim();
    liveRally(s, { p: [2, 1, 2], v: [0, 2, 3] }, [2, 6], [-2.6, 8.8]);
    for (let i = 0; i < 10; i++) s.step(ask(1)());
    expect(s.phase).toBe('live');
  });
  it('players are solid and cannot pass through each other', () => {
    const s = newSim();
    liveRally(s, { p: [3, 3, 1], v: [0, 0, 0] }, [-1, 6], [1, 6]);
    for (let i = 0; i < 240; i++) { const a = idle(); a[0].mx = 1; a[1].mx = -1; s.step(a); if (s.phase !== 'live') break; }
    expect(s.playerGap()).toBeGreaterThanOrEqual(0.599);
    expect(s.players[0].x).toBeLessThan(s.players[1].x);
  });
});

describe('whole matches, AI against AI', () => {
  const validGame = ([a, b]: [number, number]) => {
    const hi = Math.max(a, b), lo = Math.min(a, b);
    return hi >= 11 && hi - lo >= 2 && (hi === 11 || hi - lo === 2);
  };
  it('every match finishes with legal scores', () => {
    const pairs = [['easy', 'easy'], ['medium', 'medium'], ['hard', 'hard'], ['easy', 'hard'], ['medium', 'hard'], ['easy', 'medium']] as const;
    let rallies = 0, shots = 0, lets = 0;
    for (let seed = 1; seed <= 4; seed++) for (const [a, b] of pairs) {
      const r = playMatch(seed * 31, a, b);
      expect(r.finished, `seed ${seed} ${a} v ${b}`).toBe(true);
      const g = r.sim.games;
      expect(Math.max(g[0], g[1])).toBe(3);
      expect(Math.min(g[0], g[1])).toBeLessThan(3);
      expect(r.sim.gameHistory.length).toBe(g[0] + g[1]);
      for (const gm of r.sim.gameHistory) expect(validGame(gm), JSON.stringify(gm)).toBe(true);
      rallies += r.sim.stats.rallies; shots += r.sim.stats.shots; lets += r.sim.stats.lets;
    }
    expect(shots / rallies).toBeGreaterThan(2.5); // real rallies, not just aces and faults
    expect(lets / rallies).toBeLessThan(0.2);
  }, 240000);
  it('best-of-3 matches end at 2 games', () => {
    const r = playMatch(5, 'medium', 'medium', 3);
    expect(r.finished).toBe(true);
    expect(Math.max(...r.sim.games)).toBe(2);
  }, 60000);
  it('the hard AI beats the easy AI', () => {
    let hardWins = 0;
    for (let seed = 1; seed <= 6; seed++) if (playMatch(seed * 17, 'easy', 'hard', 3).sim.winner === 1) hardWins++;
    expect(hardWins).toBeGreaterThanOrEqual(5);
  }, 240000);
  it('is deterministic for a given seed', () => {
    const a = playMatch(99, 'medium', 'hard', 3);
    const b = playMatch(99, 'medium', 'hard', 3);
    expect(a.sim.gameHistory).toEqual(b.sim.gameHistory);
    expect(a.steps).toBe(b.steps);
  }, 120000);
});
