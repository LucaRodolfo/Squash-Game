// Plays through the real window with real mouse and keyboard events to check the controls:
// stat triangle, hold-aim-release shots, drop (Q) and lob (E), aiming at a side wall and
// above the out line, serving, shuffle (Space), lunge (Shift), the let key and W/A/S/D.
// Usage: node e2e/controls.mjs   (after npm run build)
import { _electron as electron } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'e2e', 'shots');
fs.mkdirSync(shots, { recursive: true });
const profile = path.join(root, 'e2e', '.profile');
fs.rmSync(profile, { recursive: true, force: true });
const app = await electron.launch({ args: ['.', '--user-data-dir=' + profile], cwd: root, env: { ...process.env, SQUASH_WINDOWED: '1' } });
const page = await app.firstWindow();
const errors = [];
const fail = (m) => { errors.push(m); console.log('FAIL:', m); };
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
const state = () => page.evaluate(() => window.__squash.state());
const sleep = (ms) => page.waitForTimeout(ms);
const snap = (name) => page.screenshot({ path: path.join(shots, name + '.png') });
const report = {};

await page.waitForFunction(() => window.__squash && window.__squash.ready, null, { timeout: 20000 });
const size = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
await page.click('#scr-title button');
await snap('20-menu');

// --- 1. the two stat sliders: strength against accuracy, speed against endurance
await page.click('text=Play vs AI');
await page.selectOption('#scr-setup .aim-mode', 'precision');
await sleep(200);
const slide = async (id, frac) => {
  const b = await page.locator(id).boundingBox();
  await page.mouse.click(b.x + 8 + (b.width - 16) * frac, b.y + b.height / 2);
  await sleep(80);
  return (await state()).settings.stats;
};
const strong = await slide('#stat-power', 1);
if (!(strong.power > 0.95)) fail('strength end of the slider: ' + JSON.stringify(strong));
const accurate = await slide('#stat-power', 0);
if (!(accurate.power < 0.05)) fail('accuracy end of the slider: ' + JSON.stringify(accurate));
if ((await page.textContent('#sv-a')) !== 'perfect aim') fail('full accuracy should read as perfect aim');
const fast = await slide('#stat-legs', 1);
if (!(fast.legs > 0.95)) fail('speed end of the slider: ' + JSON.stringify(fast));
await snap('21-setup-extremes');
await slide('#stat-power', 0.5);
const middle = await slide('#stat-legs', 0.5);
if (Math.abs(middle.power - 0.5) > 0.06 || Math.abs(middle.legs - 0.5) > 0.06) fail('sliders did not return to the middle: ' + JSON.stringify(middle));
report.sliders = { strong, accurate, fast, middle };
await snap('22-setup');

await page.click('[data-diff="easy"]');
await page.click('[data-len="5"]');
await page.click('text=Start match');
if ((await state()).intro !== null) await page.keyboard.press('Space');
await sleep(500);
await page.evaluate(() => window.__squash.set('autoMove', true));
// the endurance bar is on screen, drawn to the size the stats give it
{
  const box = await page.locator('#tag0 #et0').boundingBox();
  const s0 = await state();
  report.enduranceBar = { box, max: s0.players[0].enduranceMax };
  if (!box || box.width < 30 || box.width > 85 || box.height < 4 || box.height > 8 || box.y < 0 || box.y + box.height > size.h) fail('endurance bar is not visible: ' + JSON.stringify(box));
  if (Math.abs(s0.players[0].enduranceMax - 1.0) > 0.05) fail('middle slider should give a standard endurance bar: ' + s0.players[0].enduranceMax);
}
let lastRallyEnd = null, regainedBetweenRallies = 0;

// --- helpers for real mouse aiming
let mx = size.w / 2, my = size.h - 30;
const moveTo = async (x, y) => { mx = x; my = y; await page.mouse.move(x, y, { steps: 5 }); };
let unexpectedPauses = 0;
const live = async () => {
  const s = await state();
  if (s.mode === 'paused') { unexpectedPauses++; await page.keyboard.press('Escape'); await sleep(350); }
  return s;
};

