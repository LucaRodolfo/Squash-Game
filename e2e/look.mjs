// Drives the real Electron app with Playwright: menus, a rally, and screenshots.
// Usage: node e2e/look.mjs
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
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
const snap = (name) => page.screenshot({ path: path.join(shots, name + '.png') });
const state = () => page.evaluate(() => window.__squash.state());

await page.waitForFunction(() => window.__squash && window.__squash.ready, null, { timeout: 20000 });
await page.waitForTimeout(700);
await snap('01-menu');
await page.click('#scr-title button');
await page.click('text=Play vs AI');
await page.waitForTimeout(200);
await snap('02-setup');
await page.click('text=Start match');
await page.waitForTimeout(1200);
await snap('03-preserve');
console.log('preServe state', JSON.stringify(await state()));
await page.evaluate(() => window.__squash.setAutoplay(true));
for (let i = 0; i < 6; i++) {
  await page.waitForFunction(() => window.__squash.state().phase === 'live', null, { timeout: 20000 });
  await page.waitForTimeout(500 + i * 260);
  await snap('04-rally-' + i);
}
await page.waitForFunction(() => window.__squash.state().phase === 'dead', null, { timeout: 60000 });
await page.waitForTimeout(250);
await snap('05-call');
console.log('after rally', JSON.stringify(await state()));
console.log('errors:', JSON.stringify(errors));
await app.close();
process.exit(errors.length ? 1 : 0);
