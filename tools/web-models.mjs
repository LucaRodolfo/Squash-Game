// Build the two runtime rigs from the artist exports and the existing gait clips.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { rigMap } from '../src/render/rigMap.ts';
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

function rotations(g) {
  const world = [];
  function visit(id, parent) {
    const node = g.nodes[id];
    const q = parent.clone().multiply(new Quaternion(...(node.rotation ?? []))).normalize();
    world[id] = q;
    for (const child of node.children ?? []) visit(child, q);
  }
  for (const root of g.scenes[g.scene ?? 0].nodes) visit(root, new Quaternion());
  return world;
}

// The source auto-weights blend between neighbouring fingers, even at the
// tips. Below the webbing, each digit is a separate connected surface.
// Weld UV seams for classification only. Keep the original mesh and palm.
function isolateDigits(g, views, character) {
  const skin = g.skins[0], names = rigMap(character);
  const mesh = g.meshes[0].primitives[0];
  function attribute(id, Type) {
    const a = g.accessors[id], bytes = views[a.bufferView];
    assert(!a.byteOffset && !g.bufferViews[a.bufferView].byteStride);
    return new Type(bytes.buffer, bytes.byteOffset, bytes.length / Type.BYTES_PER_ELEMENT);
  }
  const pos = attribute(mesh.attributes.POSITION, Float32Array);
  const joint = attribute(mesh.attributes.JOINTS_0, Uint8Array);
  const weight = attribute(mesh.attributes.WEIGHTS_0, Float32Array);
  const triangles = attribute(mesh.indices, Uint16Array);
  const matrices = attribute(skin.inverseBindMatrices, Float32Array);
  const cut = character === 'boy' ? 0.914 : 0.922;
  const smooth = MathUtils.smoothstep;
  for (const side of ['Right', 'Left']) {
    const parent = new Map(), seams = new Map();
    function find(i) {
      const p = parent.get(i);
      if (p === i) return i;
      const root = find(p);
      parent.set(i, root);
      return root;
    }
    for (let i = 0; i < pos.length / 3; i++) {
      const [x, y, z] = pos.subarray(i * 3, i * 3 + 3);
      if (y >= cut || y < 0.8 || x * (side === 'Right' ? -1 : 1) < 0.34) continue;
      const key = [x, y, z].map(n => n.toFixed(5)).join();
      parent.set(i, seams.get(key) ?? i);
      seams.set(key, i);
    }
    for (let t = 0; t < triangles.length; t += 3) {
      let first;
      for (let j = t; j < t + 3; j++) {
        const id = triangles[j];
        if (!parent.has(id)) continue;
        first ??= id;
        parent.set(find(id), find(first));
      }
    }
    const groups = new Map();
    for (const i of parent.keys()) {
      const root = find(i);
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root).push(i);
    }
    const meanZ = ids => ids.reduce((sum, i) => sum + pos[3*i + 2], 0) / ids.length;
    const fingers = [...groups.values()].filter(ids => ids.length > 10 && ids.some(i => pos[3*i + 1] < 0.89))
      .sort((a, b) => meanZ(b) - meanZ(a));
    assert.equal(fingers.length, 4);
    fingers.forEach((ids, i) => {
      const digit = ['Index', 'Middle', 'Ring', 'Pinky'][i];
      const bones = ['Proximal', 'Intermediate', 'Distal'].map(part =>
        skin.joints.findIndex(n => g.nodes[n].name === names[side + digit + part]));
      const [, pip, dip] = bones.map(n => new Matrix4().fromArray(matrices, n * 16).invert().elements[13]);
      for (const id of ids) {
        const y = pos[id * 3 + 1];
        const mix = 1 - smooth(y, cut - 0.014, cut);
        const distal = 1 - smooth(y, dip - 0.012, dip + 0.012);
        const proximal = smooth(y, pip - 0.012, pip + 0.012);
        const weights = new Map();
        for (let k = id * 4; k < id * 4 + 4; k++) weights.set(joint[k], weight[k] * (1 - mix));
        [proximal, 1 - proximal - distal, distal].forEach((v, j) =>
          weights.set(bones[j], (weights.get(bones[j]) ?? 0) + v * mix));
        const top = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 4);
        const total = top.reduce((sum, [, v]) => sum + v, 0);
        for (let j = 0; j < 4; j++) {
          joint[id * 4 + j] = top[j]?.[0] ?? 0;
          weight[id * 4 + j] = (top[j]?.[1] ?? 0) / total;
        }
      }
    });
  }
}

