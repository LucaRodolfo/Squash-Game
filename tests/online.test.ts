import { describe, expect, it } from 'vitest';
import { AIController, DIFFICULTY } from '../src/sim/ai';
import { Claim, HOST_EVENTS, Pose, Snapshot, applySnapshot, judgeClaim, poseOf, takeSnapshot } from '../src/sim/online';
import { Idx, Input, Sim, SimEvent, emptyInput } from '../src/sim/sim';

/**
 * Two computers playing each other, in one process. Each has its own Sim; messages cross with a
 * delay, exactly the way main.ts sends them. Both players are driven by the AI.
 */
function playOnline(lagMs: number, seconds: number, seed = 5) {
  const opts = { seed, bestOf: 3 as const, names: ['Host', 'Guest'] as [string, string], interval: 1 };
  const host = new Sim(opts);
  host.puppet = [false, true];
  host.remoteGrace = 0.15;
  const guest = new Sim(opts);
  guest.puppet = [true, false];
  guest.follower = true;
  const hostAi = new AIController(0, DIFFICULTY.medium, 11);
  const guestAi = new AIController(1, DIFFICULTY.medium, 22);

  const lag = Math.round(lagMs / 1000 * 240); // one-way, in simulation steps
  const toHost: { at: number; type: string; data: unknown }[] = [];
  const toGuest: { at: number; snap: Snapshot }[] = [];
  let step = 0;
  let pose: Pose | null = null;
  let ack = 0, claimId = 0, pending: { id: number; at: number } | null = null;
  let hostOut: SimEvent[] = [];
  const guestSaw: SimEvent[] = [];
  let claims = 0, accepted = 0, guestHits = 0;
  let rLet = false, rBox: 'L' | 'R' | null = null, rSkip = false;

  host.startMatch();
  for (const e of host.drainEvents()) if (HOST_EVENTS.has(e.type)) hostOut.push(e);

  for (; step < seconds * 240; step++) {
    // ---- deliveries
    while (toHost.length && toHost[0].at <= step) {
      const m = toHost.shift()!;
      if (m.type === 'pose') { pose = m.data as Pose; host.setPose(1, pose); }
      else if (m.type === 'claim') { const c = m.data as Claim; claims++; if (judgeClaim(host, 1, c)) accepted++; ack = c.id; }
      else if (m.type === 'act') { const a = m.data as { let?: boolean; box?: 'L' | 'R'; skip?: boolean }; if (a.let) rLet = true; if (a.box) rBox = a.box; if (a.skip) rSkip = true; }
    }
    while (toGuest.length && toGuest[0].at <= step) {
      const s = toGuest.shift()!.snap;
      const hold = !!pending && s.ack < pending.id && step - pending.at < 240 * 0.6;
      if (pending && !hold) pending = null;
      applySnapshot(guest, s, { me: 1, holdRally: hold, lead: (2 * lag) / 240 });
      for (const e of s.events) {
        if ((e.type === 'hit' || e.type === 'bodyHit') && (e as { player: Idx }).player === 1 && e.type === 'hit') continue;
        guestSaw.push(e);
        if (e.type === 'serveSetup') guest.placeForServe();
        if (e.type === 'rallyEnd') pending = null;
      }
    }

    // ---- host
    const hi = hostAi.think(host);
    const ri: Input = emptyInput();
    ri.let = rLet; ri.box = rBox; rLet = false; rBox = null;
    hi.skip = true; ri.skip = rSkip;
    if (host.phase !== 'interval') rSkip = false;
    if (pose) { ri.ready = pose.ready; ri.target = pose.target; ri.shuffle = pose.shuffling; }
    host.step([hi, ri]);
    for (const e of host.drainEvents()) if (HOST_EVENTS.has(e.type)) hostOut.push(e);

    // ---- guest
    const gi = guestAi.think(guest);
    if (gi.box) toHost.push({ at: step + lag, type: 'act', data: { box: gi.box } });
    if (guest.phase === 'interval') toHost.push({ at: step + lag, type: 'act', data: { skip: true } });
    guest.step([emptyInput(), gi]);
    if (guest.wantLet) { guest.wantLet = false; toHost.push({ at: step + lag, type: 'act', data: { let: true } }); }
    for (const e of guest.drainEvents()) {
      if (e.type === 'hit' && e.player === 1) {
        guestHits++;
        const c: Claim = { id: ++claimId, kind: e.shot === 'serve' ? 'serve' : 'hit', p: e.p, v: e.v, shot: e.shot === 'serve' ? 'drive' : e.shot };
        pending = { id: c.id, at: step };
        toHost.push({ at: step + lag, type: 'claim', data: c });
      }
    }

    // ---- 60 times a second, each tells the other where it is
    if (step % 4 === 0) {
      toHost.push({ at: step + lag, type: 'pose', data: poseOf(guest, 1) });
      toGuest.push({ at: step + lag, snap: JSON.parse(JSON.stringify(takeSnapshot(host, 0, hostOut, ack, 0, 0))) });
      hostOut = [];
    }
    if (host.phase === 'matchOver') break;
  }
  // let the last messages land
  for (let k = 0; k < lag + 8; k++, step++) {
    while (toGuest.length && toGuest[0].at <= step) applySnapshot(guest, toGuest.shift()!.snap, { me: 1, holdRally: false, lead: 0 });
    if (k % 4 === 0) toGuest.push({ at: step + lag, snap: JSON.parse(JSON.stringify(takeSnapshot(host, 0, [], ack, 0, 0))) });
  }
  return { host, guest, claims, accepted, guestHits, guestSaw };
}

