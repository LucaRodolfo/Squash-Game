// Screenshots of the racket arm: standing ready pose, racket taken back, and the overhead serve.
// Runs in an off-screen window. Usage: node e2e/pose.mjs   (after npm run build)
import { _electron as electron } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'e2e', 'shots');
fs.mkdirSync(shots, { recursive: true });
const female = process.argv.includes('--female');
const profile = path.join(root, 'e2e', '.profile-pose');
const app = await electron.launch({ args: ['.', '--user-data-dir=' + profile], cwd: root, env: { ...process.env, SQUASH_WINDOWED: '1', SQUASH_HIDDEN: '1' } });
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
const snap = (name) => page.screenshot({ path: path.join(shots, name + (female ? '-female' : '') + '.png') });
const state = () => page.evaluate(() => window.__squash.state());
const sleep = (ms) => page.waitForTimeout(ms);

await page.waitForFunction(() => window.__squash && window.__squash.ready, null, { timeout: 20000 });
await page.waitForFunction(() => window.__squash.state().model !== 'loading', null, { timeout: 20000 });
await page.evaluate(female => {
  const game = window.__squash;
  game.set('courtIntro', false);
  game.set('voice', false);
  game.set('volume', 0);
  game.set('female', female);
  game.start('medium', 3, 0);
}, female);
await sleep(1200);
// Keep the close-up camera inside the court and face the string bed.
if ((await state()).serveBox === 'R') {
  await page.keyboard.press('Tab');
  await page.waitForFunction(() => window.__squash.state().serveBox === 'L');
}
const s = await state();
// make sure the human is the one standing still to be looked at
const me = s.players[0];
const cam = (dx, dy, dz, ly = 1.15) => page.evaluate(([x, y, z, px, pz, l]) => window.__squash.camera({ pos: [px + x, y, pz + z], look: [px, l, pz] }), [dx, dy, dz, me.x, me.z, ly]);
await snap('59-pose-match-camera');
// Keep the score strip and announcements out of the equipment close-up.
const clean = await page.addStyleTag({ content: '#hud { visibility: hidden; }' });
await cam(-0.7, 1.55, -1.82, 1.46);
await sleep(200);
await snap('racket-closeup');
await clean.evaluate(node => node.remove());
await cam(0.2, 1.4, -2.2); await sleep(250); await snap('60-pose-ready-front');
await cam(0.85, 1.4, -1.5); await sleep(200); await snap('61-pose-ready-right');
await cam(-2.2, 1.4, -0.3); await sleep(200); await snap('62-pose-ready-left');
await cam(0.4, 1.6, 2.3); await sleep(200); await snap('63-pose-ready-back');
if (s.server === 0 && s.phase === 'preServe') {
  await page.evaluate(() => window.__squash.hold());
  await sleep(450);
  await cam(-1.2, 1.5, -2.2); await sleep(150); await snap('64-pose-aiming');
  // the serve, slowed right down so the overhead swing can be caught
  await page.evaluate(() => window.__squash.setTimeScale(0.116));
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