// Change basis on the original local rotation deltas. Preserve all target limb
// lengths, translating only the hips relative to their bind position.
function retarget(src, g, views, character) {
  const end = 20 + src.readUInt32LE(12);
  const old = JSON.parse(src.subarray(20, end));
  const names = rigMap(character);
  const aliases = character === 'girl' ? { Spine02: 'Spine', Spine01: 'Spine1', Spine: 'Spine2', neck: 'Neck' } : {};
  const from = rotations(old), to = rotations(g);
  function read(id, size) {
    const a = old.accessors[id], v = old.bufferViews[a.bufferView];
    assert(a.componentType === 5126 && !v.byteStride && !a.sparse);
    return new Float32Array(src.buffer, src.byteOffset + end + 8 + (v.byteOffset ?? 0) + (a.byteOffset ?? 0), a.count * size);
  }
  function add(data, size, type) {
    const bufferView = views.push(Buffer.from(data.buffer, data.byteOffset, data.byteLength)) - 1;
    g.bufferViews.push({ buffer: 0, byteLength: data.byteLength });
    const a = { bufferView, componentType: 5126, type, count: data.length / size };
    if (size === 1) { a.min = [data[0]]; a.max = [data.at(-1)]; }
    return g.accessors.push(a) - 1;
  }
  g.animations = old.animations.map(clip => {
    const samplers = [], channels = [], times = new Map();
    for (const { sampler, target } of clip.channels) {
      const { node: id, path } = target;
      const srcNode = old.nodes[id];
      const key = srcNode.name.replace(/^mixamorig:/, '');
      const name = names[aliases[key] ?? key];
      if (!name || !(path === 'rotation' || (key === 'Hips' && path === 'translation'))) continue;
      const node = g.nodes.findIndex(n => n.name === name);
      assert(node >= 0, name);
      const track = clip.samplers[sampler];
      assert((track.interpolation ?? 'LINEAR') === 'LINEAR');
      if (!times.has(track.input)) times.set(track.input, add(read(track.input, 1), 1, 'SCALAR'));
      const size = path === 'rotation' ? 4 : 3;
      const data = read(track.output, size).slice();
      const dst = g.nodes[node];
      if (size === 4) {
        const basis = to[node].clone().invert().multiply(from[id]);
        const left = new Quaternion(...dst.rotation).multiply(basis).multiply(new Quaternion(...srcNode.rotation).invert());
        const right = basis.clone().invert();
        for (let i = 0; i < data.length; i += 4) {
          new Quaternion().fromArray(data, i).premultiply(left).multiply(right).normalize().toArray(data, i);
        }
      } else {
        const rest = new Vector3(...srcNode.translation);
        const hips = new Vector3(...dst.translation);
        for (let i = 0; i < data.length; i += 3) {
          new Vector3().fromArray(data, i).sub(rest).multiplyScalar(hips.y / rest.y).add(hips).toArray(data, i);
        }
      }
      channels.push({ sampler: samplers.length, target: { node, path } });
      samplers.push({ input: times.get(track.input), output: add(data, size, 'VEC' + size) });
    }
    return { name: clip.name, samplers, channels };
  });
}

const browser = await chromium.launch({ channel: 'msedge' }).catch(() => chromium.launch());
try {
  const page = await browser.newPage();
  for (const name of ['player_model_blue', 'player_model_blue_female']) {
    const character = name.endsWith('_female') ? 'girl' : 'boy';
    const file = character === 'boy' ? 'Meshy_AI_Blue_Court_Champion_20261219_character.glb'
      : 'Meshy_AI_Stylized_Female_Squash_Player_20261219_animate.glb';
    const src = await readFile('Models With Fingers/' + file);
    const end = 20 + src.readUInt32LE(12);
    const g = JSON.parse(src.subarray(20, end));
    assert.equal(g.materials.length, 1);
    const mat = g.materials[0];
    const base = mat.pbrMetallicRoughness.baseColorTexture;
    const texture = g.textures[base.index];
    const image = g.images[texture.source];
    const binary = src.subarray(end + 8);
    const views = g.bufferViews.map(v => binary.subarray(v.byteOffset, v.byteOffset + v.byteLength));
    isolateDigits(g, views, character);
    retarget(await readFile('public/models/' + name + '.glb'), g, views, character);
    g.scenes[g.scene ?? 0].extras = { character };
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
