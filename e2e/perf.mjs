// Measures frame times and where the JavaScript time goes during play, in a hidden window.
// Usage: node e2e/perf.mjs [seconds]   (after npm run build)
import { _electron as electron } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const seconds = Number(process.argv[2] ?? 10);
const profile = path.join(root, 'e2e', '.profile-perf');
fs.rmSync(profile, { recursive: true, force: true });
const app = await electron.launch({ args: ['.', '--user-data-dir=' + profile], cwd: root, env: { ...process.env, SQUASH_WINDOWED: '1', SQUASH_HIDDEN: '1' } });
const page = await app.firstWindow();
await page.waitForFunction(() => window.__squash && window.__squash.ready, null, { timeout: 20000 });
await page.waitForFunction(() => window.__squash.state().model !== 'loading', null, { timeout: 20000 });
await page.evaluate(() => {
  window.__squash.set('voice', false); window.__squash.set('volume', 0);
  window.__squash.setAutoplay(true);
  window.__squash.start('medium', 5);
});
await page.waitForTimeout(1500);

const cdp = await page.context().newCDPSession(page);
await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
await cdp.send('Profiler.start');
await page.evaluate(() => {
  window.__ft = []; let last = performance.now();
  // frames in a rally where the ball was drawn exactly where it was the frame before
  window.__live = 0; window.__stuck = 0; let lastBall = NaN;
  const tick = (t) => {
    window.__ft.push(t - last); last = t;
    if (window.__squash.state().phase === 'live') {
      const b = window.__squash.ballDrawn();
      window.__live++;
      if (b === lastBall) window.__stuck++;
      lastBall = b;
    }
    window.__raf = requestAnimationFrame(tick);
  };
  window.__raf = requestAnimationFrame(tick);
});
await page.waitForTimeout(seconds * 1000);
const ft = await page.evaluate(() => { cancelAnimationFrame(window.__raf); return window.__ft.slice(2); });
const { profile: prof } = await cdp.send('Profiler.stop');

const jud = await page.evaluate(() => ({ live: window.__live, stuck: window.__stuck }));
const med = [...ft].sort((a, b) => a - b)[Math.floor(ft.length / 2)];
console.log(`rally frames ${jud.live}, ball did not move in ${jud.stuck} (${((jud.stuck / Math.max(1, jud.live)) * 100).toFixed(1)}%)   frames that missed a refresh (>1.5x median): ${ft.filter((x) => x > med * 1.5).length}`);
ft.sort((a, b) => a - b);
const q = (p) => ft[Math.min(ft.length - 1, Math.floor(ft.length * p))];
const mean = ft.reduce((a, b) => a + b, 0) / ft.length;
console.log(`frames ${ft.length}  mean ${mean.toFixed(2)} ms (${(1000 / mean).toFixed(0)} fps)  median ${q(0.5).toFixed(2)}  p95 ${q(0.95).toFixed(2)}  p99 ${q(0.99).toFixed(2)}  worst ${ft[ft.length - 1].toFixed(1)}  over 20ms: ${ft.filter((x) => x > 20).length}`);

// self time per function
const dt = prof.timeDeltas; const self = new Map(); const byId = new Map(prof.nodes.map((n) => [n.id, n]));
let total = 0;
prof.samples.forEach((id, i) => { const d = dt[i] ?? 0; total += d; self.set(id, (self.get(id) ?? 0) + d); });
const agg = new Map();
for (const [id, t] of self) { const n = byId.get(id); const k = `${n.callFrame.functionName || '(anon)'}:${n.callFrame.lineNumber}`; agg.set(k, (agg.get(k) ?? 0) + t); }
const idle = [...agg].filter(([k]) => /^\((idle|program)\)/.test(k)).reduce((a, [, t]) => a + t, 0);
console.log(`profiled ${(total / 1e6).toFixed(1)} s, script busy ${(((total - idle) / total) * 100).toFixed(1)}% = ${(((total - idle) / 1000) / ft.length).toFixed(2)} ms per frame`);
for (const [k, t] of [...agg].sort((a, b) => b[1] - a[1]).slice(0, 22)) console.log(`  ${((t / total) * 100).toFixed(1).padStart(5)}%  ${k}`);
const st = await page.evaluate(() => { const r = window.__squash.renderInfo ? window.__squash.renderInfo() : null; return r; });
if (st) console.log('render:', JSON.stringify(st));
await app.close();
