// Measures stutter on a deployed copy: how often the ball is drawn in the same place two frames running.
// Usage: node e2e/live-smooth.mjs <url> [seconds]
import { chromium } from 'playwright';

const url = process.argv[2];
const seconds = Number(process.argv[3] ?? 10);
if (!url) { console.log('usage: node e2e/live-smooth.mjs <url> [seconds]'); process.exit(2); }
let browser;
try {
  // a real graphics card if the browser will use one; the test still works without
  const args = ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'];
  try { browser = await chromium.launch({ channel: 'msedge', headless: true, args }); }
  catch { browser = await chromium.launch({ headless: true, args }); }
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__squash && window.__squash.ready && window.__squash.state().model !== 'loading', null, { timeout: 60000 });
  const has = await page.evaluate(() => typeof window.__squash.ballDrawn === 'function');
  if (!has) { console.log('this copy of the game is older than the smoothing change'); process.exit(1); }
  const gpu = await page.evaluate(() => { const c = document.createElement('canvas').getContext('webgl2'); const e = c && c.getExtension('WEBGL_debug_renderer_info'); return e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; });
  await page.evaluate(() => { window.__squash.set('voice', false); window.__squash.set('volume', 0); window.__squash.setAutoplay(true); window.__squash.start('medium', 5); });
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    window.__ft = []; window.__live = 0; window.__stuck = 0; let last = performance.now(); let lastBall = NaN;
    const tick = (t) => {
      window.__ft.push(t - last); last = t;
      if (window.__squash.state().phase === 'live') { const b = window.__squash.ballDrawn(); window.__live++; if (b === lastBall) window.__stuck++; lastBall = b; }
      window.__raf = requestAnimationFrame(tick);
    };
    window.__raf = requestAnimationFrame(tick);
  });
  await page.waitForTimeout(seconds * 1000);
  const r = await page.evaluate(() => { cancelAnimationFrame(window.__raf); return { ft: window.__ft.slice(2), live: window.__live, stuck: window.__stuck, info: window.__squash.renderInfo() }; });
  const ft = r.ft.sort((a, b) => a - b);
  const mean = ft.reduce((a, b) => a + b, 0) / ft.length;
  console.log(`graphics: ${gpu}`);
  console.log(`frames ${ft.length}  ${(1000 / mean).toFixed(0)} fps  median ${ft[Math.floor(ft.length / 2)].toFixed(1)} ms  p99 ${ft[Math.floor(ft.length * 0.99)].toFixed(1)} ms  worst ${ft[ft.length - 1].toFixed(1)} ms`);
  console.log(`rally frames ${r.live}, ball did not move in ${r.stuck} (${((r.stuck / Math.max(1, r.live)) * 100).toFixed(1)}%)`);
  console.log(`resolution scale ${r.info.resScale}, canvas ${r.info.size.join('x')}`);
} finally {
  if (browser) await browser.close().catch(() => undefined);
}
