// End-to-end test: plays a complete match through the real Electron window.
// The human side is autoplayed and time is accelerated. Checks menus, pause, the
// interval between games, the match-over screen, legal scores and console errors.
// Usage: npm run e2e   (after npm run build)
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
const snap = (name) => page.screenshot({ path: path.join(shots, name + '.png') });
const state = () => page.evaluate(() => window.__squash.state());

await page.waitForFunction(() => window.__squash && window.__squash.ready, null, { timeout: 20000 });
await page.waitForTimeout(500);

// menus
await page.waitForSelector('#loading', { state: 'detached' });
if ((await state()).screen !== 'title' || await page.locator('#bagel-zero').textContent()) fail('3D title failed to load');
await snap('09-title');
await page.click('#scr-title button');
if ((await state()).screen !== 'menu') fail('Start did not open the main menu');
await page.click('text=How to play');
await page.waitForTimeout(150);
await snap('10-howto');
await page.click('#scr-howto button:has-text("Back")');
await page.click('#scr-menu button:has-text("Settings")');
await page.waitForTimeout(150);
await snap('11-settings');
await page.click('#scr-settings button:has-text("Back")');
if ((await state()).screen !== 'menu') fail('Back did not return to the main menu');

// start a best-of-3 against the medium opponent
await page.click('text=Play vs AI');
await page.click('[data-diff="medium"]');
await page.click('text=Best of 3');
await page.click('text=Start match');
await page.waitForTimeout(300);
let s = await state();
if (s.phase !== 'preServe') fail('match did not start in the pre-serve phase: ' + s.phase);
if (s.boxChoice !== true) fail('server should be able to choose the box at the start of a game');

// pause and resume
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
s = await state();
if (s.mode !== 'paused' || s.screen !== 'pause') fail('Escape did not pause');
const tPaused = s.time;
await snap('12-pause');
await page.waitForTimeout(400);
if ((await state()).time !== tPaused) fail('simulation advanced while paused');
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
if ((await state()).mode !== 'playing') fail('Escape did not resume');

// autoplay the human side, fast
await page.evaluate(() => { window.__squash.setAutoplay(true); window.__squash.setTimeScale(25); });
let intervals = 0;
const t0 = Date.now();
while (Date.now() - t0 < 240000) {
  s = await state();
  if (s.phase === 'matchOver') break;
  if (s.phase === 'interval') {
    if (s.screen !== 'interval') fail('interval screen not shown between games');
    if (intervals === 0) { await page.waitForTimeout(200); await snap('13-interval'); }
    intervals++;
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__squash.state().phase !== 'interval', null, { timeout: 5000 });
    const n = await state();
    if (n.score[0] !== 0 || n.score[1] !== 0) fail('score not reset for the new game');
    if (n.server !== (s.games[0] + s.games[1] > 0 ? s.server : n.server)) fail('game winner should serve first in the next game');
    continue;
  }
  await page.waitForTimeout(40);
}
s = await state();
await page.waitForTimeout(300);
await snap('14-match-over');
if (s.phase !== 'matchOver') fail('match did not finish in time');
else {
  if (s.screen !== 'over') fail('match-over screen not shown');
  const g = s.games;
  if (Math.max(g[0], g[1]) !== 2) fail('best-of-3 should end at 2 games: ' + g);
  if (s.winner !== (g[0] > g[1] ? 0 : 1)) fail('wrong winner');
  if (s.history.length !== g[0] + g[1]) fail('game history length mismatch');
  for (const [a, b] of s.history) {
    const hi = Math.max(a, b), lo = Math.min(a, b);
    if (!(hi >= 11 && hi - lo >= 2 && (hi === 11 || hi - lo === 2))) fail(`illegal game score ${a}-${b}`);
  }
  if (intervals !== s.history.length - 1) fail(`expected ${s.history.length - 1} intervals, saw ${intervals}`);
}
console.log(JSON.stringify({ games: s.games, history: s.history, winner: s.winner, intervals, simMinutes: +(s.time / 60).toFixed(1), stats: s.stats }));

// 'New match' returns to the setup screen (stats can be re-picked), then a fresh match starts
await page.evaluate(() => { window.__squash.setAutoplay(false); window.__squash.setTimeScale(1); });
await page.click('button:has-text("New match")');
await page.waitForTimeout(200);
if ((await state()).screen !== 'setup') fail('New match should open the setup screen');
await page.click('text=Start match');
await page.waitForTimeout(300);
s = await state();
if (s.phase !== 'preServe' || s.games[0] + s.games[1] !== 0) fail('New match did not start a fresh match');
await page.keyboard.press('Escape');
await page.click('#scr-pause button:has-text("Main menu")');
await page.waitForTimeout(200);
if ((await state()).screen !== 'menu') fail('Main menu button did not return to the menu');

console.log(errors.length ? 'E2E FAILED\n' + errors.join('\n') : 'E2E PASSED');
await app.close();
process.exit(errors.length ? 1 : 0);
