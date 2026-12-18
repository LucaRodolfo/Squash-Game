// Drives the real game with a simulated Xbox controller, in a hidden window.
// Usage: node e2e/gamepad.mjs   (after npm run build)
import { _electron as electron } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profile = path.join(root, 'e2e', '.profile-pad');
fs.rmSync(profile, { recursive: true, force: true });
const app = await electron.launch({ args: ['.', '--user-data-dir=' + profile], cwd: root, env: { ...process.env, SQUASH_WINDOWED: '1', SQUASH_HIDDEN: '1' } });
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push('error: ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
const state = () => page.evaluate(() => window.__squash.state());
const sleep = (ms) => page.waitForTimeout(ms);
let failed = 0;
const check = (name, ok, extra = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!ok) failed++; };

await page.waitForFunction(() => window.__squash && window.__squash.ready, null, { timeout: 20000 });
await page.evaluate(() => {
  window.__squash.set('voice', false); window.__squash.set('volume', 0);
  window.__rumbles = [];
  const pad = { connected: true, mapping: 'standard', id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)',
    vibrationActuator: { playEffect: (type, params) => { window.__rumbles.push({ type, ...params }); return Promise.resolve('complete'); } }, buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), axes: [0, 0, 0, 0] };
  window.__pad = pad;
  navigator.getGamepads = () => [pad];
});
const BTN = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, view: 8, menu: 9, up: 12, down: 13, left: 14, right: 15 };
const down = (b) => page.evaluate((i) => { window.__pad.buttons[i] = { pressed: true, value: 1 }; }, BTN[b]);
const up = (b) => page.evaluate((i) => { window.__pad.buttons[i] = { pressed: false, value: 0 }; }, BTN[b]);
const tap = async (b) => { await down(b); await sleep(90); await up(b); await sleep(90); };
const axes = (a) => page.evaluate((v) => { window.__pad.axes = v; }, a);
const focus = () => page.evaluate(() => { const e = document.querySelector('.padfocus'); return e ? e.textContent.trim() : null; });

// ---- menus
await page.waitForSelector('#loading', { state: 'detached' });
check('game opens on title', (await state()).screen === 'title');
await tap('down');
let s = await state();
check('first touch switches prompts to the controller', s.padMode === true);
const toast = await page.evaluate(() => { const t = document.getElementById('toast'); return t.classList.contains('on') ? t.textContent : null; });
check('a toast says the controller connected', toast === 'Controller connected', String(toast));
check('first touch only highlights', s.screen === 'menu' && (await focus()) === 'Play vs AI', String(await focus()));
await tap('down'); await tap('down');
check('D-pad moves the highlight', (await focus()) === 'How to play', String(await focus()));
await tap('up'); await tap('up');
await tap('a');
check('A opens the setup screen', (await state()).screen === 'setup');
check('setup highlights Start match', (await focus()) === 'Start match', String(await focus()));
await tap('b');
check('B goes back', (await state()).screen === 'menu');
// a slider moves with left/right
await tap('down'); await tap('down'); await tap('down'); await tap('a');
check('A opens settings', (await state()).screen === 'settings');
const sliderMoved = await page.evaluate(async () => {
  const e = document.getElementById('set-sens');
  return e.value;
});
for (let i = 0; i < 12 && !(await page.evaluate(() => document.querySelector('.padfocus')?.id === 'set-sens')); i++) await tap('down');
await tap('right');
s = await state();
check('left/right changes a slider and saves it', s.settings.sensitivity > Number(sliderMoved), `${sliderMoved} -> ${s.settings.sensitivity}`);
await tap('left');
await tap('b');
check('back on Play vs AI', (await focus()) === 'Play vs AI', String(await focus()));
await tap('a'); await tap('a');
s = await state();
check('A starts the match', s.mode === 'playing' && s.screen === null, `${s.mode}/${s.screen}`);
check('starting with A did not lunge', s.lock.wantLunge === false && !s.players[0].lunging);
check('no pause from a refused pointer lock', s.pauseReasons.length === 0, s.pauseReasons.join(','));

// ---- pause
await tap('menu');
check('Menu pauses', (await state()).mode === 'paused');
await tap('menu');
check('Menu resumes', (await state()).mode === 'playing');

