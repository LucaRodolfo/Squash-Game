// Regenerate the browser GLBs after changing the source models. Preserve every
// mesh, bone and animation accessor, repack just the maps used by the cel shader.
import { chromium } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

function chunk(data, type) {
  const result = Buffer.alloc(8 + Math.ceil(data.length / 4) * 4, type === 'JSON' ? 32 : 0);
  result.writeUInt32LE(result.length - 8);
  result.write(type, 4);
  data.copy(result, 8);
  return result;
}

const browser = await chromium.launch({ channel: 'msedge' }).catch(() => chromium.launch());
try {
  const page = await browser.newPage();
  for (const name of ['player_model_blue', 'player_model_blue_female']) {
    const src = await readFile('public/models/' + name + '.glb');
    const end = 20 + src.readUInt32LE(12);
    const g = JSON.parse(src.subarray(20, end));
    assert.equal(g.materials.length, 1);
    const mat = g.materials[0];
    const base = mat.pbrMetallicRoughness.baseColorTexture;
    const texture = g.textures[base.index];
    const image = g.images[texture.source];
    const binary = src.subarray(end + 8);
    const views = g.bufferViews.map(v => binary.subarray(v.byteOffset, v.byteOffset + v.byteLength));
    const encoded = await page.evaluate(async url => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1536 / Math.max(img.width, img.height));
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/webp', 0.94).split(',')[1];
    }, 'data:' + image.mimeType + ';base64,' + views[image.bufferView].toString('base64'));
    views[image.bufferView] = Buffer.from(encoded, 'base64');
    delete mat.normalTexture;
    delete mat.pbrMetallicRoughness.metallicRoughnessTexture;
    const unused = new Set(g.images.filter(i => i !== image).map(i => i.bufferView));
    base.index = 0;
    g.textures = [{ sampler: texture.sampler, extensions: { EXT_texture_webp: { source: 0 } } }];
    g.extensionsUsed = [...new Set([...(g.extensionsUsed ?? []), 'EXT_texture_webp'])];
    g.extensionsRequired = [...new Set([...(g.extensionsRequired ?? []), 'EXT_texture_webp'])];
    g.images = [image];
    image.mimeType = 'image/webp';
    const parts = [], indices = new Map();
    let size = 0;
    g.bufferViews = g.bufferViews.filter((v, i) => {
      if (unused.has(i)) return false;
      indices.set(i, indices.size);
      v.byteOffset = size;
      v.byteLength = views[i].length;
      const pad = (4 - v.byteLength % 4) % 4;
      parts.push(views[i], Buffer.alloc(pad));
      size += v.byteLength + pad;
      return true;
    });
    for (const item of [...g.accessors, image]) {
      assert(indices.has(item.bufferView) && !item.sparse);
      item.bufferView = indices.get(item.bufferView);
    }
    g.buffers[0].byteLength = size;
    const result = Buffer.concat([src.subarray(0, 12), chunk(Buffer.from(JSON.stringify(g)), 'JSON'), chunk(Buffer.concat(parts), 'BIN')]);
    result.writeUInt32LE(result.length, 8);
    await writeFile('public/models/' + name + '.web.glb', result);
    console.log(name, src.length, '->', result.length);
  }
} finally { await browser.close(); }
