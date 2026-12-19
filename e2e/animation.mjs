// node e2e/animation.mjs — pose the actual browser rigs at a fixed frame rate.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 4834, open: false } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: 'msedge' }).catch(() => chromium.launch());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (m.type() === 'error' || (m.type() === 'warning' && /bone|skin|skeleton|animation/i.test(m.text()))) errors.push(m.text());
  });
  await page.route('**/rig.html', route => route.fulfill({ contentType: 'text/html', body: '<body></body>' }));
  await page.goto(server.resolvedUrls.local[0] + 'rig.html');
  const results = await page.evaluate(async () => {
    const { ModelAvatar, loadPlayerAsset, playerModelUrl, PLAYER_HEIGHT } = await import('/src/render/modelAvatar.ts');
    const { Sim } = await import('/src/sim/sim.ts');
    const { celebratePose } = await import('/src/render/celebration.ts');
    const { SWING_TOTAL } = await import('/src/sim/constants.ts');
    const dt = 1 / 60;
    const results = [];
    for (const female of [false, true]) {
      const actor = new ModelAvatar(await loadPlayerAsset(playerModelUrl(female)), female);
      const p = Object.assign(new Sim({ seed: 1 }).players[0], { x: 0, z: 0 });
      const world = node => node.getWorldPosition(node.position.clone());
      const head = actor.racketHead;
      const { rig } = actor;
      const wrist = rig.get('RightHand');
      function check(ok, message) { if (!ok) throw Error(rig.character + ' ' + message); }
      check(rig.character === (female ? 'girl' : 'boy') && rig.rest.size === 52, 'wrong rig');
      check(rig.socket.parent === wrist && head.parent.parent === rig.socket, 'detached socket');
      const bed = head.parent.getObjectByName('Stringbed');
      check(bed?.parent?.name === 'Frame' && bed.material.isMeshBasicMaterial, 'missing fitted strings');
      const strings = bed.geometry.attributes.position;
      // Each open octagonal cylinder has two rings with a duplicated seam.
      check(strings.count === 32 * 18, 'wrong string count');
      for (let i = 0; i < 32; i++) {
        const a = i * 18, b = a + 9;
        const length = Math.abs(i < 14 ? strings.getY(b) - strings.getY(a) : strings.getX(b) - strings.getX(a));
        check(length > 0.04, 'wrong string direction or length');
        let lo = Infinity, hi = -Infinity;
        for (let k = a; k < a + 18; k++) {
          lo = Math.min(lo, strings.getZ(k));
          hi = Math.max(hi, strings.getZ(k));
        }
        check(Math.abs(hi + lo) < 1e-6 && Math.abs(hi - lo - 0.0027) < 1e-6, 'string plane or thickness');
      }
      check(actor.hooked.clips.length === 2, 'missing locomotion');
      rig.reset();
      actor.root.updateMatrixWorld(true);
      // Measure the skinned vertices, including both shoes, rather than the ankle pivots.
      const soles = [Infinity, Infinity], pt = world(wrist);
      let top = -Infinity;
      actor.root.traverse(m => {
        if (!m.isSkinnedMesh) return;
        check(m.skeleton.bones.every(b => rig.rest.has(b)) && m.skeleton.bones.length === 52, 'unmapped joint');
        check(m.material.isShaderMaterial && m.material.uniforms.map.value.isTexture &&
          m.material.uniforms.uKitSwap.value === Number(female), 'cel material or kit');
        for (let i = 0; i < m.geometry.attributes.position.count; i++) {
          m.getVertexPosition(i, pt).applyMatrix4(m.matrixWorld);
          const side = Number(pt.x > 0);
          soles[side] = Math.min(soles[side], pt.y);
          top = Math.max(top, pt.y);
        }
      });
      check(soles.every(y => Math.abs(y) < 0.001) && Math.abs(top - PLAYER_HEIGHT) < 0.001, 'bind bounds');
      for (const side of ['Right', 'Left']) {
        const s = side === 'Right' ? 1 : -1;
        const point = key => rig.bind(side + key).point;
        check(point('ToeBase').z < point('Foot').z, side + ' foot reversed');
        const thumb = point('ThumbDistal');
        check(thumb.distanceTo(point('IndexProximal')) < thumb.distanceTo(point('MiddleProximal')), side + ' index');
        const bend = (test, end) => {
          rig.reset();
          const { key, axis, degrees } = rig.probe(test, side);
          rig.rotate(key, axis, degrees);
          return world(rig.get(side + end)).sub(point(end));
        };
        check(bend('knee', 'Foot').z > 0.2, side + ' knee');
        const elbow = bend('elbow', 'Hand');
        check(s * elbow.x < 0 && elbow.z < 0, side + ' elbow');
        check(bend('forward', 'ForeArm').z < -0.15, side + ' forward raise');
        const raise = bend('side', 'ForeArm');
        check(s * raise.x > 0 && raise.y > 0, side + ' lateral raise');
        check(s * bend('twist', 'Shoulder').z < 0, side + ' chest twist');
        check(s * bend('curl', 'IndexIntermediate').x < -0.01, side + ' index curl');
        check(s * bend('thumb', 'ThumbIntermediate').x < -0.01, side + ' thumb opposition');
      }
      rig.reset();
      rig.hands();
      const curled = [...rig.rest].filter(([bone, bind]) => bone.quaternion.angleTo(bind.q) > 0.001);
      check(curled.length === 30, 'incomplete grip or relaxed hand');
      // Each digit should come into contact with the tapered handle (~16 mm radius).
      // Measure the skinned surface in racket space, not the finger joint centers.
      actor.root.updateMatrixWorld(true);
      const inverse = head.parent.matrixWorld.clone().invert();
      actor.root.traverse(m => {
        if (!m.isSkinnedMesh) return;
        const { skinIndex, skinWeight } = m.geometry.attributes;
        const digits = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
        const owner = m.skeleton.bones.map(b => digits.find(d =>
          ['Proximal', 'Intermediate', 'Distal'].some(j => rig.get('Right' + d + j) === b)));
        const radii = new Map(digits.map(d => [d, Infinity]));
        for (let i = 0; i < skinIndex.count; i++) {
          let strongest = 0;
          for (let k = 1; k < 4; k++) {
            if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, strongest)) strongest = k;
          }
          const digit = owner[skinIndex.getComponent(i, strongest)];
          if (!digit) continue;
          m.getVertexPosition(i, pt).applyMatrix4(m.matrixWorld).applyMatrix4(inverse);
          if (pt.y > -0.1 && pt.y < 0.063) radii.set(digit, Math.min(radii.get(digit), Math.hypot(pt.x, pt.z)));
        }
        for (const [digit, r] of radii) check(r > 0.012 && r < 0.019, digit + ' grip radius ' + r);
      });
      const contacts = [];
      let maxTurn = 0;
      for (const [kind, x, y, z] of [
        ['drive', 0.7, 0.9, -0.45], ['drive', -0.72, 0.8, -0.52],
        ['drop', 0.65, 0.27, -0.52], ['lob', -0.5, 0.65, -0.6],
        ['boast', 0.91, 0.95, -0.4], ['smash', 0.55, 2.17, -0.48],
        ['smash', 0.5, 2.15, 0], ['serve', -0.25, 2.6, -0.35],
      ]) {
        actor.resetMotion();
        const ball = { x, y, z };
        let previous;
        for (let frame = -30; frame <= 32; frame++) {
          const contact = kind === 'serve' ? 0 : 4;
          const t = (frame - contact + 4) * dt;
          p.ready = frame < 0;
          p.swingT = frame < 0 || t >= SWING_TOTAL ? -1 : t;
          p.swingShot = kind === 'serve' ? 'drive' : kind;
          if (frame === contact) actor.contact(ball, kind);
          actor.update(dt, p, ball, kind !== 'serve' || frame >= 0);
          const center = bed.localToWorld(head.position.clone());
          check(center.distanceTo(world(head)) < 1e-6 && bed.matrixWorld.equals(bed.parent.matrixWorld), 'stringbed drift');
          if (frame === contact) contacts.push({ kind, distance: world(head).distanceTo(ball) });
          const q = wrist.getWorldQuaternion(wrist.quaternion.clone());
          if (previous) maxTurn = Math.max(maxTurn, q.angleTo(previous));
          previous = q;
        }
      }

      actor.resetMotion();
      p.vx = 2.5;
      p.shuffling = true;
      const feet = actor.footAnchors();
      let previous, supported = 0;
      for (let frame = 0; frame < 120; frame++) {
        p.x += p.vx * dt;
        actor.update(dt, p, { x: 0, y: 1, z: -5 }, true);
        const next = feet.map(world);
        if (frame >= 60 && next.some((foot, i) => foot.distanceTo(previous[i]) < 0.005)) supported++;
        previous = next;
      }
      const racket = head.parent;
      const grip = racket.position.clone(), rotation = racket.quaternion.clone();
      const meshes = [];
      actor.root.traverse(m => { if (m.isSkinnedMesh) meshes.push([m, m.geometry]); });
      const idle = new Sim({ seed: 1 }).players[0];
      const sample = (move, time) => {
        actor.update(dt, idle, { x: 0, y: 1, z: 0 }, false, undefined, celebratePose(move, time));
        return racket.position.distanceTo(grip);
      };
      for (const move of ['pump', 'twirl', 'flip', 'bow']) {
        actor.resetMotion();
        let released = false;
        for (let i = 0; i <= 114; i++) {
          const offset = sample(move, i / 60);
          const airborne = move === 'flip' && i > 33 && i < 74;
          if (!Number.isFinite(world(head).length())) throw Error(move + ' invalid pose');
          if (!airborne && offset > 0.001) throw Error(move + ' lost grip');
          if (airborne && world(racket).y - world(wrist).y > 0.4) released = true;
        }
        if (move === 'flip' && !released) throw Error('Racket never left the hand');
        // Interrupt at the apex, as when the close-ups setting is switched off.
        sample(move, 0.89);
        actor.resetMotion();
        if (!racket.position.equals(grip) || rotation.angleTo(racket.quaternion) > 1e-6 ||
          meshes.some(([mesh, original]) => mesh.geometry !== original)) throw Error(move + ' failed to reset');
      }
      results.push({ female, contacts, maxTurn, supported });
    }
    return results;
  });
  for (const { female, contacts, maxTurn, supported } of results) {
    const rig = female ? 'Female' : 'Male';
    for (const { kind, distance } of contacts) {
      // A high serve meets the top of the strings. The hoop has a 15.3 cm radius.
      assert.ok(distance < (kind === 'serve' ? 0.153 : 0.05), rig + ' ' + kind + ' missed by ' + distance);
    }
    assert.ok(maxTurn < Math.PI / 2, rig + ' wrist flipped');
    assert.ok(supported >= 48, rig + ' shuffle slipped on ' + (60 - supported) + ' frames');
    console.log(rig, 'passed bind, axes, grip,', contacts.length, 'strokes, four celebrations and', supported, 'of 60 shuffle frames had a planted foot.');
  }
  const report = await page.evaluate(async () => {
    const { ModelAvatar, loadPlayerAsset, playerModelUrl } = await import('/src/render/modelAvatar.ts');
    const { MotionPreview, demos } = await import('/src/render/motionPreview.ts');
    const { Avatar } = await import('/src/render/avatar.ts');
    const actors = await Promise.all([false, true].map(async f => new ModelAvatar(await loadPlayerAsset(playerModelUrl(f)), f)));
    const fallback = new Avatar(0x1f6fd6, 0x14203a);
    const preview = new MotionPreview([...actors, fallback]);
    let frames = 0, contacts = 0, worstHit = 0, worstServe = 0;
    for (const side of [1, -1]) for (let i = 0; i < demos.length; i++) {
      preview.sign = side;
      preview.index = i;
      preview.reset();
      const previous = actors.map(a => [...a.rig.bones].map(([key, b]) => [key, b, b.quaternion.clone()]));
      while (preview.frame < preview.length) {
        preview.step();
        frames++;
        if (!Number.isFinite(fallback.racketHead.getWorldPosition(preview.ball.clone()).length())) throw Error('Invalid fallback');
        actors.forEach((a, k) => {
          const label = a.rig.character + ' ' + preview.demo.name + ' frame ' + preview.frame;
          for (const [key, bone, last] of previous[k]) {
            const q = bone.quaternion;
            if (!(Math.abs(q.length() - 1) < 1e-5 && last.angleTo(q) < Math.PI / 2)) throw Error(label + ' discontinuity ' + key);
            last.copy(q);
          }
          if (preview.atImpact) {
            contacts++;
            const gap = a.racketHead.getWorldPosition(preview.ball.clone()).distanceTo(preview.ball);
            if (preview.demo.delivery) worstServe = Math.max(worstServe, gap);
            else worstHit = Math.max(worstHit, gap);
            if (!(gap < (preview.demo.delivery ? 0.10 : 0.05))) throw Error(label + ' off strings ' + gap);
          }
        });
      }
    }
    // Live feeds include wall rebounds during wind-up, running past the
    // intercept and low balls behind the hip. Exercise both service boxes.
    const { Sim } = await import('/src/sim/sim.ts');
    const { AIController, DIFFICULTY } = await import('/src/sim/ai.ts');
    const { serveContact } = await import('/src/sim/shots.ts');
    let rallyContacts = 0, largestGap = 0;
    for (const seed of [2, 7, 12, 36]) {
      const sim = new Sim({ seed });
      sim.startMatch(0);
      const bots = actors.map((_, i) => new AIController(i, DIFFICULTY.medium, seed + i));
      const last = actors.map(a => [...a.rig.bones].map(([key, b]) => [key, b, b.quaternion.clone()]));
      for (let f = 0; f < 3600; f++) {
        let reset = false, hit;
        for (let j = 0; j < 4; j++) {
          sim.step(bots.map(bot => bot.think(sim)));
          for (const e of sim.drainEvents()) {
            if (e.type === 'serveSetup') {
              actors.forEach(a => a.resetMotion());
              reset = true;
            }
            if (e.type === 'hit') {
              actors[e.player].contact(e.p, e.shot, e.volley, e.delivery);
              hit = e;
            }
          }
        }
        actors.forEach((a, i) => {
          const p = sim.players[i];
          const serve = sim.phase === 'preServe' && i === sim.server;
          a.update(1 / 60, p, sim.ball.p, sim.ballVisible, sim.ball.v, undefined,
            serve ? serveContact(p.x, p.z, sim.serveBox, p.delivery === 'lob') : undefined);
          for (const [name, bone, q] of last[i]) {
            if (!reset && !(q.angleTo(bone.quaternion) < Math.PI / 2)) throw Error([seed, f, i, name, 'jump'].join(' '));
            q.copy(bone.quaternion);
          }
          if (hit?.player === i) {
            rallyContacts++;
            const gap = a.racketHead.getWorldPosition(preview.ball.clone()).distanceTo(hit.p);
            if (!(gap < 0.1)) throw Error([seed, f, i, hit.shot, 'gap', gap].join(' '));
            largestGap = Math.max(largestGap, gap);
          }
        });
      }
    }
    return { demos: demos.length, frames, contacts, worstHit, worstServe, rallyContacts, largestGap };
  });
  console.log('Motion sweep passed', report);
  // The inspector should leave the title, setup choice and match actors untouched.
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.__squash?.ready && window.__squash.state().model === 'ready');
  const preview = async (key, label) => {
    await page.keyboard.press(key);
    await page.waitForFunction(text => document.querySelector('#rig-preview strong')?.textContent === text, label, { timeout: 3000 });
  };
  await preview('F9', 'Neutral A-pose');
  await preview('Shift+F9', 'Right · Thumb opposition');
  await preview('m', 'Left · Thumb opposition');
  await preview('b', 'Bind pose');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.__squash.state().screen), 'title');
  await page.keyboard.press('Enter');
  await page.click('#scr-menu [data-go="setup"]');
  await page.click('#scr-setup [data-character="female"]');
  await preview('F9', 'Neutral A-pose');
  await preview('F9', 'Racket grip');
  await preview('Tab', 'Ready stance');
  await page.keyboard.press('s');
  await page.waitForFunction(() => document.querySelector('#rig-preview small')?.textContent.includes('0.25×'));
  await preview('Shift+F9', 'Bow');
  await preview('Shift+F9', 'Racket flip and catch');
  await preview('Shift+F9', 'Racket twirl');
  await preview('Shift+F9', 'Fist pump');
  await preview('Shift+F9', 'Underarm lob serve');
  await page.keyboard.press('c');
  await page.waitForFunction(() => document.querySelector('#rig-preview code')?.textContent.includes('Contact'));
  await page.keyboard.press('g');
  await page.keyboard.press('Period');
  await page.waitForFunction(() => document.querySelector('#rig-preview small')?.textContent.includes('73 of'));
  await preview('Tab', 'Racket grip');
  await page.keyboard.press('Escape');
  await page.click('#scr-setup [data-act="start"]');
  await preview('F9', 'Neutral A-pose');
  await page.keyboard.press('Escape');
  const match = await page.evaluate(() => window.__squash.state());
  assert.deepEqual(match.players.map(p => p.female), [true, false]);
  assert.equal(match.mode, 'paused');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.__squash.state().mode), 'playing');
  assert.deepEqual(errors, []);
  console.log('Rig preview, character selection and resume passed. No browser errors or bone warnings.');
} finally {
  await browser?.close();
  await server.close();
}
