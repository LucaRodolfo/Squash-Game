// Check a timed shuffle using real keyboard events in a live rally, for both rigs.
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';

fs.mkdirSync('e2e/shots', { recursive: true });
const app = await electron.launch({
  args: ['.', '--user-data-dir=' + process.cwd() + '/e2e/.profile-footwork'],
  env: { ...process.env, SQUASH_WINDOWED: '1', SQUASH_HIDDEN: '1' },
});
try {
  const page = await app.firstWindow();
  const state = () => page.evaluate(() => window.__squash.state());
  await page.waitForFunction(() => window.__squash?.state().model === 'ready');
  for (const female of [false, true]) {
    await page.evaluate(f => {
      const game = window.__squash;
      game.set('voice', false);
      game.set('volume', 0);
      game.set('female', f);
      game.setTimeScale(1);
      game.start('easy', 3);
      game.setAutoplay(true);
    }, female);
    await page.waitForFunction(() => window.__squash.state().phase === 'live');
    await page.evaluate(() => {
      window.__squash.setAutoplay(false);
      window.__squash.setTimeScale(0.5);
    });
    const p = (await state()).players[0];
    assert.equal(p.female, female);
    const [inward, outward] = p.x > 0 ? ['a', 'd'] : ['d', 'a'];
    await page.keyboard.down('Shift');
    await page.keyboard.down(inward);
    await page.waitForTimeout(650);
    assert.ok((await state()).players[0].shuffling);
    await page.keyboard.up('Shift');
    await page.keyboard.up(inward);
    await page.waitForTimeout(110);
    await page.keyboard.down(outward);
    await page.waitForFunction(() => window.__squash.state().players[0].cut > 0, null, { timeout: 1500 });
    await page.waitForTimeout(150);
    const player = (await state()).players[0];
    assert.ok(player.cut > 0 && !player.shuffling);
    assert.ok(await page.locator('#tag0.boosting').count(), 'missing boost accent');
    await page.evaluate(({x,z}) => {
      window.__squash.setTimeScale(0);
      window.__squash.camera({ pos: [x, 1.1, z - 2.8], look: [x, 0.95, z] });
    }, player);
    await page.waitForTimeout(120);
    await page.screenshot({ path: 'e2e/shots/cut-' + (female ? 'female' : 'male') + '.png' });
    await page.keyboard.up(outward);
    await page.evaluate(() => { window.__squash.camera(null); window.__squash.setTimeScale(1); });
    await page.waitForTimeout(350);
    assert.equal((await state()).players[0].cut, 0);
    assert.equal(await page.locator('#tag0.boosting').count(), 0);
  }
  console.log('Both characters completed a timed change of direction.');
} finally {
  await app.close();
}
