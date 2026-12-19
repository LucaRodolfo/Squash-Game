// Run after npm run build. Exercise both existing selectors against the production server.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';

const url = 'http://127.0.0.1:4829/';
const browser = await chromium.launch({ channel: 'msedge' }).catch(() => chromium.launch());
const server = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, PORT: '4829' } });
const errors = [];
const ids = ['court_pro_glass', 'court_club', 'court_rooftop', 'court_meadow']
  .filter(id => existsSync('dist/models/courts/' + id + '.glb'));

async function open(address = url) {
  const page = await browser.newPage({ viewport: { width: 800, height: 540 } });
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(address);
  await page.waitForFunction(() => window.__squash?.state().model === 'ready');
  await page.evaluate(() => window.__squash.set('courtIntro', false));
  if (address === url) await page.click('#scr-title button');
  return page;
}

async function verify(page, id) {
  await page.waitForFunction(() => window.__squash.state().mode === 'playing');
  await page.waitForTimeout(650);
  const info = await page.evaluate(() => window.__squash.renderInfo());
  assert.deepEqual(info.arenas, [id]);
  return [info.geometries, info.textures];
}

try {
  mkdirSync('e2e/shots', { recursive: true });
  for (let i = 0; i < 50; i++) {
    if (await fetch(url + 'health').then(r => r.ok).catch(() => false)) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const page = await open();
  await page.evaluate(() => window.__squash.setTimeScale(0));
  const memory = new Map();
  // Compare the same court after warm-up. Different venues have different GPU budgets.
  for (const [index,id] of [...ids, ...ids, ...ids].entries()) {
    await page.click('#scr-menu [data-go=setup]');
    assert.deepEqual(await page.locator('#local-courts button').evaluateAll(bs => bs.map(b => b.dataset.court)), ids);
    await page.click('#local-courts [data-court=' + id + ']');
    await page.click('#scr-setup [data-act=start]');
    const current = await verify(page, id);
    if (index >= ids.length) {
      if (memory.has(id)) assert.deepEqual(current, memory.get(id));
      memory.set(id, current);
    }
    console.log('Offline', id, current);
    await page.screenshot({ path: 'e2e/shots/' + id + '.png' });
    await page.keyboard.press('Escape');
    await page.click('#scr-pause [data-act=menu]');
  }
  await page.close();
  for (const id of ids) {
    const host = await open();
    await host.click('[data-act=create-room]');
    await host.waitForFunction(() => /^[A-Z]{4}$/.test(window.__squash.online()?.code));
    const guest = await open(url + '?room=' + await host.evaluate(() => window.__squash.online().code));
    await host.waitForSelector('#room-start:enabled');
    await host.click('#room-courts [data-court=' + id + ']');
    await guest.waitForSelector('#room-courts .sel[data-court=' + id + ']:disabled');
    await host.click('#room-start');
    await Promise.all([verify(host, id), verify(guest, id)]);
    console.log('1v1', id);
    await Promise.all([host.close(), guest.close()]);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.kill();
}
