import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
fs.mkdirSync('e2e/shots', { recursive: true });
const app = await electron.launch({
  args: ['.', '--user-data-dir=' + process.cwd() + '/e2e/.profile-tutorial'],
  env: { ...process.env, SQUASH_WINDOWED: '1', SQUASH_HIDDEN: '1' },
});
const page = await app.firstWindow();
const state = () => page.evaluate(() => window.__squash.state());
const wait = async (fn, arg, timeout = 5500) => page.waitForFunction(fn, arg, { timeout });
const snap = id => page.screenshot({path: 'e2e/shots/tutorial-' + id + '.png'});
const down = key => page.keyboard.down(key);
const up = key => page.keyboard.up(key);
const scale = n => page.evaluate(n => window.__squash.setTimeScale(n), n);
const next = async id => {
  await wait(() => window.__squash.state().tutorial.feedback);
  const t = (await state()).tutorial;
  console.log(t.lesson, t.feedback);
  await scale(4);
  await wait(id => window.__squash.state().tutorial.lesson === id, id, 2500);
  await scale(1);
};
try {
  await page.click('#scr-title button');
  await page.evaluate(() => { window.__squash.set('voice', false); window.__squash.set('volume', 0); });
  await snap('menu');
  await page.click('[data-act="tutorial"]');
  await snap('run');
  await down('w'); await next('shuffle'); await up('w');
  await down('Shift'); await down('a'); await next('cut');
  await page.waitForTimeout(320);
  await up('Shift'); await up('a'); await down('d');
  await next('recover'); await up('d');
  await snap('recover');
  await down('d');
  await wait(() => window.__squash.state().players[0].x > -0.55);
  await up('d'); await next('straight');
  for (const [dx,dy,id] of [[0,0,'bounce'],[0,0,'left'],[-70,0,'right'],[70,0,'drop'],[0,70,'lob'],[0,-70,'corner'],[-70,70,'deep'],[70,-70,'smash'],[0,70,'bank'],[-70,0,'defend'],[0,-70,'attack'],[70,70,'lunge']]) {
    const boast = ['defend','attack','lunge'].includes(id);
    const button = boast ? 'right' : 'left';
    if (id === 'defend') {
      // Still in the first boast lesson. Switch prompts without restarting the feed.
      await page.evaluate(() => {
        const pad = { connected: true, mapping: 'standard', id: 'Xbox Controller', axes: [0,0,0,0],
          buttons: Array.from({length: 17}, (_, i) => ({pressed: i === 2, value: +(i === 2)})) };
        navigator.getGamepads = () => [pad];
      });
      await wait(() => document.querySelector('#coach-tip').textContent.includes('Hold RT, tap RB'));
      await page.mouse.move(400,300);
      await wait(() => document.querySelector('#coach-tip').textContent.includes('Hold right click'));
      await page.evaluate(() => { navigator.getGamepads = () => []; });
    }
    await page.mouse.move(430,340);
    await page.mouse.down({button});
    if (id === 'defend') {
      await page.mouse.down({button:'left'});
      await page.mouse.up({button:'left'});
      assert.equal((await state()).aim.holding, true);
    }
    await page.mouse.move(430+dx,340+dy);
    if (boast) await page.waitForSelector('#swipe-ring.boast .selected', {timeout: 2000});
    if (id === 'left') {
      await down('d');
      await wait(() => window.__squash.state().players[0].x > 0.65);
      await up('d');
    }
    if (id === 'drop') { await page.waitForTimeout(780); await snap('feed'); }
    await wait(() => window.__squash.state().inReach);
    await page.mouse.up({button});
    await next(id);
  }
  await page.keyboard.press('Space');
  await next('precision');
  for (const [id,modifier] of [['soft',''],['lift','q'],['boast','e'],['serve','']]) {
    await page.mouse.move(430,340); await page.mouse.down();
    if (modifier) await down(modifier);
    if (id === 'lift') await page.mouse.move(430,420);
    if (id === 'boast') await page.mouse.move(430,100);
    if (id === 'serve') await page.mouse.move(730,340);
    await wait(() => window.__squash.state().inReach);
    await page.mouse.up();
    if (modifier) await up(modifier);
    await next(id);
  }
  for (const [modifier,id] of [['','short'],['q','high'],['e','power'],['','settings']]) {
    await page.mouse.down();
    if (modifier) await down(modifier);
    await wait(() => window.__squash.state().time > 0.45);
    if (id === 'settings') {
      await wait(() => { const q = window.__squash.state().qte; return q.pos >= q.zone[0] && q.pos < q.zone[1]; });
      await page.keyboard.press('Space');
    }
    await page.mouse.up();
    if (modifier) await up(modifier);
    await next(id);
  }
  await snap('settings');
  await page.keyboard.press('Escape');
  await page.click('[data-act="pause-settings"]');
  await page.selectOption('#set-pace', '0.7');
  await page.uncheck('#set-prediction');
  await page.click('[data-act="settings-back"]');
  await page.click('[data-act="resume"]');
  await wait(() => document.querySelector('#coach-pace').textContent === '70%');
  assert.equal(await page.textContent('#coach-line'), 'Off');
  await page.keyboard.press('Enter');
  await wait(() => window.__squash.state().tutorial.lesson === 'match');
  await snap('final');
  assert.equal((await state()).tutorial.points, 0);
  await page.evaluate(() => { window.__squash.setAutoplay(true); window.__squash.setTimeScale(24); });
  await wait(() => window.__squash.state().screen === 'notice', null, 60000);
  assert.equal(await page.locator('#notice-title').textContent(), 'Tutorial complete');
  await snap('complete');
} catch (e) {
  console.log(JSON.stringify(await state()).slice(0,1600));
  await snap('error');
  throw e;
} finally {
  await app.close();
}
