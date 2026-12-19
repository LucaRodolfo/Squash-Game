// node tools/web-racket.mjs — fit the stringbed once, before shipping the GLB.
import { readdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const folder = 'New Racket';
const sub = (await readdir(folder)).find(n => n.endsWith('_fbx'));
const base = '/' + folder + '/' + sub + '/' + (await readdir(folder + '/' + sub)).find(n => n.endsWith('.fbx')).slice(0, -4);
const server = await createServer({ server: { host: '127.0.0.1', port: 4852, open: false } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: 'msedge' }).catch(() => chromium.launch());
  const page = await browser.newPage();
  await page.route('**/convert.html', r => r.fulfill({ contentType: 'text/html', body: '<body></body>' }));
  await page.goto(server.resolvedUrls.local[0] + 'convert.html');
  const { file, report } = await page.evaluate(async base => {
    const T = await import('/node_modules/three/build/three.module.js');
    const { FBXLoader } = await import('/node_modules/three/examples/jsm/loaders/FBXLoader.js');
    const { GLTFExporter } = await import('/node_modules/three/examples/jsm/exporters/GLTFExporter.js');
    const { mergeVertices, mergeGeometries } = await import('/node_modules/three/examples/jsm/utils/BufferGeometryUtils.js');
    const manager = new T.LoadingManager();
    manager.addHandler(/\.png$/i, { setPath() {}, load: () => new T.Texture() });
    const source = new FBXLoader(manager).parse(await (await fetch(base + '.fbx')).arrayBuffer(), '');
    const mesh = source.getObjectByProperty('isMesh', true);
    // Use mesh-local coordinates. The FBX parent has a 100x unit conversion.
    const geometry = mergeVertices(mesh.geometry, 1e-7);
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    const frame = new T.Mesh(geometry, new T.MeshBasicMaterial({ side: T.DoubleSide }));
    frame.name = 'Frame';
    const ray = new T.Raycaster();
    function hits(origin, axis, sign) {
      ray.set(origin, new T.Vector3().setComponent(axis, sign));
      return ray.intersectObject(frame).map(h => h.point.getComponent(axis));
    }
    // The head is at +Y. First crossing towards the handle is the bridge,
    // even though the throat below it is also an opening.
    const mid = new T.Vector3(0, max.y * 0.6, 0);
    const bottom = hits(mid, 1, -1)[0], top = hits(mid, 1, 1)[0];
    mid.y = (top + bottom) / 2;
    const left = hits(mid, 0, -1)[0], right = hits(mid, 0, 1)[0];
    mid.x = (left + right) / 2;
    if (!(bottom > 0 && left < 0 && right > 0 && top > mid.y)) throw Error('Unexpected hoop orientation');
    // Preserve the calibrated grip, string center and reach on both avatars.
    const scale = (0.47 + 0.063) / (mid.y - min.y);
    const radius = 0.00135 / scale;
    const parts = [];
    let maxOffset = 0, minDepth = Infinity;
    function string(axis, offset) {
      const transverse = 1 - axis;
      const origin = mid.clone().setComponent(transverse, offset);
      // Open ends terminate just under the inner wall. Fit every vertex of
      // each octagonal end separately, including on steep parts of the taper.
      const tube = new T.CylinderGeometry(radius, radius, 1, 8, 1, true);
      if (axis === 0) tube.rotateZ(-Math.PI / 2);
      const pos = tube.attributes.position;
      for (const sign of [-1, 1]) {
        const [inner, outer] = hits(origin, axis, sign);
        const sample = origin.clone().setComponent(axis, (inner + outer) / 2);
        sample.z = min.z - 1;
        const [back, front] = hits(sample, 2, 1);
        maxOffset = Math.max(maxOffset, scale * Math.abs(front + back) / 2);
        minDepth = Math.min(minDepth, scale * (front - back));
      }
      for (let i = 0; i < pos.count; i++) {
        const p = new T.Vector3().fromBufferAttribute(pos, i);
        const sign = Math.sign(p.getComponent(axis));
        p.setComponent(axis, 0).add(origin);
        const [inner, outer] = hits(p, axis, sign);
        if (!((outer - inner) * sign * scale > 0.002)) throw Error('String missed rim');
        p.setComponent(axis, inner + sign * 0.00045 / scale);
        pos.setXYZ(i, p.x, p.y, p.z);
      }
      parts.push(tube);
    }
    for (let i = 1; i <= 14; i++) string(1, T.MathUtils.lerp(left, right, i / 15));
    for (let i = 1; i <= 18; i++) string(0, T.MathUtils.lerp(bottom, top, i / 19));
    if (!(maxOffset < 0.0005 && minDepth > 0.005)) throw Error('Asymmetric or thin rim ' + maxOffset);
    const bed = new T.Mesh(mergeGeometries(parts), new T.MeshBasicMaterial({ color: 0xe6fbff }));
    bed.name = 'Stringbed';
    frame.add(bed);
    for (const g of [geometry, bed.geometry]) {
      g.translate(-mid.x, -mid.y, 0).rotateX(Math.PI).scale(scale, scale, scale).translate(0, -0.47, 0);
    }
    const img = new Image();
    img.src = base + '.png';
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, 512, 512);
    const albedo = new T.CanvasTexture(canvas);
    albedo.colorSpace = T.SRGBColorSpace;
    frame.material.map = albedo;
    // Bake two shade bands so the frame also reads in the unlit portraits.
    const normal = geometry.attributes.normal;
    const colors = new T.BufferAttribute(new Float32Array(normal.count * 3), 3);
    for (let i = 0; i < normal.count; i++) {
      const shade = Math.abs(normal.getZ(i)) > 0.45 ? 1 : 0.64;
      colors.setXYZ(i, shade, shade, shade);
    }
    geometry.setAttribute('color', colors);
    frame.material.vertexColors = true;
    const glb = await new GLTFExporter().parseAsync(frame, { binary: true });
    const reader = new FileReader();
    const file = await new Promise(resolve => {
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.readAsDataURL(new Blob([glb]));
    });
    return { file, report: { left, right, bottom, top, scale, minDepth, maxOffset, strings: parts.length } };
  }, base);
  await writeFile('public/models/racket.web.glb', Buffer.from(file, 'base64'));
  console.log(report);
} finally {
  await browser?.close();
  await server.close();
}
