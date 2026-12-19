// Run after npm run build. Benchmark a fixed serve setup. Set SQUASH_BENCH_DESKTOP=1 to exercise Electron.
import { chromium, _electron } from 'playwright';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';

const url = 'http://127.0.0.1:4832/';
const desktop = !!process.env.SQUASH_BENCH_DESKTOP;
const browser = desktop ? await _electron.launch({ args:['.','--user-data-dir='+process.cwd()+'/e2e/.profile-graphics'],
  env:{...process.env,SQUASH_WINDOWED:'1',SQUASH_HIDDEN:'1'} }) :
  await chromium.launch({ channel: 'msedge' }).catch(() => chromium.launch());
const server = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, PORT: '4832' } });
const errors = [];
const ids = ['court_pro_glass', 'court_club', 'court_rooftop', 'court_meadow']
  .filter(id => existsSync('dist/models/courts/' + id + '.glb'));

async function open(address = url) {
  const page = desktop ? await browser.firstWindow() : await browser.newPage({ viewport: { width: 800, height: 540 } });
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  if (desktop) await page.setViewportSize({width:1920,height:1080});
  const t=Date.now(); if (!desktop) await page.goto(address);
  await page.waitForFunction(() => window.__squash?.state().model === 'ready');
  await page.evaluate(() => window.__squash.set('courtIntro', false));
  if (address === url) await page.click('#scr-title button');
  console.log('ready',Date.now()-t);return page;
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
  await page.click('#scr-menu [data-go=settings]');
  if (!desktop) assert.equal(await page.inputValue('#set-graphics'),'balanced');
  await page.selectOption('#set-graphics','cinematic');
  await page.check('#set-adaptive');
  await page.selectOption('#set-graphics','balanced');
  await page.check('#set-stats');
  await page.click('[data-act=settings-back]');
  await page.evaluate(()=>window.__squash.setTimeScale(0));
  let memory;
  console.log(await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio]));
  for (const id of [ids[0]]) {
    await page.click('#scr-menu [data-go=setup]');
    assert.deepEqual(await page.locator('#local-courts button').evaluateAll(bs => bs.map(b => b.dataset.court)), ids);
    await page.click('#local-courts [data-court=' + id + ']');
    await page.click('#scr-setup [data-act=start]');
    await verify(page,id);
    await page.keyboard.press('Escape');
    await page.click('[data-act=pause-settings]');
    await page.selectOption('#set-graphics','ultra');
    await page.selectOption('#set-scale','1.25');
    await page.waitForFunction(()=>window.__squash.renderInfo().dpr===devicePixelRatio*1.25);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('squash-settings-v3')).graphics),'ultra');
    await page.screenshot({path:'e2e/shots/graphics-settings.png'});
    await page.selectOption('#set-scale','1');
    await page.selectOption('#set-graphics','cinematic');
    assert.ok(await page.isChecked('#set-adaptive'));
    await page.uncheck('#set-adaptive');
    await page.selectOption('#set-graphics','balanced');
    await page.click('[data-act=settings-back]');
    await page.click('[data-act=resume]');
    await verify(page,id);
    for(const preset of process.argv.slice(2).length?process.argv.slice(2):['balanced','performance','cinematic','ultra','balanced']){
      await page.evaluate(p=>window.__squash.set('graphics',p),preset)
      await page.waitForTimeout(900)
      await page.screenshot({path:'e2e/shots/graphics-'+preset+'.png'});
      assert.match(await page.locator('#perf-hud').textContent(),/FPS/);
      const info = await page.evaluate(async()=>{
        const start=performance.now()
        for(let i=0;i<45;i++)await new Promise(requestAnimationFrame)
        return {...window.__squash.renderInfo(),ms:(performance.now()-start)/45,bytes:performance.getEntriesByType('resource').filter(e=>e.name.includes('/courts/')).reduce((a,b)=>a+b.decodedBodySize,0)}
      });
      console.log(preset,info);
      if (preset==='balanced') {
        const resources = [info.geometries,info.textures];
        if (memory) assert.deepEqual(resources,memory);
        memory = resources;
      }
      if (preset==='performance') assert.equal(info.points,0);
      if (!desktop) assert.equal(info.bytes, (await import('node:fs')).statSync('dist/models/courts/'+id+'.glb').size);
    }
    await page.evaluate(()=>{window.__squash.set('graphics','ultra');window.__squash.setAutoplay(true);window.__squash.setTimeScale(1)});
    await page.waitForFunction(()=>window.__squash.state().phase==='live');
    const live = await page.evaluate(async () => {
      const frames = [];
      let previous = await new Promise(requestAnimationFrame);
      for (let i=0;i<300;i++) {
        const now = await new Promise(requestAnimationFrame);
        frames.push(now - previous);
        previous = now;
      }
      frames.sort((a,b) => a-b);
      return {mean:frames.reduce((a,b)=>a+b)/frames.length, p95:frames[284], p99:frames[296]};
    });
    console.log('Ultra autoplay frame intervals', live);
    await page.screenshot({path:'e2e/shots/graphics-rally.png'});
  }
 } finally { await browser.close();server.kill(); }
assert.deepEqual(errors,[]);