describe('online play: host and guest stay in step', () => {
  for (const lagMs of [0, 40, 100]) {
    it(`plays rallies with ${lagMs} ms each way and both sides agree on the score`, () => {
      // Give long AI rallies the same match time as the win-distribution check.
      const r = playOnline(lagMs, 240);
      // real squash was played: points were scored and the guest's shots counted
      expect(r.host.stats.rallies).toBeGreaterThanOrEqual(2);
      expect(r.guestHits).toBeGreaterThan(8);
      expect(r.accepted / Math.max(1, r.claims)).toBeGreaterThan(0.9);
      expect(r.host.stats.shots).toBeGreaterThan(40); // long rallies: shots go back and forth
      // and the guest's screen shows the host's match
      expect(r.guest.score).toEqual(r.host.score);
      expect(r.guest.games).toEqual(r.host.games);
      expect(r.guest.phase).toBe(r.host.phase);
      expect(r.guest.server).toBe(r.host.server);
      // every rally the host ended was announced to the guest
      expect(r.guestSaw.filter((e) => e.type === 'rallyEnd').length).toBe(r.host.stats.rallies);
    });
  }

  it('both players win rallies: neither side is locked out by the network', () => {
    const r = playOnline(60, 240, 9);
    const pts = r.host.gameHistory.reduce((a, g) => [a[0] + g[0], a[1] + g[1]], [r.host.score[0], r.host.score[1]]);
    expect(pts[0]).toBeGreaterThan(0);
    expect(pts[1]).toBeGreaterThan(0);
  });

  it('the host refuses a hit that could not have happened', () => {
    const host = new Sim({ seed: 3 });
    host.puppet = [false, true];
    host.remoteGrace = 0.15;
    host.startMatch(0);
    // not the guest's serve
    expect(host.claimServe(1, { x: 0, y: 1, z: 5 }, { x: 0, y: 5, z: -20 })).toBe(false);
    // no rally in progress
    expect(host.claimHit(1, { x: 0, y: 1, z: 5 }, { x: 0, y: 5, z: -20 }, 'drive')).toBe(false);
    const serve = emptyInput(); serve.swing = 'drive';
    for (let i = 0; i < 240 && host.phase === 'preServe'; i++) host.step([serve, emptyInput()]);
    expect(host.phase).toBe('live');
    // the ball is nowhere near that point, and has not reached the front wall
    expect(host.claimHit(1, { x: -3, y: 0.5, z: 9 }, { x: 0, y: 5, z: -20 }, 'drive')).toBe(false);
    // nonsense numbers
    expect(host.claimHit(1, { x: NaN, y: 1, z: 5 }, { x: 0, y: 5, z: -20 }, 'drive')).toBe(false);
    expect(host.claimHit(1, { x: host.ball.p.x, y: host.ball.p.y, z: host.ball.p.z }, { x: 0, y: 500, z: -2000 }, 'drive')).toBe(false);
  });

  it('offline play is untouched: no puppets, no follower', () => {
    const s = new Sim();
    expect(s.puppet).toEqual([false, false]);
    expect(s.follower).toBe(false);
    expect(s.remoteGrace).toBe(0);
  });
});
