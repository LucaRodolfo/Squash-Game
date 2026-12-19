import { NeonHalos, neonColor, railOffset } from './neon';
import * as THREE from 'three';
import { COURT, sideOutHeight } from '../sim/constants';
import { LOOK } from './cel';

export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d') as CanvasRenderingContext2D);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Tiny seeded random so the procedural textures look the same every run. */
export function rand(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function woodTexture(): THREE.CanvasTexture {
  return canvasTexture(1024, 2048, g => {
    const r = rand(7);
    const colors = [LOOK.floorLight, LOOK.floorDark, '#edbc82', '#f1c286', '#e9b77b'];
    const w = 32;
    for (let x = 0; x < 1024; x += w) {
      for (let y = -r() * 380; y < 2048;) {
        const h = 235 + r() * 270;
        g.fillStyle = colors[Math.floor(r() * colors.length)];
        g.fillRect(x, y, w, h + 1);
        for (let j = 0; j < 20; j++) {
          const u = x + 3 + r() * (w - 6), v = y + r() * h * 0.65;
          g.fillStyle = r() < 0.5 ? '#fff3c925' : '#93502315';
          g.beginPath();
          g.ellipse(u, v, 0.4 + r() * 1.7, 9 + r() * h * 0.3, 0.012, 0, Math.PI * 2);
          g.fill();
        }
        g.strokeStyle = LOOK.floorSeam;
        g.strokeRect(x + 0.5, y, w - 1, h);
        y += h;
      }
    }
    // Heel scuffs clustered near the T.
    for (let i = 0; i < 85; i++) {
      g.save();
      g.translate(512 * (r() + r()), 1070 * (r() + r()));
      g.rotate(r() * Math.PI);
      g.strokeStyle = '#71381522';
      g.lineWidth = 1 + r() * 2;
      g.beginPath();
      g.arc(0, 0, 17 + r() * 39, 0, 0.3 + r());
      g.stroke();
      g.restore();
    }
  });
}

type Context = CanvasRenderingContext2D;

function label(g: Context, text: string, x: number, y: number, size: number, color: string) {
  g.fillStyle = color;
  g.font = 'italic 900 ' + size + 'px Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x, y);
}

function stripes(g: Context, x: number, y: number, h: number, color: string, n = 3) {
  g.save();
  g.translate(x, y);
  g.transform(1, 0, -0.42, 1, 0, 0);
  g.fillStyle = color;
  for (let i = 0; i < n; i++) g.fillRect(i * h * 0.32, 0, h * 0.21, h);
  g.restore();
}

// A transparent still of the title screen's bagel.glb, baked into the wall
// so the sign adds no live model, lighting pass or draw call.
const bagelMark = new Image();
bagelMark.src = 'bagel-mark.png';

export function wallTexture(front: boolean): THREE.CanvasTexture {
  const texture = canvasTexture(1024, 1024, g => {
    const gradient = g.createLinearGradient(0, 1024, 0, 0);
    gradient.addColorStop(0, front ? LOOK.wallBottom : LOOK.sideWallBottom);
    gradient.addColorStop(1, front ? LOOK.wallTop : LOOK.sideWallTop);
    g.fillStyle = gradient;
    g.fillRect(0, 0, 1024, 1024);
    const count = front ? 4 : 6;
    for (let i = 1; i < count; i++) {
      const x = Math.round(i * 1024 / count);
      g.fillStyle = '#10254933';
      g.fillRect(x, 0, 2, 1024);
      g.fillStyle = '#efffff35';
      g.fillRect(x + 2, 0, 1, 1024);
    }
    if (!front) return;
    const h = 1024 * (1 - (COURT.FRONT_OUT + COURT.LINE) / COURT.CEILING);
    g.fillStyle = '#081739';
    g.fillRect(0, 0, 1024, h);
    stripes(g, 26, 0, h, '#14448c', 5);
    stripes(g, 823, 0, h, '#14448c', 7);
    label(g, 'BAGELED', 556, 99, 78, 'white');
    g.fillStyle = '#6af4ff';
    g.fillRect(0, 0, 1024, 5);
  });
  if (front) {
    const stamp = () => {
      const g = texture.image.getContext('2d')!;
      g.save();
      g.shadowColor = '#040c2c';
      g.shadowBlur = 5;
      g.shadowOffsetY = 5;
      // Compensate for the wall's wider horizontal scale.
      g.drawImage(bagelMark, 248, 39, 100, 114);
      g.restore();
      texture.needsUpdate = true;
    };
    if (bagelMark.naturalWidth) stamp();
    else bagelMark.addEventListener('load', stamp, { once: true });
  }
  return texture;
}

export function glassTexture(neon: boolean): THREE.CanvasTexture {
  return canvasTexture(1536, 512, g => {
    g.fillStyle = '#abeaff09';
    g.fillRect(0, 0, 1536, 512);
    stripes(g, 144, 0, 512, '#d4faff0d', 2);
    stripes(g, 1508, 0, 512, '#d4faff0c', 2);
    g.fillStyle = neon ? '#ffed6966' : '#ff39455e';
    g.fillRect(0, 0, 1536, 5);
    for (const x of [4, 336, 660, 876, 1200, 1532]) {
      g.fillStyle = '#b8e8ff52';
      g.fillRect(x, 5, 2, 507);
      g.fillStyle = '#10233e38';
      g.fillRect(x - 2, 5, 2, 507);
      for (const y of [15, 493]) {
        g.fillStyle = '#203752ad';
        g.fillRect(x - 10, y, 20, 12);
        g.fillStyle = '#cecfe4df';
        g.fillRect(x - 9, y, 18, 4);
        g.fillRect(x - 6, y + 6, 3, 3);
        g.fillRect(x + 3, y + 6, 3, 3);
      }
    }
  });
}

// One illustrated grandstand shared by the three sides of the arena.
function grandstand(neon: boolean): THREE.CanvasTexture {
  return canvasTexture(2048, 1024, g => {
    const r = rand(19);
    g.fillStyle = '#090e21';
    g.fillRect(0, 0, 2048, 1024);
    for (let row = 0; row < 8; row++) {
      const y = 134 + row * 78;
      for (let i = 0; i < 38; i++) {
        const x = 26 + i * 54;
        if (i % 10 < 2) {
          g.fillStyle = '#235582';
          g.fillRect(x - 26, y + 34, 54, 4);
          continue;
        }
        g.fillStyle = '#24396a';
        g.beginPath();
        g.roundRect(x - 24, y - 21, 48, 60, 9);
        g.fill();
        g.fillStyle = '#111d3c';
        g.fillRect(x - 24, y - 13, 48, 51);
        if (r() < 0.22) continue;
        const head = y - 31 - r() * 22, cx = x + r() * 10 - 5;
        g.fillStyle = '#364875';
        g.beginPath();
        g.arc(cx, head, 15, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#101830';
        g.beginPath();
        g.arc(cx, head + 3, 15, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = ['#111832', '#1d2951', '#163868', '#322850', '#265075'][Math.floor(r() * 5)];
        g.beginPath();
        g.moveTo(cx - 7, head + 10);
        g.lineTo(cx + 7, head + 10);
        g.lineTo(cx + 9, head + 17);
        g.quadraticCurveTo(x + 25, head + 18, x + 26, y + 32);
        g.lineTo(x - 26, y + 32);
        g.quadraticCurveTo(x - 25, head + 18, cx - 9, head + 17);
        g.closePath();
        g.fill();
      }
      g.fillStyle = '#080f24';
      g.fillRect(0, y + 32, 2048, 9);
    }
    const fade = g.createLinearGradient(0, 0, 0, 740);
    fade.addColorStop(0, '#080d20e0');
    fade.addColorStop(1, '#080d2010');
    g.fillStyle = fade;
    g.fillRect(0, 0, 2048, 740);
    g.fillStyle = '#091430';
    g.fillRect(0, 722, 2048, 302);
    stripes(g, 42, 734, 111, '#193e84', 58);
    stripes(g, 48, 864, 160, '#102047', 40);
    for (const x of [762, 1286]) {
      g.fillStyle = '#102655';
      g.fillRect(x - 170, 734, 340, 111);
      label(g, x < 1024 ? 'BAGELED' : neon ? 'NEON 02' : 'COURT  01', x, 795, 39, x < 1024 ? '#bcdfff' : '#ffe554');
    }
    g.fillStyle = '#48caff';
    g.fillRect(0, 728, 2048, 5);
    g.fillStyle = '#2669cc';
    g.fillRect(0, 845, 2048, 6);
  });
}

export function addArena(scene: THREE.Group, neon: boolean): void {
  const { W, HW, L, CEILING, TIN, LINE } = COURT;
  const halos = neon ? new NeonHalos() : null;
  const stands = new THREE.MeshBasicMaterial({ map: grandstand(neon) });
  const panel = new THREE.PlaneGeometry(18, 8);
  for (const side of [-1, 1]) {
    const stand = new THREE.Mesh(panel, stands);
    stand.rotation.y = -side * Math.PI / 2;
    stand.position.set(side * 4.8, 4, 6);
    scene.add(stand);
  }
  const end = new THREE.Mesh(panel, stands);
  end.position.set(0, 4, -3);
  scene.add(end);

  const sponsors = canvasTexture(1024, 64, g => {
    g.fillStyle = '#0c1834';
    g.fillRect(0, 0, 1024, 64);
    stripes(g, 56, 15, 34, '#47d1fe');
    label(g, 'APEX', 155, 35, 41, '#a5bce3');
    label(g, neon ? 'NEON  02' : 'COURT   01', 512, 35, 41, '#ffe657');
    label(g, 'NOVA SPORT', 839, 35, 34, '#a5bce3');
    stripes(g, 997, 15, 34, '#47d1fe', 1);
  });
  const board = new THREE.Mesh(new THREE.BoxGeometry(W, TIN - LINE, 0.03), new THREE.MeshBasicMaterial({ map: sponsors }));
  board.position.set(0, (TIN - LINE) / 2, 0.015);
  scene.add(board);

  // One vertex-coloured batch for the apron, steelwork, rails and LEDs.
  const positions: number[] = [], colors: number[] = [];
  const cube = new THREE.BoxGeometry().toNonIndexed();
  const attr = cube.getAttribute('position');
  const color = new THREE.Color();
  function box(x: number, y: number, z: number, w: number, h: number, d: number, tint: number, tilt = 0) {
    const cos = Math.cos(tilt), sin = Math.sin(tilt);
    color.setHex(tint);
    for (let i = 0; i < attr.count; i++) {
      const dy = h * attr.getY(i), dz = d * attr.getZ(i);
      positions.push(x + w * attr.getX(i), y + dy * cos - dz * sin, z + dy * sin + dz * cos);
      colors.push(color.r, color.g, color.b);
    }
  }
  box(0, -0.065, 5, 24, 0.1, 24, 0x101c3c);
  box(0, CEILING + 0.04, 0, W, 0.08, 0.16, 0x243c68);
  const slope = Math.atan((sideOutHeight(0) - sideOutHeight(L)) / L);
  for (const side of [-1, 1]) {
    const x = HW * side;
    const accent = neonColor(side);
    const core = side < 0 ? 0xbcffff : 0xffb7e3;
    if (halos) {
      for (const y of [2.26, 2.36, 5.83]) {
        box(side * 4.40, y, 5, 0.045, 0.04, 18, accent);
        halos.strip(side * 4.36, y, 5, 0, 0, 18, 0.44);
      }
      for (let z = -1; z < 14; z += 2.5) {
        box(side * 4.63, 4.05, z, 0.055, 2.68, 0.045, accent, 0.35);
        box(side * 4.60, 4.05, z, 0.008, 2.61, 0.021, core, 0.35);
        halos.strip(side * 4.58, 4.05, z, 0, 2.68 * Math.cos(0.35), 2.68 * Math.sin(0.35), 0.68);
      }
    }
    const railY = sideOutHeight(L / 2) + railOffset;
    box(x, railY - 0.05, L / 2, 0.09, 0.08, L / Math.cos(slope), 0x203765, slope);
    box(x, railY, L / 2, 0.055, 0.022, L / Math.cos(slope), neon ? core : 0x55c7ff, slope);
    halos?.strip(x, railY, L / 2, 0, -L * Math.tan(slope), L, 0.56);
    box(x, (COURT.BACK_OUT + 0.55) / 2, L, 0.045, COURT.BACK_OUT + 0.55, 0.06, 0x304a70);
    box(x + side * 0.08, 0, 6, 0.12, 0.014, 12, 0x2357b1);
    box(x + side * 0.22, 0, 6, 0.023, 0.014, 12, 0x50b9ee);
    const rail = side * 4.52;
    for (const y of [2.45, 2.84, 5.46, 6.05]) box(rail, y, 5, 0.1, 0.08, 18, 0x263960);
    for (let z = -3; z < 14; z++) {
      box(rail, 2.62, z, 0.05, 0.46, 0.055, 0x263960);
      box(rail, 5.75, z + 0.5, 0.08, 0.065, 1.16, 0x304675, z % 2 ? 0.53 : -0.53);
      if (z % 3 === 0) {
        box(rail - side * 0.10, 5.32, z, 0.18, 0.23, 1.72, 0x152447);
        box(rail - side * 0.20, 5.31, z, 0.035, 0.12, 1.59, neon ? core : 0xa9deff);
        halos?.strip(rail - side * 0.23, 5.31, z, 0, 0, 1.9, 0.85);
      }
    }
    for (const z of [1.6, 4.9, 8.2]) {
      box(side * 1.9, CEILING + 0.68, z, 1.7, 0.15, 0.42, 0x23355a);
      box(side * 1.9, CEILING + 0.59, z, 1.5, 0.05, 0.35, neon ? accent : 0xfff6e0);
    }
  }
  if (halos) scene.add(halos.mesh());
  cube.dispose();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  scene.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true })));
}
