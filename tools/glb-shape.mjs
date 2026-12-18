// Prints the silhouette of a static .glb mesh in height slices (to work out its pose) and
// saves its first texture as a PNG. Usage: node tools/glb-shape.mjs <glb> <out.png>
import fs from 'node:fs';

const buf = fs.readFileSync(process.argv[2]);
const jsonLen = buf.readUInt32LE(12);
const json = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
const bin = buf.slice(20 + jsonLen + 8);
const view = (i) => { const v = json.bufferViews[i]; return bin.slice(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength); };
const img = json.images[0];
if (process.argv[3]) fs.writeFileSync(process.argv[3], view(img.bufferView));

const prim = json.meshes[0].primitives[0];
const acc = json.accessors[prim.attributes.POSITION];
const bv = json.bufferViews[acc.bufferView];
const stride = bv.byteStride ?? 12;
const off = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
const P = [];
for (let i = 0; i < acc.count; i++) P.push([bin.readFloatLE(off + i * stride), bin.readFloatLE(off + i * stride + 4), bin.readFloatLE(off + i * stride + 8)]);
const nacc = json.accessors[prim.attributes.NORMAL];
const nbv = json.bufferViews[nacc.bufferView];
const noff = (nbv.byteOffset ?? 0) + (nacc.byteOffset ?? 0), nstride = nbv.byteStride ?? 12;

console.log('height slices: y range | x extent | z extent | clusters along x (gaps > 4 cm)');
for (let y = 1.85; y > 0; y -= 0.05) {
  const s = P.filter((p) => p[1] <= y && p[1] > y - 0.05);
  if (!s.length) continue;
  const xs = s.map((p) => p[0]).sort((a, b) => a - b);
  const zs = s.map((p) => p[2]);
  const clusters = [];
  let a = xs[0], prev = xs[0];
  for (const x of xs) { if (x - prev > 0.04) { clusters.push([a, prev]); a = x; } prev = x; }
  clusters.push([a, prev]);
  console.log(`${(y - 0.05).toFixed(2)}-${y.toFixed(2)} | x ${xs[0].toFixed(2)}..${xs[xs.length - 1].toFixed(2)} | z ${Math.min(...zs).toFixed(2)}..${Math.max(...zs).toFixed(2)} | ${clusters.map((c) => `[${c[0].toFixed(2)},${c[1].toFixed(2)}]`).join(' ')} n=${s.length}`);
}
// which way does it face? compare the front (+z) and back (-z) of the head and of the feet
const head = P.filter((p) => p[1] > 1.6);
const feet = P.filter((p) => p[1] < 0.06);
const mean = (a, k) => a.reduce((t, p) => t + p[k], 0) / a.length;
console.log(`head centre z=${mean(head, 2).toFixed(3)} x=${mean(head, 0).toFixed(3)} | feet: z ${Math.min(...feet.map((p) => p[2])).toFixed(3)}..${Math.max(...feet.map((p) => p[2])).toFixed(3)} mean z=${mean(feet, 2).toFixed(3)}`);
const torso = P.filter((p) => p[1] > 1.0 && p[1] < 1.4 && Math.abs(p[0]) < 0.2);
console.log(`torso z ${Math.min(...torso.map((p) => p[2])).toFixed(3)}..${Math.max(...torso.map((p) => p[2])).toFixed(3)}`);
// PNG size
const png = view(img.bufferView);
console.log(`texture ${png.readUInt32BE(16)} x ${png.readUInt32BE(20)}`);
