// Real mouse gestures with the match stopped for direction checks, then a live return.
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
fs.mkdirSync('e2e/shots', { recursive: true });
const app = await electron.launch({
  args: ['.', '--user-data-dir=' + process.cwd() + '/e2e/.profile-swipe'],
  env: { ...process.env, SQUASH_WINDOWED: '1', SQUASH_HIDDEN: '1' },
});
try {
  const page = await app.firstWindow();
  page.on('pageerror', e => console.error(e.message));
  const state = () => page.evaluate(() => window.__squash.state());
  const ring = page.locator('#swipe-ring');
  await page.click('#scr-title button');
  await page.click('#scr-menu [data-go="setup"]');
  await page.selectOption('#scr-setup .aim-mode', 'swipe');
  await page.evaluate(() => {
    const game = window.__squash;
    game.set('courtIntro', false);
    game.set('voice', false);
    game.set('volume', 0);
    game.set('autoMove', true);
    game.set('prediction', true);
    game.start('easy', 3, 0);
  });
  assert.equal((await state()).server, 0);
  await page.waitForFunction(() => window.__squash.state().time > 0.1, null, {timeout: 3000});
  await page.mouse.move(450, 310);
  await page.mouse.down();
  await page.waitForFunction(() => window.__squash.state().path > 10, null, {timeout: 3000});
  const checkServe = async () => {
    const s = await state();
    assert.equal(s.settings.aimMode, 'swipe');
    assert.equal(s.aim.surface, 'front');
    assert.ok(Math.abs(s.aim.point.x) < 0.001);
    assert.equal(s.aim.point.y, 4.57 / 2);
    assert.ok(s.qte.active);
    assert.equal(await ring.isVisible(), false);
    return s.serveBox;
  };
  const firstBox = await checkServe();
  await page.mouse.move(480, 300);
  assert.ok((await state()).aim.point.x > 0.1);
  await page.keyboard.press('Tab');
  await page.waitForFunction(box => window.__squash.state().serveBox !== box, firstBox, {timeout: 3000});
  await checkServe();
  // Serve input opens 0.4 seconds after setup.
  await page.waitForFunction(() => window.__squash.state().time > 0.55, null, {timeout: 3000});
  await page.screenshot({path: 'e2e/shots/precision-serve.png'});
  await page.evaluate(() => window.__squash.set('prediction', false));
  await page.waitForFunction(() => window.__squash.state().path === 0, null, {timeout: 2000});
  assert.ok((await state()).aim.point);
  await page.evaluate(() => window.__squash.set('prediction', true));
  await page.waitForFunction(() => window.__squash.state().path > 10, null, {timeout: 2000});
  await page.mouse.up();
  await page.waitForFunction(() => window.__squash.state().phase === 'live', null, {timeout: 3000});
  await page.evaluate(() => {
    window.__squash.setAutoplay(false);
    window.__squash.setTimeScale(0);
  });
  await page.mouse.move(450, 310);
  await page.mouse.down();
  await ring.waitFor({state: 'visible'});
  await page.keyboard.down('q');
  await page.mouse.down({button: 'right'});
  await page.mouse.up({button: 'right'});
  await page.waitForTimeout(80);
  assert.equal((await state()).aim.holding, true);
  assert.equal(await ring.evaluate(r => r.classList.contains('boast')), false);
  await page.keyboard.up('q');
  assert.equal(await ring.locator('path').count(), 8);
  assert.deepEqual(await page.locator('.player-tag span').allTextContents(), ['P1', 'P2']);
  assert.equal(await page.locator('.player-tag .track:visible').count(), 2);
  for (const [x,y] of [[0,0],[1,0],[0,1],[-1,0],[0,-1],[1,1],[-1,1],[-1,-1],[1,-1]]) {
    await page.mouse.move(450 + 75*x, 310 + 75*y);
    await page.waitForTimeout(80);
    assert.equal(await ring.getAttribute('data-lane'), String(x));
    assert.equal(await ring.getAttribute('data-shot'), y < 0 ? 'lob' : y > 0 ? 'drop' : 'drive');
    const green = await ring.locator('path').evaluateAll(els => els.filter(e => getComputedStyle(e).fill === 'rgb(69, 255, 136)').map(e => e.dataset.direction));
    const expected = [['up-left','up','up-right'],['left','','right'],['down-left','down','down-right']][y+1][x+1];
    assert.deepEqual(green, expected ? [expected] : []);
  }
  await page.evaluate(() => window.__squash.setTimeScale(0.3));
  await page.waitForFunction(() => window.__squash.state().ball.z < 3);
  await page.screenshot({path: 'e2e/shots/swipe-lob.png'});
  await page.evaluate(() => window.__squash.setTimeScale(0.55));
  await page.waitForFunction(() => document.querySelector('#swipe-ring.ready:not(.hidden)'), null, {timeout: 15000});
  await page.mouse.up();
  await page.waitForFunction(() => window.__squash.state().lastHumanShot === 'lob', null, {timeout: 2500});
  assert.equal(await ring.isVisible(), false);
  await page.keyboard.press('Escape');
  await page.click('[data-act="pause-settings"]');
  await page.uncheck('#set-prediction');
  assert.equal((await state()).settings.prediction, false);
  await page.selectOption('#scr-settings .aim-mode', 'precision');
  assert.equal((await state()).settings.aimMode, 'precision');
  await page.click('[data-act="settings-back"]');
  await page.click('[data-act="resume"]');
  await page.waitForFunction(() => {
    const s = window.__squash.state();
    return s.phase === 'live' && s.path === 0 && s.trail > 0;
  }, null, {timeout: 2000});
  await page.waitForTimeout(200);
  await page.screenshot({path: 'e2e/shots/tracer-only.png'});
  await page.mouse.down();
  await page.mouse.move(480, 260);
  assert.ok((await state()).aim.point);
  assert.equal(await ring.isVisible(), false);
  console.log('Swipe, precision, prediction toggle and tracer checks passed');
} finally {
  await app.close();
}