// ---- movement
await sleep(300);
const before = (await state()).players[0];
await axes([1, 0, 0, 0]); await sleep(350);
let mid = (await state()).players[0];
check('left stick moves the player', mid.x > before.x + 0.05 || mid.speed > 0.5, `x ${before.x.toFixed(2)} -> ${mid.x.toFixed(2)}`);
await axes([0, 0, 0, 0]);
await down('rt'); await sleep(200);
check('RT shuffles', (await state()).players[0].shuffling === true);
await up('rt'); await sleep(100);

// ---- serve, if it is ours: hold LT, steer, A on the bar, X held = short serve
s = await state();
if (s.phase === 'preServe' && s.server === 0) {
  await down('lt'); await sleep(120);
  s = await state();
  check('LT readies the racket', s.aim.holding === true && s.qte.active === true);
  const y0 = s.aim.yaw, h0 = s.aim.h;
  await axes([0, 0, 0.9, -0.9]); await sleep(300);
  await axes([0, 0, 0, 0]); await sleep(120);
  s = await state();
  check('right stick steers the aim', s.aim.yaw > y0 + 0.1 && s.aim.h > h0 + 0.2, `yaw ${y0.toFixed(2)} -> ${s.aim.yaw.toFixed(2)}, h ${h0.toFixed(2)} -> ${s.aim.h.toFixed(2)}`);
  const y1 = s.aim.yaw;
  await sleep(200);
  check('aim stays put when the stick is released', (await state()).aim.yaw === y1);
  await tap('a');
  s = await state();
  check('A stops the serve timing bar', s.qte.result !== null, String(s.qte.result));
  check('A on the bar does not lunge', !s.players[0].lunging);
  await down('x'); await sleep(90);
  await up('lt'); await sleep(250);
  await up('x');
  s = await state();
  check('releasing LT swings', s.aim.holding === false && s.phase !== 'preServe', s.phase);
  check('the serve was struck', s.lastHumanShot === 'serve', String(s.lastHumanShot));
} else {
  await page.evaluate(() => window.__squash.set('aimMode', 'precision'));
  // the opponent serves: LT still readies the racket once the ball is live
  await page.waitForFunction(() => window.__squash.state().phase === 'live', null, { timeout: 15000 });
  await down('lt'); await sleep(120);
  s = await state();
  check('LT readies the racket', s.aim.holding === true);
  const y0 = s.aim.yaw;
  await axes([0, 0, 0.9, 0]); await sleep(250); await axes([0, 0, 0, 0]);
  check('right stick steers the aim', (await state()).aim.yaw > y0 + 0.1);
  await up('lt'); await sleep(100);
  check('releasing LT lets go', (await state()).aim.holding === false);
}

// ---- X and B choose the shot while LT is held (shown in the hint during a rally)
await page.waitForFunction(() => window.__squash.state().phase === 'live' && window.__squash.state().screen === null, null, { timeout: 30000 });
await page.evaluate(() => { window.__squash.setTimeScale(0.05); window.__squash.set('aimMode', 'swipe'); });
const ring = () => page.evaluate(() => {
  const r = document.getElementById('swipe-ring');
  return r.classList.contains('hidden') ? null : r.dataset.lane + '/' + r.dataset.shot;
});
await down('lt'); await sleep(100);
check('LT starts a straight drive', await ring() === '0/drive');
for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) {
  if (!x && !y) continue;
  await axes([0, 0, x, y]); await sleep(100);
  await axes([0, 0, 0.21, 0]); await sleep(80);
  const expected = x + '/' + ['lob', 'drive', 'drop'][y + 1];
  check('right stick remembers ' + expected, await ring() === expected);
}
await axes([0, 0, 0, 0]); await up('lt'); await sleep(100);
check('release clears the ring', await ring() === null && !(await state()).aim.holding);
await page.evaluate(() => { window.__squash.setTimeScale(1); window.__squash.set('aimMode', 'precision'); });
const hint = () => page.evaluate(() => document.getElementById('hint').textContent.trim());
await down('lt'); await down('x'); await sleep(150);
let hs = await state();
if (hs.phase === 'live') check('LT + X is a drop', (await hint()) === 'Drop', await hint());
await up('x'); await down('b'); await sleep(150);
hs = await state();
if (hs.phase === 'live' && hs.aim.holding) check('LT + B is a lob', (await hint()) === 'Lob', await hint());
await up('b'); await up('lt'); await sleep(100);

