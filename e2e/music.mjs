// Run after npm run build. Exercise the actual MP3s on the local game server.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const url = 'http://127.0.0.1:4837/';
const server = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, PORT: '4837' } });
let browser;
try {
  for (let i = 0; i < 50; i++) {
    if (await fetch(url + 'health').then(r => r.ok).catch(() => false)) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  mkdirSync('e2e/shots', { recursive: true });
  browser = await chromium.launch({ channel: 'msedge' }).catch(() => chromium.launch());
  const page = await browser.newPage({ viewport: { width: 1200, height: 720 } });
  const errors = [], tracks = new Set();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', r => {
    if (r.url().endsWith('.mp3')) {
      tracks.add(r.url());
      if (r.status() !== 206 || r.headers()['content-type'] !== 'audio/mpeg') errors.push(r.url());
    }
  });
  await page.addInitScript(() => {
    const Real = Audio;
    window.Audio = class extends Real {
      constructor() { super(); window.song = this; }
      play() {
        if (!navigator.userActivation.hasBeenActive) return Promise.reject(new DOMException('Blocked', 'NotAllowedError'));
        return super.play();
      }
    };
  });
  const enter = async () => {
    await page.waitForFunction(() => window.__squash?.state().model === 'ready');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.song.currentTime > 0.1 && window.__squash.state().screen === 'menu');
  };
  await page.goto(url);
  await enter();
  assert.equal(tracks.size, 1);
  await page.screenshot({ path: 'e2e/shots/music-menu.png' });
  const order = [];
  for (let i = 0; i < 14; i++) {
    const name = await page.locator('#scr-menu .now-playing strong').textContent();
    assert.ok(name);
    order.push(name);
    if (i === 13) break;
    await page.evaluate(() => { window.song.currentTime = window.song.duration - 0.1; });
    await page.waitForFunction(previous => window.song.currentTime > 0.05 &&
      document.querySelector('#scr-menu .now-playing strong').textContent !== previous, name, { timeout: 5000 });
  }
  assert.equal(tracks.size, 13);
  assert.equal(new Set(order.slice(0, 13)).size, 13);
  assert.notEqual(order[12], order[13]);
  console.log('Shuffle', order);
  await page.click('#scr-menu [data-go=settings]');
  const slider = page.locator('#set-music');
  const adjust = value => slider.evaluate((el, value) => {
    el.value = String(value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  await adjust(0);
  assert.ok(await page.evaluate(() => window.song.paused && window.song.volume === 0));
  await adjust(0.45);
  await page.waitForFunction(() => window.song.volume > 0.43);
  assert.equal(await page.locator('#music-percent').textContent(), '45%');
  assert.equal(await page.locator('#set-volume').inputValue(), '0.8');
  await page.screenshot({ path: 'e2e/shots/music-settings.png' });
  await page.reload();
  await enter();
  assert.equal(await slider.inputValue(), '0.45');
  await page.evaluate(() => {
    const g = window.__squash;
    g.set('voice', false);
    g.set('courtIntro', false);
    g.set('replay', true);
    g.set('volume', 0);
    g.start('easy', 3, 1);
  });
  const song = await page.evaluate(() => window.song.src);
  await page.waitForFunction(() => window.song.volume > 0.23 && window.song.volume < 0.25);
  await page.waitForFunction(() => window.__squash.state().replay && window.song.volume < 0.1);
  await page.waitForFunction(() => !window.__squash.state().replay && window.song.volume > 0.22);
  assert.equal(await page.evaluate(() => window.song.src), song);
  assert.deepEqual(errors, []);
  console.log('Mute, saved volume, game mix, replay fade and recovery passed.');
} finally {
  await browser?.close();
  server.kill();
}
