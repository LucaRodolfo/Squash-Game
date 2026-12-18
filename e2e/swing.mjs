// Freezes the game at the moment of a swing and photographs the human player from the front
// and from the racket side, plus a calm close-up of the opponent. Runs off-screen.
// Usage: node e2e/swing.mjs   (after npm run build)
import { _electron as electron } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'e2e', 'shots');
const profile = path.join(root, 'e2e', '.profile');
fs.rmSync(profile, { recursive: true, force: true });
const app = await electron.launch({ args: ['.', '--user-data-dir=' + profile], cwd: root, env: { ...process.env, SQUASH_WINDOWED: '1', SQUASH_HIDDEN: '1' } });
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
const snap = (name) => page.screenshot({ path: path.join(shots, name + '.png') });
const state = () => page.evaluate(() => window.__squash.state());
const sleep = (ms) => page.waitForTimeout(ms);
const camAt = (p, dx, dy, dz) => page.evaluate(([px, pz, x, y, z]) => window.__squash.camera({ pos: [px + x, y, pz + z], look: [px, 1.0, pz] }), [p.x, p.z, dx, dy, dz]);

await page.waitForFunction(() => window.__squash && window.__squash.ready && window.__squash.state().model !== 'loading', null, { timeout: 20000 });
await page.evaluate(() => { window.__squash.set('voice', false); window.__squash.set('volume', 0); window.__squash.set('autoMove', true); window.__squash.start('easy', 5); });
await sleep(1200);

// calm close-up of the opponent in the red kit
{
  const s = await state();
  await camAt(s.players[1], 0.4, 1.4, -2.6); await sleep(150); await snap('48-opponent-front');
  await camAt(s.players[1], 0.4, 1.5, 2.6); await sleep(150); await snap('48-opponent-back');
  await page.evaluate(() => window.__squash.camera(null));
}

let taken = 0;
const sides = [];
const tEnd = Date.now() + 120000;
while (Date.now() < tEnd && taken < 4) {
  const s = await state();
  if (s.phase === 'interval') { await page.evaluate(() => window.__squash.input({ skip: true })); await sleep(200); continue; }
  if (s.phase === 'preServe' && s.server === 0) { await sleep(500); await page.evaluate(() => { window.__squash.hold(); window.__squash.release(); }); await sleep(200); continue; }
  if (s.phase === 'live' && s.toPlay === 0 && s.canHit && s.inReach && s.players[0].swingT < 0) {
    await page.evaluate(() => { window.__squash.hold(); window.__squash.release(); });
    // wait for the swing to reach contact, then stop time
    for (let k = 0; k < 60; k++) {
      const q = await state();
      if (q.players[0].swingT >= 0.075) break;
      await sleep(4);
    }
    await page.evaluate(() => window.__squash.setTimeScale(0));
    await sleep(120);
    const q = await state();
    const p = q.players[0];
    // which side of the player is the ball on, as they face?
    const right = (q.ball.x - p.x) * Math.cos(p.face) + (q.ball.z - p.z) * Math.sin(p.face);
    const kind = right >= 0 ? 'forehand' : 'backhand';
    sides.push(`${kind} swingT=${p.swingT.toFixed(3)}`);
    const f = { x: Math.sin(p.face), z: -Math.cos(p.face) }; // the way the player faces
    const r = { x: Math.cos(p.face), z: Math.sin(p.face) }; // their right
    await camAt(p, f.x * 2.8, 1.4, f.z * 2.8); await sleep(120); await snap(`49-swing-${taken}-${kind}-front`);
    await camAt(p, r.x * 2.8, 1.4, r.z * 2.8); await sleep(120); await snap(`49-swing-${taken}-${kind}-racketside`);
    await camAt(p, -f.x * 2.4 + r.x * 1.4, 1.7, -f.z * 2.4 + r.z * 1.4); await sleep(120); await snap(`49-swing-${taken}-${kind}-behind`);
    await page.evaluate(() => { window.__squash.camera(null); window.__squash.setTimeScale(1); });
    taken++;
    await sleep(500);
    continue;
  }
  await sleep(8);
}
console.log('swings captured:', JSON.stringify(sides));
console.log('errors:', JSON.stringify(errors));
await app.close();
process.exit(errors.length ? 1 : 0);
