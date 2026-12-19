// Checks the game as a web page: serves dist over http and opens it in a real browser with no
// window (headless Edge, or Playwright's Chromium if Edge is missing).
// Usage: node e2e/web.mjs   (after npm run build)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'e2e', 'shots');
fs.mkdirSync(shots, { recursive: true });
const PORT = 4819;
const url = `http://127.0.0.1:${PORT}/`;

const server = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
let browser;
let failed = 0;
const check = (name, ok, extra = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!ok) failed++; };
const note = (name, extra) => console.log('NOTE ' + name + '  ' + extra);

try {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(url)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  // the strict rule real browsers apply: no sound until the page has had a click or a key press
  const args = ['--autoplay-policy=document-user-activation-required'];
  try { browser = await chromium.launch({ channel: 'msedge', headless: true, args }); }
  catch { browser = await chromium.launch({ headless: true, args }); }
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
  const errors = [];
  const badRequests = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
  const streamed = new WeakSet();
  page.on('response', response => {
    if (response.status() === 206 && response.headers()['content-type']?.startsWith('audio/mpeg'))
      streamed.add(response.request());
  });
  page.on('requestfailed', r => {
    const message = r.failure()?.errorText ?? '';
    // Reloading the page below can cancel a successful, still-streaming MP3 range.
    if (message === 'net::ERR_ABORTED' && streamed.has(r)) return;
    badRequests.push(r.url() + ' ' + message);
  });
  page.on('response', (r) => { if (r.status() >= 400) badRequests.push(r.url() + ' ' + r.status()); });
  const state = () => page.evaluate(() => window.__squash.state());
  const sleep = (ms) => page.waitForTimeout(ms);

  // This headless browser lets sound start without a click, unlike a normal browser tab. Stand in
  // for the normal rule: the audio context stays suspended until the page has had a click or a key.
  await page.addInitScript(() => {
    const Real = window.AudioContext;
    let ok = false;
    const allow = () => { ok = true; };
    window.addEventListener('mousedown', allow, true);
    window.addEventListener('keydown', allow, true);
    window.AudioContext = class extends Real {
      get state() { return ok ? super.state : 'suspended'; }
      resume() { return ok ? super.resume() : Promise.resolve(); }
    };
  });
  // slow the model down so the loading screen can be seen working
  await page.route('**/*.glb', async (route) => { await new Promise((r) => setTimeout(r, 900)); await route.continue(); });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  check('loading screen shows first', await page.evaluate(() => !!document.getElementById('loading')));
  await page.waitForFunction(() => window.__squash && window.__squash.ready, null, { timeout: 20000 });
  const early = await page.evaluate(() => { const l = document.getElementById('loading'); return l ? { width: l.querySelector('.bar i').style.width, label: l.querySelector('.label').textContent } : null; });
  check('progress bar has moved while the model downloads', !!early && parseInt(early.width) >= 12, JSON.stringify(early));
  await page.screenshot({ path: path.join(shots, '70-web-loading.png') });
  await page.waitForFunction(() => window.__squash.state().model !== 'loading', null, { timeout: 30000 });
  let s = await state();
  check('player model loads over http', s.model === 'ready', s.model);
  await page.waitForFunction(() => !document.getElementById('loading'), null, { timeout: 5000 });
  check('loading screen goes away', true);

  check('no Quit button on the web', (await page.locator('[data-act="quit"]').count()) === 0);
  check('fullscreen setting starts off', s.settings.fullscreen === false);
  check('every asset path is relative', await page.evaluate(() => [...document.querySelectorAll('script[src],link[href]')].every((e) => { const v = e.getAttribute('src') ?? e.getAttribute('href'); return v.startsWith('./') || v.startsWith('data:'); })));
  check('title comes before the menu', (await state()).screen === 'title');
  check('title shows the current version', await page.textContent('#version') === 'Version: ' + JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version + ' — Audio & Visuals Update');
  const checkVersion = async () => {
    const label = await page.locator('#version').boundingBox();
    const start = await page.locator('#scr-title button').boundingBox();
    const gap = start.y - label.y - label.height;
    check('version sits above start at ' + page.viewportSize().width, gap >= 0 && gap <= 18 &&
      Math.abs(label.x + label.width / 2 - start.x - start.width / 2) < 2);
  };
  await checkVersion();
  await page.screenshot({ path: path.join(shots, 'title-900.png') });
  await page.setViewportSize({ width: 1440, height: 810 });
  await page.waitForTimeout(250);
  await checkVersion();
  await page.screenshot({ path: path.join(shots, 'title-1440.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  await checkVersion();
  await page.screenshot({ path: path.join(shots, 'title-390.png') });
  await page.setViewportSize({ width: 900, height: 600 });
  await page.keyboard.press('Enter');
  check('start key only opens the menu', (await state()).screen === 'menu');
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(shots, '71-web-menu-900.png') });
  for (const [width, height] of [[1440, 810], [390, 844], [900, 600]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
    check('menu fits ' + width, await page.locator('#scr-menu').evaluate(e => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight));
    await page.screenshot({ path: path.join(shots, 'menu-' + width + '.png') });
  }

  // ---- sound: locked until a real click or key press
  await page.reload();
  await page.waitForFunction(() => window.__squash?.ready && !document.getElementById('loading'));
  await page.evaluate(() => {
    const pad = { connected: true, mapping: 'standard', id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)', buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), axes: [0, 0, 0, 0] };
    window.__pad = pad;
    navigator.getGamepads = () => [pad];
  });
  const padTap = async (i) => { await page.evaluate((n) => { window.__pad.buttons[n] = { pressed: true, value: 1 }; }, i); await sleep(90); await page.evaluate((n) => { window.__pad.buttons[n] = { pressed: false, value: 0 }; }, i); await sleep(90); };
  await padTap(13);
  s = await state();
  check('controller wakes up and takes over', s.padMode === true);
  check('first controller press opens the menu', s.screen === 'menu');
  await sleep(3400);
  s = await state();
  const toast = await page.evaluate(() => document.getElementById('toast').textContent);
  check('a controller press alone does not start sound, and the player is told', s.soundRunning === false && /click or press any key/i.test(toast), `running=${s.soundRunning}, toast="${toast}"`);
  await page.mouse.click(450, 20);
  await sleep(200);
  s = await state();
  check('sound is running after a click', s.soundRunning === true);
  await page.evaluate(() => window.__squash.set('courtIntro', false));
  await page.click('#scr-menu [data-go="setup"]');
  await page.click('#scr-setup [data-character="female"]');
  check('female character selected', (await state()).settings.female === true);
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(shots, 'setup-900.png') });
  await page.click('#scr-setup [data-go="menu"]');
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(shots, 'female-menu.png') });

  // ---- play, at two window sizes
  await page.evaluate(() => { window.__squash.set('voice', false); window.__squash.set('volume', 0); window.__squash.start('medium', 3); });
  await sleep(1200);
  s = await state();
  check('a match starts', s.mode === 'playing' && s.screen === null, `${s.mode}/${s.screen}`);
  const t0 = s.time;
  await sleep(500);
  check('the game is running', (await state()).time > t0);
  const fit = () => page.evaluate(() => { const c = document.getElementById('game'); const r = c.getBoundingClientRect(); return { w: r.width, h: r.height, iw: innerWidth, ih: innerHeight, bw: c.width, bh: c.height, dpr: devicePixelRatio, rs: window.__squash.renderInfo().resScale, sx: document.documentElement.scrollWidth, sy: document.documentElement.scrollHeight }; });
  let f = await fit();
  check('canvas fills a 900x600 window', f.w === 900 && f.h === 600 && Math.abs(f.bw - 900 * Math.min(f.dpr, 2) * f.rs) <= 1 && f.sx <= 900 && f.sy <= 600, JSON.stringify(f));
  await page.screenshot({ path: path.join(shots, '72-web-play-900.png') });
  // the longest prompt line: PlayStation names, in a small window
  await page.evaluate(() => { window.__pad.id = 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'; });
  await padTap(6);
  await page.screenshot({ path: path.join(shots, '74-web-play-900-ps.png') });
  await page.setViewportSize({ width: 1100, height: 650 });
  await sleep(200);
  await page.screenshot({ path: path.join(shots, '75-web-play-1100-ps.png') });
  await page.mouse.click(550, 300);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await sleep(300);
  f = await fit();
  check('canvas follows the window to 1920x1080', f.w === 1920 && f.h === 1080 && Math.abs(f.bw - 1920 * Math.min(f.dpr, 2) * f.rs) <= 1, JSON.stringify(f));
  await page.screenshot({ path: path.join(shots, '73-web-play-1920.png') });
  await page.setViewportSize({ width: 1280, height: 720 });

  // ---- fullscreen from the keyboard
  if ((await state()).mode !== 'playing') await page.evaluate(() => window.__squash.start('medium', 3));
  const pausesBefore = (await state()).pauseReasons.length;
  await page.keyboard.press('KeyF');
  await sleep(500);
  s = await state();
  check('going fullscreen does not pause the game', s.pauseReasons.length === pausesBefore && s.mode === 'playing', s.pauseReasons.join(','));
  const fs1 = await page.evaluate(() => !!document.fullscreenElement);
  check('F goes fullscreen and the setting follows', fs1 === s.settings.fullscreen, `fullscreen=${fs1} setting=${s.settings.fullscreen}`);
  note('fullscreen in this headless browser', String(fs1));
  await page.keyboard.press('KeyF');
  await sleep(400);
  check('F leaves fullscreen again', (await page.evaluate(() => !!document.fullscreenElement)) === false && (await state()).settings.fullscreen === false);

  // ---- losing focus pauses
  if ((await state()).mode !== 'playing') await page.evaluate(() => window.__squash.start('medium', 3));
  await sleep(200);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await sleep(100);
  check('losing focus pauses the rally', (await state()).mode === 'paused');

  check('no failed or missing files', badRequests.length === 0, badRequests.join(' | '));
  check('no console errors (including content-security-policy)', errors.length === 0, errors.join(' | '));
} finally {
  if (browser) await browser.close().catch(() => undefined);
  server.kill();
}
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
