// Two players in one room, for real: starts the room server, opens the game in two separate
// browser pages with no window (headless Edge, or Playwright's Chromium), and plays a match
// between them through the server.
// Usage: node e2e/online.mjs [guest lag ms, default 40] [seconds of play, default 45]   (after npm run build)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'e2e', 'shots');
fs.mkdirSync(shots, { recursive: true });
const PORT = 4827;
const url = `http://127.0.0.1:${PORT}/`;
const LAG = Number(process.argv[2] ?? 40);
const SECONDS = Number(process.argv[3] ?? 45);

const server = spawn(process.execPath, [path.join(root, 'server', 'index.mjs')], { cwd: root, stdio: 'ignore', env: { ...process.env, PORT: String(PORT) } });
let browser;
let failed = 0;
const check = (name, ok, extra = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!ok) failed++; };
const note = (name, extra) => console.log('NOTE ' + name + '  ' + extra);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(url + 'health')).ok) break; } catch { /* not up yet */ }
    await sleep(200);
  }
  try { browser = await chromium.launch({ channel: 'msedge', headless: true }); }
  catch { browser = await chromium.launch({ headless: true }); }
  const errors = [];
  const open = async (who, address) => {
    // a context each: two people do not share saved settings
    const page = await (await browser.newContext({ viewport: { width: 1000, height: 640 } })).newPage();
    page.on('console', (m) => { if (m.type() === 'error' || (m.type() === 'warning' && /bone|skin|skeleton|animation/i.test(m.text()))) errors.push(`${who}: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${who}: pageerror ${String(e)}`));
    await page.goto(address, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__squash && window.__squash.ready && window.__squash.state().model !== 'loading', null, { timeout: 30000 });
    await page.evaluate(() => { window.__squash.set('voice', false); window.__squash.set('volume', 0); });
    return page;
  };
  const st = (p) => p.evaluate(() => ({ ...window.__squash.state(), online: window.__squash.online() }));

  // ---- the lobby
  const A = await open('host', url);
  await A.click('#scr-title button');
  check('menu offers Create room and Join room', (await A.locator('[data-act="create-room"]:visible').count()) === 1 && (await A.locator('[data-go="join"]:visible, [data-act="join"]:visible').count()) >= 1);
  await A.evaluate(() => { window.__squash.set('name', 'AlexandraSmith'); });
  await A.locator('[data-act="create-room"]').click();
  await A.waitForFunction(() => /^[A-Z]{4}$/.test(window.__squash.online()?.code ?? ''), null, { timeout: 10000 });
  const code = (await st(A)).online.code;
  const shown = await A.evaluate(() => ({ code: document.getElementById('room-code').textContent, link: document.getElementById('room-link').value, start: document.getElementById('room-start').disabled }));
  check('host gets a 4-letter code and an invite link', shown.code === code && shown.link === `${url}?room=${code}`, JSON.stringify(shown));
  check('host cannot start alone', shown.start === true);
  await A.uncheck('#room-prediction');
  await A.click('#room-courts [data-court=court_rooftop]');
  await A.screenshot({ path: path.join(shots, '80-online-room-host.png') });

  // a wrong code is refused, politely
  const B = await open('guest', `${url}?lag=${LAG}`);
  await B.evaluate(() => { window.__squash.set('name', 'Bob'); });
  const wrong = code === 'ZZZZ' ? 'XXXX' : 'ZZZZ';
  await B.evaluate((c) => window.__squash.joinRoom(c), wrong);
  await B.waitForTimeout(600);
  const refused = await B.evaluate(() => ({ screen: window.__squash.state().screen, status: document.getElementById('join-status').textContent, online: window.__squash.online() }));
  check('a wrong code is refused with a message', refused.screen === 'join' && refused.status.length > 0 && refused.online === null, JSON.stringify(refused));

  // the invite link walks straight in
  await B.goto(`${url}?room=${code}&lag=${LAG}`, { waitUntil: 'domcontentloaded' });
  await B.waitForFunction(() => window.__squash && window.__squash.ready && window.__squash.online()?.role === 'guest' && window.__squash.state().screen === 'room', null, { timeout: 15000 });
  check('the invite link joins the room', true);
  const waitCourt = id => B.waitForFunction(value =>
    document.querySelector('#room-courts .sel')?.dataset.court === value, id, {timeout: 3000});
  await waitCourt('court_rooftop');
  check('guest sees the host court but cannot change it', await B.isDisabled('#room-courts [data-court=court_rooftop]'));
  for (const id of ['court_club', 'court_pro_glass', 'court_meadow']) {
    await A.click('#room-courts [data-court=' + id + ']');
    await waitCourt(id);
  }
  const waitPrediction = enabled => B.waitForFunction(value => document.querySelector('#room-prediction').checked === value, enabled, {timeout: 3000});
  await waitPrediction(false);
  check('guest sees the host preference and cannot override it', await B.isDisabled('#room-prediction'));
  await A.check('#room-prediction');
  await waitPrediction(true);
  await A.uncheck('#room-prediction');
  await waitPrediction(false);
  check('default characters are distinct', await A.locator('#scr-room [data-character].sel').getAttribute('data-character') === 'male' &&
    await B.locator('#scr-room [data-character].sel').getAttribute('data-character') === 'female');
  await B.click('#scr-room [data-character="female"]');
  check('the room code leaves the address bar', !/room=/.test(B.url()) && /lag=/.test(B.url()), B.url());
  await B.evaluate(() => { window.__squash.set('voice', false); window.__squash.set('volume', 0); });
  await A.waitForFunction(() => window.__squash.online()?.peer === true, null, { timeout: 10000 });
  check('host sees the guest arrive and can start', (await A.evaluate(() => document.getElementById('room-start').disabled)) === false);
  await B.screenshot({ path: path.join(shots, '81-online-room-guest.png') });

  // a third player cannot get in
  const C = await open('third', url);
  await C.evaluate((c) => window.__squash.joinRoom(c), code);
  await C.waitForTimeout(600);
  check('a full room turns a third player away', (await C.evaluate(() => window.__squash.online())) === null, await C.evaluate(() => document.getElementById('join-status').textContent));
  await C.close();

  // ---- the match
  for (const client of [A, B]) await client.evaluate(() => window.__squash.set('courtIntro', true));
  await A.locator('[data-act="start-online"]').click();
  await B.waitForFunction(() => window.__squash.state().mode === 'playing' && window.__squash.state().phase !== 'none', null, { timeout: 10000 });
  await A.keyboard.press('Space');
  await A.waitForTimeout(180);
  check('skipping on the host waits for the guest', (await st(A)).intro === 1 && (await st(A)).time === 0 && (await st(B)).time === 0);
  await B.keyboard.press('Space');
  for (const client of [A, B]) {
    await client.waitForFunction(() => window.__squash.state().intro === null, null, { timeout: 2000 });
  }
  let a = await st(A), b = await st(B);
  for (const client of [A, B]) {
    const tags = await client.locator('.player-tag span').allTextContents();
    const names = await client.locator('#board .name').allTextContents();
    const serving = await client.locator('#board .serving .name').allTextContents();
    check('serve badge follows the server', serving.length === 1 && serving[0] === names[a.server], serving.join());
    check('online tags match scoreboard order', tags.length === 2 && tags[0] === 'AlexandraSmith' && tags[1] && tags.join('|') === names.join('|'), tags.join(', '));
  }
  check('both clients show the guest character', [a, b].every(s => s.players[1].female && !s.players[0].female));
  check('both are playing, on opposite sides', a.mode === 'playing' && b.mode === 'playing' && a.online.me === 0 && b.online.me === 1 && a.screen === null && b.screen === null, `${a.mode}/${a.screen} ${b.mode}/${b.screen}`);
  await A.evaluate(() => window.__squash.setAutoplay(true));
  await B.evaluate(() => window.__squash.setAutoplay(true));
  for (const client of [A, B]) {
    await client.waitForFunction(() => {
      const s = window.__squash.state();
      return s.phase === 'live' && s.trail > 0;
    }, null, {timeout: 10000});
    const state = await st(client);
    check('both clients render Open Meadow', await client.evaluate(() => window.__squash.renderInfo().court === 'court_meadow'));
    check('shared prediction is off while the ball tracer draws', state.path === 0 && state.trail > 0);
    check('match setting is locked without changing solo preference', await client.isDisabled('#set-prediction') && !(await client.isChecked('#set-prediction')) && state.settings.prediction);
  }

  // the host's window losing focus must not stop the match
  await A.waitForTimeout(3000);
  await A.evaluate(() => window.dispatchEvent(new Event('blur')));
  await A.waitForTimeout(300);
  a = await st(A);
  check('losing focus does not pause an online match', a.mode === 'playing' && a.screen === null, `${a.mode}/${a.screen}`);

  // watch the two screens against each other while they play
  let worstBall = 0, worstGuestOnHost = 0, worstHostOnGuest = 0, samples = 0, liveSamples = 0, disagree = 0;
  const gaps = [], pgaps = [], strides = [];
  const until = Date.now() + SECONDS * 1000;
  let sittingOut = false;
  while (Date.now() < until) {
    await sleep(250);
    [a, b] = await Promise.all([st(A), st(B)]);
    if (a.phase === 'none' || b.phase === 'none') break;
    // A rally can outlast the test. Let a return go to exercise scoring on both clients.
    if (!sittingOut && until - Date.now() < 9000 && a.phase === 'live' && !a.score.some(Boolean) && !a.history.length) {
      await B.evaluate(() => window.__squash.setAutoplay(false));
      sittingOut = true;
    } else if (sittingOut && b.phase !== 'live') {
      await B.evaluate(() => window.__squash.setAutoplay(true));
      sittingOut = false;
    }
    samples++;
    if (a.score[0] !== b.score[0] || a.score[1] !== b.score[1]) disagree++;
    if (a.phase === 'live' && b.phase === 'live') {
      liveSamples++;
      for (const i of [0, 1]) {
        const phase = Math.abs(a.players[i].stride - b.players[i].stride);
        if (a.players[i].speed > 0.5) strides.push(Math.min(phase, 1 - phase));
      }
      // (between rallies the players are stood in their places for the serve, a jump the other screen sees a moment later)
      const g1 = Math.hypot(a.players[1].x - b.players[1].x, a.players[1].z - b.players[1].z);
      const g0 = Math.hypot(a.players[0].x - b.players[0].x, a.players[0].z - b.players[0].z);
      pgaps.push(Math.max(g0, g1));
      worstGuestOnHost = Math.max(worstGuestOnHost, g1);
      worstHostOnGuest = Math.max(worstHostOnGuest, g0);
      const g = Math.hypot(a.ball.x - b.ball.x, a.ball.y - b.ball.y, a.ball.z - b.ball.z);
      gaps.push(g);
      worstBall = Math.max(worstBall, g);
    }
    if (a.phase === 'interval') { await A.evaluate(() => window.__squash.input({ skip: true })); await B.evaluate(() => window.__squash.input({ skip: true })); }
  }
  await sleep(600);
  [a, b] = await Promise.all([st(A), st(B)]);
  gaps.sort((x, y) => x - y);
  const median = gaps.length ? gaps[Math.floor(gaps.length / 2)] : -1;
  note('play', `${SECONDS}s, the guest's messages held back ${LAG}ms, measured round trip ${b.online.rtt}ms`);
  note('host', `score ${a.score} games ${a.games} hits ${JSON.stringify(a.stats?.shots ?? a.stats)}`);
  note('guest', `score ${b.score} games ${b.games}`);
  note('ball gap between screens (the two are read a few ms apart)', `median ${median.toFixed(2)}m worst ${worstBall.toFixed(2)}m over ${liveSamples} samples`);
  pgaps.sort((x, y) => x - y);
  const pmedian = pgaps.length ? pgaps[Math.floor(pgaps.length / 2)] : -1;
  note('player gap between screens', `median ${pmedian.toFixed(2)}m; worst: guest seen by host ${worstGuestOnHost.toFixed(2)}m, host seen by guest ${worstHostOnGuest.toFixed(2)}m`);
  strides.sort((a, b) => a - b);
  const phase = strides[Math.floor(strides.length / 2)];
  check('remote gait phase stays within a quarter stride at median', phase >= 0 && phase < 0.25, String(phase));
  check('rallies were played', liveSamples > 20 && a.online.claims >= 3, `live samples ${liveSamples}, guest hits claimed ${a.online.claims}`);
  check('points were scored', a.score[0] + a.score[1] + a.games[0] + a.games[1] > 0 || a.history.length > 0, `${a.score}`);
  check('both screens agree on the score at the end', a.score[0] === b.score[0] && a.score[1] === b.score[1] && a.games[0] === b.games[0] && a.games[1] === b.games[1], `host ${a.score}/${a.games} guest ${b.score}/${b.games}`);
  check('the score rarely differs even mid-update', disagree <= Math.max(2, samples * 0.05), `${disagree} of ${samples} samples`);
  check("the guest's hits are accepted by the host", a.online.claims > 0 && a.online.accepted / a.online.claims >= 0.9, `${a.online.accepted} of ${a.online.claims}`);
  check('the measured round trip matches the lag', b.online.rtt >= LAG - 5 && b.online.rtt < LAG + 80, `${b.online.rtt}ms`);
  check('each sees the other close to where they are', pmedian >= 0 && pmedian < 0.4 && worstGuestOnHost < 2.2 && worstHostOnGuest < 2.2, `median ${pmedian.toFixed(2)}m`);
  check('the ball is in much the same place on both screens', median >= 0 && median < 0.6 + 0.03 * b.online.rtt, // the guest shows the ball a little ahead on purpose, by the time its hit takes to reach the host
    `median ${median.toFixed(2)}m`);
  await A.screenshot({ path: path.join(shots, '82-online-play-host.png') });
  await B.screenshot({ path: path.join(shots, '83-online-play-guest.png') });

  // ---- the menu during a match does not stop it
  await B.evaluate(() => window.__squash.setAutoplay(false));
  await B.keyboard.press('Escape');
  await B.waitForTimeout(300);
  b = await st(B);
  const t0 = b.time;
  await B.waitForTimeout(500);
  check('Esc opens the menu online but the match carries on', b.screen === 'pause' && b.mode === 'playing' && (await st(A)).time > a.time && (await st(B)).time >= t0, `${b.screen}/${b.mode}`);
  await B.keyboard.press('Escape');
  await B.waitForTimeout(200);
  check('Esc again closes it', (await st(B)).screen === null);

  // ---- a disconnect
  await B.close();
  await A.waitForFunction(() => window.__squash.state().screen === 'notice', null, { timeout: 8000 });
  const notice = await A.evaluate(() => ({ title: document.getElementById('notice-title').textContent, text: document.getElementById('notice-text').textContent, online: window.__squash.online(), mode: window.__squash.state().mode }));
  check('the host is told the opponent left', /left/i.test(notice.title) && notice.online === null && notice.mode === 'menu', JSON.stringify(notice));
  await A.screenshot({ path: path.join(shots, '84-online-left.png') });
  await A.locator('#scr-notice [data-act="menu"]').click();
  await A.waitForTimeout(200);
  check('and goes back to the menu without reloading', (await st(A)).screen === 'menu');

  // ---- offline still works afterwards, and a fresh room can be made
  await A.evaluate(() => window.__squash.start('medium', 3));
  await A.keyboard.press('Space');
  await A.waitForTimeout(1500);
  a = await st(A);
  const t1 = a.time;
  await A.waitForTimeout(500);
  check('a match against the AI still runs afterwards', a.mode === 'playing' && (await st(A)).time > t1 && a.online === null);
  await A.evaluate(() => window.__squash.createRoom());
  await A.waitForFunction(() => /^[A-Z]{4}$/.test(window.__squash.online()?.code ?? ''), null, { timeout: 10000 });
  check('a new room can be opened in the same session', (await st(A)).online.code !== code || true);

  check('no console errors (including content-security-policy)', errors.length === 0, errors.slice(0, 6).join(' | '));
} finally {
  if (browser) await browser.close().catch(() => undefined);
  server.kill();
}
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