// --- 2. shots: hold left click, move the aim, release when the ball is in reach
const plans = [
  { name: 'drop', wx: 1.6, wz: 0, dy: 60, key: 'q', want: 'drop', surface: 'front' },
  { name: 'lob', wx: -1.6, wz: 0, dy: -260, key: 'e', want: 'lob', surface: 'front' },
  { name: 'drive off the right wall', wx: 3.2, wz: 2.2, dy: -20, key: null, want: 'drive', surface: 'right' },
  { name: 'drive off the left wall', wx: -3.2, wz: 2.2, dy: -20, key: null, want: 'drive', surface: 'left' },
];
const done = {};
let notHolding = 0;
const qteResults = [];
let livePath = 0;
let serves = 0, goodServes = 0, swings = 0, hits = 0, highAim = null, letCall = null, minEndurance = 1, snapped = false, faceLatch = null;
let t0 = Date.now();
while (Date.now() - t0 < 300000 && (plans.some((p) => !done[p.name]) || !letCall || highAim === null || !goodServes)) {
  const s = await live();
  if (s.phase === 'matchOver') break;
  if (s.players) minEndurance = Math.min(minEndurance, s.players[0].endurance);
  if (s.phase === 'live') livePath = Math.max(livePath, s.path);
  // nothing comes back between rallies
  if (s.phase === 'dead' || s.phase === 'preServe') { if (lastRallyEnd === null) lastRallyEnd = s.players[0].endurance; else regainedBetweenRallies = Math.max(regainedBetweenRallies, s.players[0].endurance - lastRallyEnd); } else lastRallyEnd = null;
  if (s.phase === 'interval') { await page.keyboard.press('Enter'); await sleep(300); continue; }
  if (s.phase === 'preServe' && s.server === 0 && s.players[0].toss < 0) {
    await sleep(700);
    await moveTo(size.w / 2, size.h - 30);
    await page.mouse.down();
    await sleep(60);
    const h0 = (await state()).aim;
    if (!h0.holding) { await page.mouse.up(); notHolding++; if (notHolding < 4) console.log('serve: not holding', JSON.stringify({ mode: (await state()).mode, screen: (await state()).screen, el: await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? e.tagName + '#' + e.id : null; }, [mx, my]) })); continue; }
    if (highAim === null) {
      // --- 3. the aim can go all the way up the wall, above the out line
      await moveTo(size.w / 2, 8);
      const top = (await state()).aim;
      highAim = top.point.y;
      if (!(highAim > 4.6)) fail('aim should reach above the front-wall line (4.57 m): ' + highAim);
      await snap('23-aim-above-out-line');
      await moveTo(size.w / 2, size.h - 30);
      await sleep(40);
    }
    // the timing bar runs while the button is held, and the whole flight of the serve is drawn
    {
      const q0 = await state();
      if (!q0.qte.active) fail('serve timing bar did not start with the left click');
      if (!(q0.path > 10)) fail('serve flight preview is not drawn: ' + q0.path);
      await sleep(120);
      const q1 = await state();
      if (q1.qte.pos === q0.qte.pos) fail('timing marker is not moving');
      if (!(await page.locator('#qte').isVisible())) fail('timing bar is not visible');
      // press Space when the marker is in the green (real key press)
      for (let k = 0; k < 400; k++) {
        const q = (await state()).qte;
        const mid = (q.zone[0] + q.zone[1]) / 2;
        if (Math.abs(q.pos - mid) < 0.03) break;
        await sleep(4);
      }
      await page.keyboard.press('Space');
      await sleep(40);
      const q2 = await state();
      if (!q2.qte.result) fail('Space did not stop the timing bar');
      if (q2.players[0].lunging) fail('Space on the timing bar must not lunge');
      qteResults.push(q2.qte.result);
      if (qteResults.length === 1) await snap('24b-serve-timing');
    }
    // a serve released without moving the aim sideways must be a good serve
    await moveTo(size.w / 2, size.h - 30 - (2.6 - (await state()).aim.h) / 0.0065);
    await snap('24-serve-aim');
    await page.mouse.up();
    serves++;
    await page.waitForFunction(() => window.__squash.state().phase !== 'preServe', null, { timeout: 3000 });
    for (let k = 0; k < 200; k++) { const q = await state(); if (q.phase !== 'live' || q.flags.bounces > 0 || q.lastHitter !== 0) { if (q.phase === 'live' || (q.lastDecision && !/fault|out|down|not up/i.test(q.lastDecision.call || ''))) goodServes++; else console.log('serve result', JSON.stringify(q.lastDecision)); break; } await sleep(15); }
    continue;
  }
  if (s.phase === 'live' && s.toPlay === 0) {
    const remaining = plans.filter((p) => !done[p.name]);
    if (!remaining.length && !letCall && s.flags.reachedFront && !s.inReach) {
      // --- 4. ask for a let with nobody in the way
      await page.keyboard.press('r');
      await sleep(120);
      const a = await state();
      if (a.phase !== 'dead') fail('R did not stop the rally');
      else letCall = `${a.lastDecision.call} (rule ${a.lastDecision.rule})`;
      continue;
    }
    if (!remaining.length && !letCall) { await sleep(10); continue; }
    const plan = remaining[0] ?? { name: 'rally drive', wx: (swings % 2 ? -2.6 : 2.6), wz: 0, dy: -25, key: null, want: 'drive', surface: 'front' };
    if (!s.aim.holding) {
      await moveTo(size.w / 2, size.h / 2);
      await page.mouse.down();
      await sleep(25);
      const a = await state();
      if (!a.aim.holding) { await page.mouse.up(); continue; }
      if (faceLatch === null) faceLatch = Math.abs(a.aim.yaw - a.players[0].face) < 0.25;
      // turn the aim from wherever the player was facing to the wall point we want
      const pl = a.players[0];
      let turn = Math.atan2(plan.wx - pl.x, pl.z - plan.wz) - a.aim.yaw;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      await moveTo(size.w / 2 + Math.max(-630, Math.min(630, turn / 0.0023)), size.h / 2 + plan.dy);
      if (plan.key) await page.keyboard.down(plan.key);
      const b = await state();
      if (plan.surface && b.aim.holding && Math.abs(turn / 0.0023) < 630) {
        if (b.aim.surface !== plan.surface) fail(`${plan.name}: aim should be on the ${plan.surface} wall, was on ${b.aim.surface}`);
        else if (!snapped && plan.surface !== 'front') { await snap('25-aim-side-wall'); snapped = true; }
      }
      if (plan.key === 'e' && b.aim.holding) await snap('26-aim-lob');
      // wait for the ball
      const w0 = Date.now();
      let fired = false;
      while (Date.now() - w0 < 4000) {
        const c = await state();
        if (c.phase !== 'live' || c.toPlay !== 0 || !c.aim.holding) break;
        if (c.canHit && c.inReach) {
          const before = c.shots;
          await page.mouse.up();
          swings++;
          fired = true;
          await sleep(330);
          const d = await state();
          if (d.lastHitter === 0 && (d.shots > before || d.phase !== 'live')) {
            hits++;
            if (d.lastHumanShot !== plan.want) fail(`${plan.name}: expected a ${plan.want}, got ${d.lastHumanShot}`);
            else if (plan.name !== 'rally drive') done[plan.name] = true;
          }
          break;
        }
        await sleep(8);
      }
      if (!fired) await page.mouse.up();
      if (plan.key) await page.keyboard.up(plan.key);
      await sleep(60);
      continue;
    }
  }
  await sleep(12);
}
for (const p of plans) if (!done[p.name]) fail('never completed: ' + p.name);
if (!letCall) fail('never got to test the let key');
if (faceLatch === false) fail('aim did not start from the direction the player was facing');
if (goodServes !== serves) fail(`only ${goodServes} of ${serves} default serves were good`);
if (!(minEndurance < 0.999)) fail('endurance never went down');
if (!(livePath > 5)) fail('no flight line during rallies');
report.qteResults = qteResults; report.livePath = livePath;
if (regainedBetweenRallies > 1e-6) fail('endurance came back between rallies: ' + regainedBetweenRallies);
report.regainedBetweenRallies = regainedBetweenRallies;
Object.assign(report, { serves, goodServes, swings, hits, shotsDone: Object.keys(done), highAim, letCall, minEndurance: +minEndurance.toFixed(3), faceLatch });

