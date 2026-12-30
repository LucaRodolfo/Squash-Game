/**
 * Render the web game's existing Sound methods with Chromium's OfflineAudioContext.
 * Run from the native project: node tools/generate_original_impacts.mjs
 */
import { mkdtemp, writeFile, readFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire, stripTypeScriptTypes } from 'node:module';

const native = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const web = resolve(native, '..');
const require = createRequire(join(web, 'package.json'));
const { _electron } = require('playwright');
const transpile = async (name) => stripTypeScriptTypes(
  (await readFile(join(web, 'src', name), 'utf8'))
    .replace(/^import .*;$/gm, '')
    .replace(/^export /gm, ''),
  { mode: 'strip' },
);

const temporary = await mkdtemp(join(tmpdir(), 'squash-impact-render-'));
const entry = join(temporary, 'main.cjs');
await writeFile(entry, `
  const { app, BrowserWindow } = require('electron');
  app.whenReady().then(() => {
    const window = new BrowserWindow({show: false});
    window.loadURL('about:blank');
  });
`);
let app;
try {
  app = await _electron.launch({ executablePath: require('electron'), args: [entry] });
  const page = await app.firstWindow();
  const source = await Promise.all([transpile('audio.ts'), transpile('courtSound.ts'), transpile('samples.worker.ts')]);
  const { groups: output, worstError } = await page.evaluate(async ([audioSource, courtSource, workerSource]) => {
    // The imported dependencies are used only by browser startup/footwork.
    // Render the original impact methods without starting the live game.
    const Sound = new Function(audioSource + '\nreturn Sound;')();
    const { strike, rubber } = new Function(courtSource + '\nreturn { strike, rubber };')();
    const rate = 48000;
    const variants = 3;
    // Reproducible noise; its distribution and the random source offsets match the game.
    let seed = 0x8594832;
    Math.random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    // Generate the same palette and noise buffer as the game's actual worker.
    let palette;
    const worker = { postMessage: (message) => { palette = message; } };
    new Function('strike', 'rubber', 'self', workerSource)(strike, rubber, worker);
    worker.onmessage({data: rate});
    const { strikes, noise } = palette;
    const groups = {};
    let worstError = 0;
    function encode(samples) {
      let peak = 0;
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
      if (!(peak > 0)) throw new Error('Empty synthesized impact');
      const bytes = new Uint8Array(samples.length * 2);
      const view = new DataView(bytes.buffer);
      for (let i = 0; i < samples.length; i++) {
        const normalized = samples[i] / peak;
        view.setInt16(i * 2, Math.round(normalized * 32767), true);
        // Compare reconstructed PCM against the actual browser render.
        worstError = Math.max(worstError, Math.abs(normalized - view.getInt16(i * 2, true) / 32767));
      }
      let binary = '';
      for (let i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }
      return { pcm: btoa(binary), peak, frames: samples.length };
    }

    async function render(method, speed, duration) {
      const context = new OfflineAudioContext(1, Math.round(rate * duration), rate);
      const sound = new Sound();
      // Sound only exposes methods for a running AudioContext. Offline rendering
      // schedules the same nodes synchronously at t=0.
      sound.ctx = new Proxy(context, {
        get(target, key) {
          if (key === 'state') return 'running';
          const value = Reflect.get(target, key, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      sound.master = context.createGain();
      // Render before the game's global output gain/compressor, so native
      // volume controls and simultaneous SFX still apply.
      sound.master.connect(context.destination);
      sound.noise = context.createBuffer(1, noise.length, rate);
      sound.noise.copyToChannel(noise, 0);
      sound[method](speed);
      return encode((await context.startRendering()).getChannelData(0));
    }

    for (const [key, method, max, duration] of [
      ['wall', 'wall', 30, .155],
      ['floor', 'floor', 10, .128],
      ['tin', 'tin', 0, .52],
      ['nick', 'rollingNick', 0, .34],
    ]) {
      const samples = [];
      for (let step = 0; step <= max * 10; step++) {
        for (let take = 0; take < variants; take++) {
          samples.push(await render(method, step / 10, duration));
        }
      }
      groups[key] = { rate, samples };
    }
    groups.strike = {
      rate: 32000,
      samples: strikes.map(encode),
    };
    if (worstError > 0.5 / 32767 + Number.EPSILON) {
      throw new Error('PCM reconstruction exceeds half of one 16-bit quantization step');
    }
    return { groups, worstError };
  }, source);

  console.log('Maximum normalized source-to-PCM sample error:', worstError);

  // Use ordinary mono PCM WAV atlases. The companion manifest records clip
  // boundaries and the original floating-point peaks for lossless gain scaling.
  const manifest = {};
  for (const [key, group] of Object.entries(output)) {
    const chunks = [];
    let offset = 0;
    manifest[key] = [];
    for (const sample of group.samples) {
      chunks.push(Buffer.from(sample.pcm, 'base64'));
      manifest[key].push([offset, sample.frames, sample.peak]);
      offset += sample.frames;
    }
    const pcm = Buffer.concat(chunks);
    const header = Buffer.alloc(44);
    header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4);
    header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
    header.writeUInt32LE(group.rate, 24); header.writeUInt32LE(group.rate * 2, 28);
    header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
    header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
    const path = join(native, 'assets/audio/sfx', 'original-' + key + '.wav');
    await writeFile(path, Buffer.concat([header, pcm]));
    console.log(key, group.samples.length, pcm.length, 'PCM bytes');
  }
  await writeFile(join(native, 'scripts/audio/OriginalImpactManifest.gd'),
    '# Generated by tools/generate_original_impacts.mjs from the original web audio.\n' +
    'extends RefCounted\n\nconst CLIPS := {\n' +
    Object.entries(manifest).map(([key, records]) =>
      '\t' + JSON.stringify(key) + ': [\n' +
      records.map(record => '\t\t' + JSON.stringify(record) + ',\n').join('') +
      '\t],\n',
    ).join('') + '}\n');
} finally {
  if (app) await app.close();
  await unlink(entry);
  await rmdir(temporary);
}

