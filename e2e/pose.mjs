// Screenshots of the racket arm: standing ready pose, racket taken back, and the overhead serve.
// Runs in an off-screen window. Usage: node e2e/pose.mjs   (after npm run build)
import { _electron as electron } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'e2e', 'shots');
fs.mkdirSync(shots, { recursive: true });
const profile = path.join(root, 'e2e', '.profile');
fs.rmSync(profile, { recursive: true, force: true });
const app = await electron.launch({ args: ['.', '--user-data-dir=' + profile], cwd: root, env: { ...process.env, SQUASH_WINDOWED: '1', SQUASH_HIDDEN: '1' } });
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
const snap = (name) => page.screenshot({ path: path.join(shots, name + '.png') });
const state = () => page.evaluate(() => window.__squash.state());
const sleep = (ms) => page.waitForTimeout(ms);

await page.waitForFunction(() => window.__squash && window.__squash.ready, null, { timeout: 20000 });
await page.waitForFunction(() => window.__squash.state().model !== 'loading', null, { timeout: 20000 });
await page.evaluate(() => { window.__squash.set('voice', false); window.__squash.set('volume', 0); window.__squash.start('medium', 3); });
await sleep(1200);
let s = await state();
// the first server is decided by a spin: start again until it is the human
for (let i = 0; i < 12 && s.server !== 0; i++) { await page.evaluate(() => window.__squash.start('medium', 3)); await sleep(1200); s = await state(); }
// make sure the human is the one standing still to be looked at
const me = s.players[0];
const cam = (dx, dy, dz, ly = 1.15) => page.evaluate(([x, y, z, px, pz, l]) => window.__squash.camera({ pos: [px + x, y, pz + z], look: [px, l, pz] }), [dx, dy, dz, me.x, me.z, ly]);
await snap('59-pose-match-camera');
await cam(0.2, 1.4, -2.2); await sleep(250); await snap('60-pose-ready-front');
await cam(0.85, 1.4, -1.5); await sleep(200); await snap('61-pose-ready-right');
await cam(-2.2, 1.4, -0.3); await sleep(200); await snap('62-pose-ready-left');
await cam(0.4, 1.6, 2.3); await sleep(200); await snap('63-pose-ready-back');
if (s.server === 0 && s.phase === 'preServe') {
  await page.evaluate(() => window.__squash.hold());
  await sleep(450);
  await cam(-1.2, 1.5, -2.2); await sleep(150); await snap('64-pose-aiming');
  // the serve, slowed right down so the overhead swing can be caught
  await page.evaluate(() => window.__squash.setTimeScale(0.04));
  await cam(-1.6, 1.8, -2.4, 1.6);
  await page.evaluate(() => window.__squash.release());
  for (let i = 0; i < 5; i++) { await sleep(i === 0 ? 120 : 900); const n = await state(); console.log('serve frame', i, 'swingT', n.players[0].swingT.toFixed(3), 'ball y', n.ball.y.toFixed(2)); await snap('65-pose-serve-' + i); }
  await page.evaluate(() => window.__squash.setTimeScale(1));
} else console.log('human was not serving: no serve frames');
await page.evaluate(() => window.__squash.camera(null));
await sleep(600);
await snap('66-serve-flight');
console.log('errors:', JSON.stringify(errors));
await app.close();
fs.rmSync(profile, { recursive: true, force: true });
