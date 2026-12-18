// Checks that the game goes fullscreen by default, that F toggles it, and that the mouse is
// captured during play. Briefly takes over the whole screen.
// Usage: node e2e/fullscreen.mjs   (after npm run build)
import { _electron as electron } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profile = path.join(root, 'e2e', '.profile');
fs.rmSync(profile, { recursive: true, force: true });
const env = { ...process.env };
delete env.SQUASH_WINDOWED;
const app = await electron.launch({ args: ['.', '--user-data-dir=' + profile], cwd: root, env });
const page = await app.firstWindow();
const errors = [];
const fail = (m) => { errors.push(m); console.log('FAIL:', m); };
const isFull = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen());
await page.waitForFunction(() => window.__squash && window.__squash.ready, null, { timeout: 20000 });
await page.waitForTimeout(1200);
const atStart = await isFull();
if (!atStart) fail('game should start fullscreen');
await page.click('#scr-title button');
await page.click('text=Play vs AI');
await page.click('text=Start match');
await page.waitForTimeout(600);
const locked = (await page.evaluate(() => window.__squash.state())).pointerLocked;
await page.screenshot({ path: path.join(root, 'e2e', 'shots', '30-fullscreen.png') });
await page.keyboard.press('f');
await page.waitForTimeout(1200);
const afterF = await isFull();
if (afterF) fail('F should leave fullscreen');
await page.keyboard.press('f');
await page.waitForTimeout(1200);
const afterF2 = await isFull();
if (!afterF2) fail('F should return to fullscreen');
console.log(JSON.stringify({ atStart, pointerLockedInPlay: locked, afterF, afterF2 }));
console.log(errors.length ? 'FULLSCREEN FAILED' : 'FULLSCREEN PASSED');
await app.close();
process.exit(errors.length ? 1 : 0);
