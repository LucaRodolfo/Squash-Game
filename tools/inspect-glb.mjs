// Prints the structure of a .glb file: nodes, skeleton, animations, materials, bounds.
// Usage: node tools/inspect-glb.mjs <path-to-glb>
import fs from 'node:fs';

const file = process.argv[2];
const buf = fs.readFileSync(file);
if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB file');
const version = buf.readUInt32LE(4);
const jsonLen = buf.readUInt32LE(12);
const json = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
const nodes = json.nodes ?? [];

console.log('glTF version', version, '| generator:', json.asset?.generator, '| extensions:', (json.extensionsUsed ?? []).join(', ') || 'none');
console.log('scenes:', (json.scenes ?? []).map((s) => `${s.name ?? '?'} roots=[${s.nodes.map((n) => nodes[n].name).join(', ')}]`).join(' | '));

// --- world matrices (column-major 4x4)
const mul = (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
const local = (n) => {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
};
const world = new Array(nodes.length);
const parent = new Array(nodes.length).fill(-1);
const walk = (i, m) => { world[i] = mul(m, local(nodes[i])); for (const c of nodes[i].children ?? []) { parent[c] = i; walk(c, world[i]); } };
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
for (const s of json.scenes ?? []) for (const r of s.nodes) walk(r, I);
const apply = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];

// --- node tree
console.log('\nNODE TREE (name [mesh/skin] translation rotation scale)');
const fmt = (a) => (a ? '[' + a.map((v) => +v.toFixed(3)).join(', ') + ']' : '-');
const show = (i, d) => {
  const n = nodes[i];
  const tag = (n.mesh !== undefined ? ` <mesh ${json.meshes[n.mesh].name ?? n.mesh}>` : '') + (n.skin !== undefined ? ` <skin ${n.skin}>` : '');
  console.log(`${'  '.repeat(d)}${n.name ?? '(unnamed ' + i + ')'}${tag}  t=${fmt(n.translation)} r=${fmt(n.rotation)} s=${fmt(n.scale)}`);
  for (const c of n.children ?? []) show(c, d + 1);
};
for (const s of json.scenes ?? []) for (const r of s.nodes) show(r, 0);

// --- skins
console.log('\nSKINS');
for (const [si, s] of (json.skins ?? []).entries()) {
  console.log(`skin ${si} "${s.name ?? ''}" joints=${s.joints.length} skeleton root=${s.skeleton !== undefined ? nodes[s.skeleton].name : '-'}`);
  console.log('  ' + s.joints.map((j) => nodes[j].name).join(', '));
  console.log('  joint world positions (rest pose):');
  for (const j of s.joints) console.log(`    ${nodes[j].name.padEnd(28)} ${fmt(apply(world[j], [0, 0, 0]))}  parent=${parent[j] >= 0 ? nodes[parent[j]].name : '-'}`);
}

// --- meshes and bounds
console.log('\nMESHES');
let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
for (const [ni, n] of nodes.entries()) {
  if (n.mesh === undefined) continue;
  const mesh = json.meshes[n.mesh];
  for (const [pi, prim] of mesh.primitives.entries()) {
    const acc = json.accessors[prim.attributes.POSITION];
    const attrs = Object.keys(prim.attributes).join(',');
    const mat = prim.material !== undefined ? json.materials[prim.material].name : '-';
    console.log(`node "${n.name}" mesh "${mesh.name}" prim ${pi}: verts=${acc.count} tris=${prim.indices !== undefined ? json.accessors[prim.indices].count / 3 : '?'} material="${mat}" attrs=${attrs}`);
    console.log(`   local min=${fmt(acc.min)} max=${fmt(acc.max)} skinned=${n.skin !== undefined}`);
    // a skinned mesh is placed by its joints, not its node: its bind-pose vertices are already in skeleton space
    const m = n.skin !== undefined ? I : world[ni];
    for (const cx of [acc.min[0], acc.max[0]]) for (const cy of [acc.min[1], acc.max[1]]) for (const cz of [acc.min[2], acc.max[2]]) {
      const p = apply(m, [cx, cy, cz]);
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
    }
  }
}
console.log(`\nBOUNDS (bind pose, skinned meshes taken in skeleton space)\n  min=${fmt(lo)} max=${fmt(hi)}\n  size x=${(hi[0] - lo[0]).toFixed(3)} y=${(hi[1] - lo[1]).toFixed(3)} z=${(hi[2] - lo[2]).toFixed(3)}`);

// --- materials and textures
console.log('\nMATERIALS');
for (const m of json.materials ?? []) {
  const p = m.pbrMetallicRoughness ?? {};
  const tex = (t) => (t ? `tex${t.index}` : '-');
  console.log(`"${m.name}" base=${fmt(p.baseColorFactor)} map=${tex(p.baseColorTexture)} metallic=${p.metallicFactor ?? 1} rough=${p.roughnessFactor ?? 1} mrMap=${tex(p.metallicRoughnessTexture)} normal=${tex(m.normalTexture)} ao=${tex(m.occlusionTexture)} emissive=${tex(m.emissiveTexture)} alpha=${m.alphaMode ?? 'OPAQUE'} doubleSided=${!!m.doubleSided}`);
}
console.log('TEXTURES/IMAGES');
for (const [i, t] of (json.textures ?? []).entries()) {
  const img = json.images[t.source];
  const bv = img.bufferView !== undefined ? json.bufferViews[img.bufferView] : null;
  console.log(`tex${i} -> image "${img.name ?? ''}" ${img.mimeType ?? img.uri ?? ''} ${bv ? (bv.byteLength / 1024).toFixed(0) + ' KB' : ''}`);
}

// --- animations
console.log('\nANIMATIONS: ' + (json.animations ?? []).length);
for (const a of json.animations ?? []) {
  let tMax = 0;
  for (const s of a.samplers) tMax = Math.max(tMax, json.accessors[s.input].max?.[0] ?? 0);
  const targets = new Set(a.channels.map((c) => nodes[c.target.node].name));
  const paths = new Set(a.channels.map((c) => c.target.path));
  console.log(`"${a.name}" duration=${tMax.toFixed(2)}s channels=${a.channels.length} bones=${targets.size} paths=${[...paths].join('/')}`);
}
