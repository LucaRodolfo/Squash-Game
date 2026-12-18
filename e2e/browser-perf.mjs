// node e2e/browser-perf.mjs [seconds] [build directory], cold browser cache.
import { chromium } from 'playwright';
import { preview } from 'vite';
const server = await preview({ build: { outDir: process.argv[3] || 'dist' },
  preview: { host: '127.0.0.1', port: 4832, open: false } });
let browser;
try {
  browser = await chromium.launch({ channel: 'msedge' }).catch(() => chromium.launch());
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', e => console.error(e.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForSelector('#loading', {state:'detached'});
  console.log('Title', await page.evaluate(() => ({
    version: document.getElementById('version').textContent,
    ms: Math.round(performance.now()),
    KB: Math.round(performance.getEntriesByType('resource').reduce((n, e) => n + e.encodedBodySize, 0) / 1000),
  })));
  await page.waitForFunction(() => window.__squash.state().model !== 'loading');
  await page.evaluate(() => {
    const g = window.__squash;
    g.set('voice', false); g.set('volume', 0);
    g.setAutoplay(true); g.start('medium', 5, 0);
  });
  console.log(await page.evaluate(async seconds => {
    const game = window.__squash, frames = [], changes = [];
    const start = performance.now();
    let prev = start, scale;
    while (prev - start < seconds * 1000) {
      const t = await new Promise(requestAnimationFrame);
      const info = game.renderInfo();
      if (scale !== info.resScale) changes.push([Math.max(0, Math.round(t - start)), scale = info.resScale]);
      if (t > prev) frames.push(t - prev);
      prev = t;
    }
    const first = frames.slice(0, 8).map(Math.round);
    frames.sort((a,b) => a-b);
    const q = p => Math.round(frames[Math.floor(frames.length * p)]);
    return { first, changes, fps: +(frames.length * 1000 / (prev - start)).toFixed(1), median: q(.5),
      p95: q(.95), worst: Math.round(frames.at(-1)), render: game.renderInfo() };
  }, Number(process.argv[2] || 10)));
  await page.evaluate(() => window.__squash.setAutoplay(false));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__squash.state().mode === 'paused');
  await page.waitForTimeout(100);
  const frame = () => page.evaluate(() => window.__squash.renderInfo().frame);
  const before = await frame();
  await page.waitForTimeout(500);
  console.log('Paused renders in 500ms:', await frame() - before);
} finally { await browser?.close(); server.httpServer.close(); }
