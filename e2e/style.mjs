// Captures screenshots of the player model and the cel-shaded look, in a hidden window.
// Usage: node e2e/style.mjs   (after npm run build)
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
const s0 = await state();
console.log('model:', s0.model);
console.log('modelInfo:', JSON.stringify(s0.modelInfo));
await page.evaluate(() => { window.__squash.set('voice', false); window.__squash.set('volume', 0); window.__squash.start('medium', 3); });
await sleep(900);
const t0 = (await state()).time;
await sleep(500);
console.log('sim advancing while hidden:', (await state()).time > t0);
await snap('40-style-preserve');

// close-ups of the human player from the front, the back and the racket side
const me = (await state()).players[0];
const cam = (dx, dy, dz) => page.evaluate(([x, y, z, px, pz]) => window.__squash.camera({ pos: [px + x, y, pz + z], look: [px, 0.95, pz] }), [dx, dy, dz, me.x, me.z]);
await cam(0.3, 1.3, -3.0); await sleep(200); await snap('41-model-front');
await cam(0.3, 1.5, 3.0); await sleep(200); await snap('42-model-back');
await cam(3.0, 1.3, -0.4); await sleep(200); await snap('43-model-right');
// racket held ready
await page.evaluate(() => window.__squash.hold());
await sleep(400);
await cam(1.6, 1.5, 2.6); await sleep(150); await snap('44-model-ready');
await page.evaluate(() => { window.__squash.release(); window.__squash.camera(null); });

// a rally at the match camera, both sides autoplayed
await page.evaluate(() => window.__squash.setAutoplay(true));
for (let i = 0; i < 6; i++) {
  await page.waitForFunction(() => window.__squash.state().phase === 'live', null, { timeout: 30000 });
  await sleep(450 + i * 310);
  await snap('45-style-rally-' + i);
}
// a close chase camera on a moving player
for (let i = 0; i < 3; i++) {
  await page.waitForFunction(() => window.__squash.state().phase === 'live', null, { timeout: 30000 });
  await sleep(700);
  const p = (await state()).players[0];
  await page.evaluate(([px, pz]) => window.__squash.camera({ pos: [px + 1.2, 1.6, pz + 3.2], look: [px, 1.0, pz] }), [p.x, p.z]);
  await sleep(60);
  await snap('46-style-close-' + i);
  await page.evaluate(() => window.__squash.camera(null));
}
// action poses up close: a swing, a sprint and a lunge by either player
const want = { swing: 0, sprint: 0, lunge: 0 };
const tEnd = Date.now() + 70000;
while (Date.now() < tEnd && (want.swing < 3 || want.sprint < 2 || want.lunge < 1)) {
  const s = await state();
  if (s.phase !== 'live') { await sleep(30); continue; }
  for (const i of [0, 1]) {
    const p = s.players[i];
    let kind = null;
    if (p.lunging && want.lunge < 2) kind = 'lunge';
    else if (p.swingT > 0.02 && p.swingT < 0.2 && want.swing < 3) kind = 'swing';
    else if (p.speed > 3.6 && want.sprint < 2) kind = 'sprint';
    if (!kind) continue;
    const side = want[kind] % 2 ? -1 : 1;
    await page.evaluate(([px, pz, sd]) => window.__squash.camera({ pos: [px + 1.5 * sd, 1.5, pz + 2.6], look: [px, 0.95, pz] }), [p.x, p.z, side]);
    await sleep(25);
    await snap(`47-pose-${kind}-${want[kind]++}`);
    await page.evaluate(() => window.__squash.camera(null));
    break;
  }
  await sleep(15);
}
console.log('poses captured:', JSON.stringify(want));
console.log('console errors/warnings:', JSON.stringify(errors, null, 1));
await app.close();
process.exit(errors.some((e) => !e.startsWith('warning')) ? 1 : 0);