// ---- a PlayStation pad: same buttons, its own names on screen
await page.evaluate(() => { window.__pad.id = 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'; });
await sleep(120);
const legend = await page.evaluate(() => document.getElementById('legend').textContent);
check('PlayStation pad shows its own button names', (await state()).padType === 'ps' && legend.includes('Hold L2') && legend.includes('R2 shuffle') && legend.includes('✕') && !legend.includes('LT'), legend);
await page.screenshot({ path: path.join(root, 'e2e', 'shots', '64-ps-hud.png') });

// ---- A lunges
await page.waitForFunction(() => window.__squash.state().phase === 'live' && window.__squash.state().screen === null, null, { timeout: 30000 });
await down('a'); await sleep(60);
hs = await state();
if (hs.phase === 'live') check('A asks for a lunge', hs.lock.wantLunge === true || hs.lock.live === true || hs.players[0].lunging === true, JSON.stringify(hs.lock));
await up('a'); await sleep(100);

// ---- screenshots of the controller prompts
const shots = path.join(root, 'e2e', 'shots');
fs.mkdirSync(shots, { recursive: true });
await page.screenshot({ path: path.join(shots, '60-pad-hud.png') });
await tap('menu');
await page.screenshot({ path: path.join(shots, '61-pad-pause.png') });
await tap('down'); await tap('down'); await tap('down'); await tap('a'); // Main menu
await tap('down'); await tap('down'); await tap('a'); // How to play
await page.screenshot({ path: path.join(shots, '62-pad-howto.png') });
for (let i = 0; i < 6; i++) await tap('down');
const scrolled = await page.evaluate(() => document.querySelector('.screen:not(.hidden) .panel').scrollTop);
check('D-pad scrolls How to play', scrolled > 100, String(scrolled));
await page.screenshot({ path: path.join(shots, '63-pad-howto-scrolled.png') });
await tap('b'); await tap('a'); await tap('a'); // back, setup, start a new match
await sleep(300);

// ---- vibration on racket contact: serve with LT until we are the server
for (let i = 0; i < 12; i++) {
  await page.evaluate(() => window.__squash.start('medium', 3));
  await sleep(250);
  if ((await state()).server === 0) break;
}
s = await state();
if (s.server === 0) {
  await page.evaluate(() => { window.__rumbles.length = 0; });
  await sleep(1200);
  await down('lt'); await sleep(250);
  console.log('     before serve:', JSON.stringify({ phase: (await state()).phase, holding: (await state()).aim.holding, mode: (await state()).mode, screen: (await state()).screen, pad: (await state()).padMode }));
  await up('lt');
  await page.waitForFunction(() => window.__squash.state().lastHumanShot === 'serve', null, { timeout: 8000 }).catch(() => undefined);
  const rumbles = await page.evaluate(() => window.__rumbles);
  s = await state();
  check('the serve makes the controller buzz', rumbles.length === 1 && rumbles[0].type === 'dual-rumble' && rumbles[0].weakMagnitude > 0.15 && rumbles[0].weakMagnitude <= 0.6 && rumbles[0].duration <= 120, JSON.stringify(rumbles));
  check('buzz strength follows the shot', s.lastRumble > 0 && s.lastRumble <= 1, String(s.lastRumble));
  // a pad with no vibration must not cause errors
  await page.evaluate(() => { delete window.__pad.vibrationActuator; });
} else {
  check('got to serve for the vibration check', false);
}
await page.waitForFunction(() => ['live', 'preServe'].includes(window.__squash.state().phase) && window.__squash.state().screen === null, null, { timeout: 30000 });
await tap('rt'); // keep the pad the device in use

// ---- unplugging
await page.waitForFunction(() => ['live', 'preServe'].includes(window.__squash.state().phase) && window.__squash.state().screen === null, null, { timeout: 20000 });
await page.evaluate(() => { navigator.getGamepads = () => [null]; });
await sleep(200);
s = await state();
check('unplugging pauses and switches the prompts back', s.mode === 'paused' && s.padMode === false, `${s.mode} ${s.pauseReasons.join(',')}`);

check('no page errors', errors.length === 0, errors.join(' | '));
await app.close();
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
