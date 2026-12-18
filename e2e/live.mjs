// Checks a deployed copy of the game in a headless browser.
// Usage: node e2e/live.mjs https://your-site.example/
import { chromium } from 'playwright';

const url = process.argv[2];
if (!url) { console.log('usage: node e2e/live.mjs <url>'); process.exit(2); }
let browser;
let failed = 0;
const check = (name, ok, extra = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!ok) failed++; };
try {
  try { browser = await chromium.launch({ channel: 'msedge', headless: true }); }
  catch { browser = await chromium.launch({ headless: true }); }
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  const bad = [];
  const sizes = {};
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
  page.on('response', (r) => { if (r.status() >= 400) bad.push(r.url() + ' ' + r.status()); sizes[new URL(r.url()).pathname] = r.headers()['cache-control'] ?? ''; });
  const t0 = Date.now();
  const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  check('page loads', !!res && res.status() === 200, String(res && res.status()));
  await page.waitForFunction(() => window.__squash && window.__squash.ready, null, { timeout: 30000 });
  await page.waitForFunction(() => window.__squash.state().model !== 'loading', null, { timeout: 60000 });
  const s = await page.evaluate(() => window.__squash.state());
  check('player model loads', s.model === 'ready', s.model);
  console.log(`     ready in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await page.waitForFunction(() => !document.getElementById('loading'), null, { timeout: 5000 });
  await page.evaluate(() => { window.__squash.set('volume', 0); window.__squash.set('voice', false); window.__squash.start('medium', 3); });
  await page.waitForTimeout(1200);
  const a = await page.evaluate(() => window.__squash.state());
  await page.waitForTimeout(500);
  const b = await page.evaluate(() => window.__squash.state());
  check('a match starts and runs', a.mode === 'playing' && b.time > a.time);
  check('no missing files', bad.length === 0, bad.join(' | '));
  check('no console errors', errors.length === 0, errors.join(' | '));
  console.log('     cache headers:', JSON.stringify(sizes));
} finally {
  if (browser) await browser.close().catch(() => undefined);
}
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