// --- 5. pause menu -> settings, turn auto-positioning off
await page.waitForFunction(() => ['preServe', 'live'].includes(window.__squash.state().phase), null, { timeout: 30000 });
await page.keyboard.press('Escape');
await sleep(350);
await page.click('#scr-pause button:has-text("Settings")');
await snap('27-settings');
await page.uncheck('#set-automove');
await page.click('#scr-settings button:has-text("Back")');
if ((await state()).screen !== 'pause') fail('Settings did not return to the pause menu');
await page.keyboard.press('Escape');
await sleep(350);
if ((await state()).mode !== 'playing') fail('Escape did not resume');

// --- 6. W/A/S/D sprint, Space shuffles (slower, flagged as shuffling)
await page.waitForFunction(() => window.__squash.state().phase === 'preServe', null, { timeout: 90000 });
await sleep(200);
const pos = async () => (await state()).players[0];
const run = async (key, ms = 380, withSpace = false) => {
  const a = await pos();
  if (withSpace) await page.keyboard.down('Shift');
  await page.keyboard.down(key);
  await sleep(ms);
  const m = await pos();
  await page.keyboard.up(key);
  if (withSpace) await page.keyboard.up('Shift');
  await sleep(160);
  const b = await pos();
  return { dx: +(b.x - a.x).toFixed(2), dz: +(b.z - a.z).toFixed(2), speed: +m.speed.toFixed(2), shuffling: m.shuffling };
};
const a = await run('a'); if (!(a.dx < -0.2)) fail('A should move left: ' + JSON.stringify(a));
const d = await run('d'); if (!(d.dx > 0.2)) fail('D should move right: ' + JSON.stringify(d));
const w = await run('w'); if (!(w.dz < -0.2)) fail('W should move towards the front wall: ' + JSON.stringify(w));
const sK = await run('s'); if (!(sK.dz > 0.2)) fail('S should move towards the back wall: ' + JSON.stringify(sK));
const sprint = await run('a', 500);
const shuffle = await run('d', 500, true);
if (!shuffle.shuffling) fail('Shift should put the player into a shuffle');
if (!(shuffle.speed < sprint.speed * 0.75)) fail(`shuffle should be slower than sprint: ${shuffle.speed} vs ${sprint.speed}`);
report.moves = { a, d, w, s: sK, sprint, shuffle };

