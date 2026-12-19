// Run after Blender export. Repack only embedded PNGs, retaining all accessors and transforms.
import { chromium } from 'playwright';
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const folder = 'public/models/courts';
const backup = join(tmpdir(), 'bageled-exports-' + Date.now());
await mkdir(backup);
console.log('Original exports:', backup);
const browser = await chromium.launch({ channel: 'msedge' }).catch(() => chromium.launch());
try {
  const page = await browser.newPage();
  for (const file of await readdir(folder)) {
    if (!file.endsWith('.glb')) continue;
    const path = join(folder, file);
    const raw = await readFile(path);
    const end = 20 + raw.readUInt32LE(12);
    const gltf = JSON.parse(raw.toString('utf8',20,end));
    if (!gltf.images?.some(i => i.mimeType === 'image/png')) continue;
    const bin = raw.subarray(end + 8);
    const chunks = [];
    let offset = 0;
    for (const [index,view] of gltf.bufferViews.entries()) {
      const start = view.byteOffset ?? 0;
      let data = bin.subarray(start,start+view.byteLength);
      const image = gltf.images.find(i => i.bufferView === index);
      if (image?.mimeType === 'image/png') {
        const encoded = await page.evaluate(async b64 => {
          const img = new Image();
          img.src = 'data:image/png;base64,' + b64;
          await img.decode();
          const canvas = document.createElement('canvas');
          canvas.width = img.width;
          canvas.height = img.height;
          canvas.getContext('2d').drawImage(img,0,0);
          return canvas.toDataURL('image/webp',.94).split(',')[1];
        },data.toString('base64'));
        const webp = Buffer.from(encoded,'base64');
        assert.equal(webp.toString('ascii',8,12),'WEBP');
        if (webp.length < data.length) {
          data = webp;
          image.mimeType = 'image/webp';
          for (const texture of gltf.textures) {
            if (texture.source !== gltf.images.indexOf(image)) continue;
            texture.extensions ??= {};
            texture.extensions.EXT_texture_webp = {source:texture.source};
            delete texture.source;
          }
          for(const field of ['extensionsRequired','extensionsUsed']){
            gltf[field] ??= [];
            if(!gltf[field].includes('EXT_texture_webp')) gltf[field].push('EXT_texture_webp');
          }
        }
      }
      view.byteOffset = offset;
      view.byteLength = data.length;
      const pad = (4-data.length%4)%4;
      chunks.push(data,Buffer.alloc(pad));
      offset += data.length+pad;
    }
    gltf.buffers[0].byteLength = offset;
    const json = Buffer.from(JSON.stringify(gltf));
    const header = Buffer.alloc(20+Math.ceil(json.length/4)*4+8,32);
    raw.copy(header,0,0,20);
    header.writeUInt32LE(header.length+offset,8);
    header.writeUInt32LE(header.length-28,12);
    json.copy(header,20);
    header.writeUInt32LE(offset,header.length-8);
    header.writeUInt32LE(0x004e4942,header.length-4);
    await writeFile(join(backup,file),raw);
    await writeFile(path,Buffer.concat([header,...chunks]));
    console.log(file, raw.length, header.length+offset);
  }
} finally {await browser.close()}
