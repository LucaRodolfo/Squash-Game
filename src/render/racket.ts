import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const white = 0xf5f7fb, carbon = 0x172031, lime = 0xb8f337;
const tau = Math.PI * 2;
const centre = -0.47, height = 0.153, width = 0.096;

// Coordinates in metres, with the palm at the origin and the tip along -Y.
function rim(angle: number): THREE.Vector3 {
  const t = Math.cos(angle);
  return new THREE.Vector3(width * Math.sin(angle) * (1 + 0.15 * t), centre - height * t, 0);
}

function frame(): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  // Bake the facets so both the unlit menu portrait and the court use the same finish.
  function paint(g: THREE.BufferGeometry, color: number | ((i: number) => number)) {
    const normals = g.getAttribute('normal');
    const rgb = new THREE.BufferAttribute(new Float32Array(normals.count * 3), 3);
    const c = new THREE.Color();
    for (let i = 0; i < normals.count; i++) {
      c.set(typeof color === 'number' ? color : color(i));
      const front = Math.abs(normals.getZ(i));
      c.multiplyScalar(front > 0.8 ? 1 : front > 0.35 ? 0.79 : 0.52);
      rgb.setXYZ(i, c.r, c.g, c.b);
    }
    g.setAttribute('color', rgb);
    parts.push(g);
  }
  function sleeve(start: number, end: number, r1: number, r2: number, color: number) {
    paint(new THREE.CylinderGeometry(r1, r2, end - start, 10).translate(0, -(start + end) / 2, 0), color);
  }
  sleeve(-0.063, -0.048, 0.018, 0.016, white);
  sleeve(-0.048, 0.1, 0.016, 0.0145, white);
  // A continuous winding follows the taper of the grip.
  const wrap = Array.from({ length: 145 }, (_, i) => {
    const t = i / 144, a = t * tau * 9, r = 0.016 - 0.0015 * t;
    return new THREE.Vector3(r * Math.cos(a), 0.042 - t * 0.135, r * Math.sin(a));
  });
  paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(wrap), 144, 0.00085, 4), 0xc3cddd);
  sleeve(0.1, 0.119, 0.0145, 0.009, white);
  sleeve(0.119, 0.226, 0.009, 0.008, white);
  sleeve(0.119, 0.147, 0.0093, 0.009, carbon);
  sleeve(0.14, 0.145, 0.0095, 0.0095, lime);

  for (const side of [-1, 1]) {
    const fork = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.218, 0), new THREE.Vector3(side * 0.007, -0.255, 0),
      new THREE.Vector3(side * 0.033, -0.32, 0), rim(side * 2.35),
    ]);
    paint(new THREE.TubeGeometry(fork, 32, 0.0068, 8), i => {
      const row = Math.floor(i / 9);
      if (side < 0 || row < 3 || row > 26) return white;
      return row === 20 || row === 22 ? lime : row % 5 === 0 ? white : carbon;
    });
  }

  const curve = new THREE.CatmullRomCurve3(Array.from({ length: 48 }, (_, i) => rim(tau * i / 48)), true);
  const hoop = new THREE.TubeGeometry(curve, 96, 0.006, 8, true);
  hoop.scale(1, 1, 1.48);
  paint(hoop, i => {
    const row = Math.floor(i / 9), arc = Math.min(row, 96 - row);
    if (arc === 13 || arc === 30) return lime;
    if (arc < 22) return arc < 9 || arc > 15 ? carbon : 0x727f92;
    return arc === 29 || arc === 31 ? carbon : white;
  });
  const mesh = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshBasicMaterial({ vertexColors: true }));
  mesh.castShadow = true;
  return mesh;
}

function stringBed(): THREE.Mesh {
  // A mipmapped grid stays legible at match distance without shimmering.
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 768;
  const ctx = canvas.getContext('2d')!;
  ctx.strokeStyle = '#c8d6de';
  ctx.lineWidth = 3.5;
  for (let i = 0; i < 14; i++) {
    const x = 256 + (i - 6.5) * 35;
    ctx.moveTo(x, 0); ctx.lineTo(x, 768);
  }
  for (let i = 0; i < 18; i++) {
    const y = 384 + (i - 8.5) * 41;
    ctx.moveTo(0, y); ctx.lineTo(512, y);
  }
  ctx.stroke();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const bed = new THREE.CircleGeometry(1, 64);
  const pos = bed.getAttribute('position'), uv = bed.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    const p = i ? rim(tau * (i - 1) / 64) : new THREE.Vector3(0, centre, 0);
    pos.setXYZ(i, p.x, p.y, 0);
    uv.setXY(i, 0.5 + p.x / 0.2, 0.5 + (p.y - centre) / (2 * height));
  }
  return new THREE.Mesh(bed, new THREE.MeshBasicMaterial({
    map, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  }));
}

let template: THREE.Group | undefined;
export function buildRacket(model?: THREE.Group): THREE.Group {
  // The FBX conversion bakes the fitted bed as a child of the frame.
  // Clones share geometry and materials. Retain the built-in fallback for offline load failures.
  if (model) return model.clone();
  if (!template) {
    template = new THREE.Group();
    template.name = 'Squash racket';
    template.add(frame(), stringBed());
  }
  return template.clone();
}