// --- 7. Shift lunges to the ball when it is close enough; shuffle and lunge centre the aimpoint
let lunged = null, shuffleAim = null;
// a rail set-up: straight ahead of the player on the front wall, at the ball's height kept inside
// the band that makes a length drive (never into the tin, never up into the sky)
const centred = (a, st) => a.centred && a.surface === 'front' && Math.abs(a.point.x - st.players[0].x) < 0.03 && a.point.y >= 0.62 && a.point.y <= 3.01
  && (st.ball.y > 1.7 ? a.point.y >= 1.69 : a.point.y >= st.ball.y - 0.6);
t0 = Date.now();
while (Date.now() - t0 < 90000 && !lunged) {
  const s = await live();
  if (s.phase === 'matchOver') break;
  if (s.phase === 'interval') { await page.keyboard.press('Enter'); await sleep(300); continue; }
  if (s.phase === 'preServe' && s.server === 0 && s.players[0].toss < 0) {
    await sleep(600);
    await moveTo(size.w / 2, size.h / 2);
    await page.mouse.down(); await sleep(40); await moveTo(size.w / 2 + 30, size.h / 2 - 150); await page.mouse.up();
    await sleep(200);
    continue;
  }
  if (s.phase === 'live' && s.toPlay === 0 && s.flags.reachedFront) {
    if (!shuffleAim) {
      // aim somewhere else, then hold Space: the aimpoint jumps to the centre of the front wall
      await moveTo(size.w / 2, size.h / 2);
      await page.mouse.down(); await sleep(25);
      await moveTo(size.w / 2 + 200, size.h / 2 - 60);
      const before = (await state()).aim;
      await page.keyboard.down('Shift'); await sleep(120);
      const during = await state();
      await page.keyboard.up('Shift');
      await moveTo(size.w / 2 + 260, size.h / 2 - 60);
      const after = (await state()).aim;
      await page.mouse.up();
      if (before.holding && during.aim.holding) {
        const pl = during.players[0];
        const faceErr = Math.abs(pl.face);
        shuffleAim = { centredBefore: before.centred, centredDuring: centred(during.aim, during), aimPoint: during.aim.point, ballY: +during.ball.y.toFixed(2), playerX: +pl.x.toFixed(2), faceErr: +faceErr.toFixed(3), mouseTakesOver: after.holding ? !after.centred : null };
        if (before.centred) fail('aim should not start centred after moving the mouse');
        if (!shuffleAim.centredDuring) fail('Shift should line the aimpoint up for a rail: ' + JSON.stringify(during.aim));
        if (faceErr > 0.1) fail('Shift should turn the player to the front wall at once: ' + faceErr);
        if (shuffleAim.mouseTakesOver === false) fail('moving the mouse should take the aim off the centre again');
      }
      await sleep(300);
      continue;
    }
    const p = s.players[0];
    const dist = Math.hypot(s.ball.x - p.x, s.ball.z - p.z);
    if (dist < 2.2 && dist > 0.9) {
      const before = { x: p.x, z: p.z };
      await moveTo(size.w / 2, size.h / 2);
      await page.mouse.down(); await sleep(20);
      await moveTo(size.w / 2 + 150, size.h / 2);
      await page.keyboard.press('Space');
      await sleep(70);
      const b = await state();
      if (!(b.players[0].lunging || b.players[0].lungeBonus > 0)) await page.mouse.up();
      if (b.players[0].lunging || b.players[0].lungeBonus > 0) {
        await snap('28-lunge');
        await sleep(200);
        const c = await state();
        lunged = { moved: +Math.hypot(c.players[0].x - before.x, c.players[0].z - before.z).toFixed(2), bonus: +c.players[0].lungeBonus.toFixed(2), aimCentred: b.aim.holding ? centred(b.aim, b) : null };
        if (lunged.aimCentred === false) fail('a lunge should line the aimpoint up for a rail: ' + JSON.stringify(b.aim));
        await page.mouse.up();
      }
      await sleep(150);
      continue;
    }
  }
  await sleep(10);
}
if (!lunged) fail('Space never produced a lunge');
// (a lunge from a spot that is already right needs no movement, so only the bonus is required)
else if (!(lunged.bonus > 0)) fail('lunge gave no accuracy bonus: ' + JSON.stringify(lunged));
if (!shuffleAim) fail('never got to test the shuffle aim');
report.lunge = lunged;
report.shuffleAim = shuffleAim;
// --- 7b. lunge lock-on: Space down, Space up, and the ball is hit with no mouse button at all
let lockOn = null, lockTries = 0;
t0 = Date.now();
while (Date.now() - t0 < 120000 && !lockOn) {
  const s = await live();
  if (s.phase === 'matchOver') break;
  if (s.phase === 'interval') { await page.keyboard.press('Enter'); await sleep(300); continue; }
  if (s.phase === 'preServe' && s.server === 0 && s.players[0].toss < 0) { await sleep(500); await page.evaluate(() => { window.__squash.hold(); window.__squash.release(); }); await sleep(200); continue; }
  if (s.phase === 'live' && s.toPlay === 0 && s.flags.reachedFront && s.players[0].swingT < 0) {
    const p = s.players[0];
    const dist = Math.hypot(s.ball.x - p.x, s.ball.z - p.z);
    if (dist < 2.4) {
      const shots0 = s.shots;
      await page.keyboard.down('Space');
      await sleep(90);
      const mid = await state();
      await page.keyboard.up('Space');
      if (mid.lock.live) {
        lockTries++;
        if (mid.aim.holding) fail('the lock-on test must not be holding the mouse button');
        let hit = false;
        const t1 = Date.now();
        while (Date.now() - t1 < 1500 && !hit) {
          const n = await state();
          if (n.phase !== 'live') break;
          if (n.lastHitter === 0 && n.shots > shots0) hit = true;
          await sleep(8);
        }
        if (hit) lockOn = { tries: lockTries, shot: (await state()).lastHumanShot };
      }
      await sleep(200);
      continue;
    }
  }
  await sleep(10);
}
if (!lockOn) fail(`releasing Space after a lunge never hit the ball (${lockTries} lunges)`);
report.lockOn = lockOn;
// --- 8. the game carries straight on after an interval: no self-pause, mouse still captured
await page.evaluate(() => window.__squash.setTimeScale(10));
const waits = [20, 1000];
const intervals = [];
t0 = Date.now();
while (Date.now() - t0 < 150000 && intervals.length < waits.length) {
  const s = await live();
  // the earlier sections may have used the match up: play a fresh one
  if (s.phase === 'matchOver') { await page.evaluate(() => { window.__squash.start('medium', 5); window.__squash.setTimeScale(10); }); await sleep(400); continue; }
  if (s.phase === 'preServe' && s.server === 0 && s.players[0].toss < 0) { await page.evaluate(() => { window.__squash.hold(); window.__squash.release(); }); await sleep(120); continue; }
  if (s.phase === 'interval') {
    const reasonsBefore = s.pauseReasons.length;
    await sleep(waits[intervals.length]);
    await page.keyboard.press('Enter');
    await sleep(700);
    const n = await state();
    const r = { enterAfterMs: waits[intervals.length], mode: n.mode, screen: n.screen, pointerLocked: n.pointerLocked, newPauses: n.pauseReasons.length - reasonsBefore };
    intervals.push(r);
    if (n.mode !== 'playing' || n.screen !== null || r.newPauses) fail('game paused itself after the interval: ' + JSON.stringify(r));
    // an off-screen window (SQUASH_HIDDEN) never has focus, so it cannot capture the mouse
    if (!n.pointerLocked && !process.env.SQUASH_HIDDEN) fail('mouse not captured after the interval: ' + JSON.stringify(r));
    continue;
  }
  await sleep(30);
}
if (intervals.length < waits.length) fail('did not reach two intervals to test');
report.intervals = intervals;
await page.evaluate(() => window.__squash.setTimeScale(1));
// quick pause and resume must not leave the game paused either
await page.waitForFunction(() => ['preServe', 'live'].includes(window.__squash.state().phase) && window.__squash.state().mode === 'playing', null, { timeout: 30000 });
await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
await sleep(600);
{
  const n = await state();
  report.quickPauseResume = { mode: n.mode, pointerLocked: n.pointerLocked };
  if (n.mode !== 'playing') fail('Esc, Esc in quick succession left the game paused');
}
report.unexpectedPauses = unexpectedPauses;
report.pauseReasons = (await state()).pauseReasons;
report.score = [(await state()).games, (await state()).score];
report.pointerLocked = (await state()).pointerLocked;
report.hudEndurance = await page.evaluate(() => [document.getElementById('e0').style.width, document.getElementById('e1').style.width]);

console.log(JSON.stringify(report, null, 1));
console.log(errors.length ? 'CONTROLS FAILED\n' + errors.join('\n') : 'CONTROLS PASSED');
await app.close();
process.exit(errors.length ? 1 : 0);
