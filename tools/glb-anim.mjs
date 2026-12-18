// Prints, for each animation clip in a .glb, how one bone's translation moves over the clip
// (to spot root motion). Usage: node tools/glb-anim.mjs <glb> [boneName]
import fs from 'node:fs';

const buf = fs.readFileSync(process.argv[2]);
const bone = process.argv[3] ?? 'mixamorig:Hips';
const jsonLen = buf.readUInt32LE(12);
const json = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
const bin = buf.slice(20 + jsonLen + 8);
const read = (ai) => {
  const a = json.accessors[ai];
  const bv = json.bufferViews[a.bufferView];
  const n = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type];
  const off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const stride = bv.byteStride ?? n * 4;
  const out = [];
  for (let i = 0; i < a.count; i++) { const v = []; for (let k = 0; k < n; k++) v.push(bin.readFloatLE(off + i * stride + k * 4)); out.push(v); }
  return out;
};
for (const anim of json.animations ?? []) {
  for (const ch of anim.channels) {
    if (json.nodes[ch.target.node].name !== bone) continue;
    const s = anim.samplers[ch.sampler];
    const t = read(s.input).map((v) => v[0]);
    const v = read(s.output);
    const f = (a) => '[' + a.map((x) => x.toFixed(2)).join(', ') + ']';
    const lo = v[0].map((_, k) => Math.min(...v.map((r) => r[k])));
    const hi = v[0].map((_, k) => Math.max(...v.map((r) => r[k])));
    console.log(`${anim.name} ${bone} ${ch.target.path}: keys=${t.length} t=${t[0].toFixed(2)}..${t[t.length - 1].toFixed(2)} interp=${s.interpolation ?? 'LINEAR'}\n   first=${f(v[0])} last=${f(v[v.length - 1])}\n   min=${f(lo)} max=${f(hi)}`);
  }
}
