import * as THREE from 'three';
import { COURT, sideOutHeight } from '../sim/constants';
import { canvasTexture, rand } from './championship';

// Painted distance beyond the blades. The silhouettes sit below the skyline so
// the ball has a pale backdrop even at the top of the front glass.
function landscape(): THREE.CanvasTexture {
  return canvasTexture(2048, 512, g => {
    const r = rand(51);
    const sky = g.createLinearGradient(0, 0, 0, 440);
    sky.addColorStop(0, '#3995ec');
    sky.addColorStop(0.72, '#91dfff');
    sky.addColorStop(1, '#fff2bd');
    g.fillStyle = sky;
    g.fillRect(0, 0, 2048, 512);
    function oval(x: number, y: number, w: number, h: number, color: string) {
      g.fillStyle = color;
      g.beginPath();
      g.ellipse(x, y, w, h, 0, 0, 2 * Math.PI);
      g.fill();
    }
    for (let i = 0; i < 14; i++) {
      const x = r() * 2048, y = 124 + r() * 207;
      oval(x, y, 110, 8, '#dcf6ff');
      for (let j = 0; j < 8; j++) {
        const h = 10 + r() * 37;
        oval(x + r() * 130 - 65, y - h * 0.6, h * 1.5, h, '#fffef0');
      }
    }
    for (let i = 0; i < 3; i++) {
      g.fillStyle = ['#92bfd3', '#78aeb6', '#5ea796'][i];
      g.beginPath();
      g.moveTo(0, 512);
      for (let x = 0; x <= 2064; x += 16) {
        const y = 366 + i * 44 + 29 * Math.sin(x * 0.013 + 4 * i) + 14 * Math.cos(x * 0.032) + r() * 9;
        g.lineTo(x, y);
      }
      g.lineTo(2064, 512);
      g.fill();
    }
    for (let layer = 0; layer < 2; layer++) {
      for (let x = -30; x < 2100; x += 13 + 25 * r()) {
        const h = 24 + 15 * Math.sin(0.04 * x) + r() * 39 - 17 * layer;
        const y = 508 - h, w = 21 + r() * 31;
        const shade = layer ? '#397f6b' : '#599d82';
        const light = layer ? '#88b958' : '#9ac585';
        oval(x, y + 38, w, 51, shade);
        for (let j = 0; j < 6; j++) {
          const u = (r() - 0.5) * w * 1.6;
          const v = y + Math.abs(u) * 0.47 + r() * 10;
          oval(x + u, v + 9, 20, 18, shade);
          oval(x + u + 5, v, 16, 11, light);
        }
      }
    }
  });
}

// One instanced draw. Each blade has a fixed root, a flexible midsection
// and a tapered tip. Wind phase follows world position across the field.
function grass(wind: THREE.IUniform<number>): THREE.Mesh {
  const r = rand(128);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -1,0,0, 1,0,0, -0.65,0.54,0, 0.65,0.54,0, 0,1,0,
  ], 3));
  geometry.setIndex([0,1,2, 2,1,3, 2,3,4]);
  const roots: number[] = [];
  for (let i = 0; i < 66000; i++) {
    const z = 11 - 26 * r();
    const x = (r() - 0.5) * (16.05 - z) * 1.9;
    // Keep blades below the glass deck, including the reach of the gusts.
    if (Math.abs(x) < COURT.HW + 0.42 && z > -0.17) {
      roots.push(x, z, -0.28, r());
      continue;
    }
    roots.push(x, z, r(), r());
  }
  geometry.setAttribute('root', new THREE.InstancedBufferAttribute(new Float32Array(roots), 4));
  geometry.instanceCount = roots.length / 4;
  const mat = new THREE.ShaderMaterial({
    uniforms: { wind }, side: THREE.DoubleSide,
    vertexShader: `
      attribute vec4 root;
      uniform float wind;
      varying vec3 tint;
      void main() {
        vec2 p = root.xy;
        float t = position.y;
        float gust = sin(p.x * 1.48 + p.y * 0.8 - wind * 2.3)
                   + 0.48 * sin(p.y * 2.4 - wind * 3.1 + root.w);
        float height = 0.18 + root.z * 0.29;
        float angle = root.w * 6.283;
        vec2 blade = vec2(cos(angle), sin(angle)) * position.x * (0.025 + root.z * 0.021);
        blade += t * t * height * vec2(0.32 * gust + 0.25 + 0.34 * sin(angle), 0.21 * cos(angle));
        vec3 world = vec3(p.x + blade.x, -0.19 + t * height, p.y + blade.y);
        float value = 0.46 + 0.33 * root.w + 0.11 * gust + 0.13 * sin(p.y + 1.4 * p.x);
        tint = mix(vec3(0.026,0.18,0.085), vec3(0.62,0.86,0.13), value * t);
        tint = mix(tint, vec3(0.43,0.72,0.32), 0.64 * smoothstep(2.0,15.0,-p.y));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(world,1.);
      }
    `,
    fragmentShader: `
      varying vec3 tint;
      void main() {
        gl_FragColor = vec4(tint, 1.);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.frustumCulled = false;
  return mesh;
}

export function addMeadow(group: THREE.Group): THREE.IUniform<number> {
  const wind = { value: 0 };
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(68, 17),
    new THREE.MeshBasicMaterial({ map: landscape(), toneMapped: false }));
  sky.position.set(0, 8.25, -15);
  const turf = new THREE.Mesh(new THREE.PlaneGeometry(70, 36),
    new THREE.MeshBasicMaterial({ color: 0x86b94e }));
  turf.rotation.x = -Math.PI / 2;
  turf.position.set(0, -0.18, 0);
  group.add(sky, turf, grass(wind));

  const { W, HW, L, CEILING, TIN, LINE } = COURT;
  const frame = new THREE.MeshBasicMaterial({ color: 0xe1faff });
  const rails: number[] = [];
  function segment(x: number, y: number, z: number, a: number, b: number, c: number) {
    rails.push(x, y, z, a, b, c);
  }
  segment(-HW, CEILING, 0, HW, CEILING, 0);
  for (let i = -2; i <= 2; i++) segment(i * HW / 2, 0, 0, i * HW / 2, CEILING, 0);
  for (const x of [-HW, HW]) {
    segment(x, sideOutHeight(0) + 0.55, 0, x, sideOutHeight(L) + 0.55, L);
    for (let i = 1; i <= 5; i++) {
      const z = L * i / 5;
      segment(x, 0, z, x, sideOutHeight(z) + 0.55, z);
    }
    segment(x, 0, 0, x, 0, L);
  }
  const edges = new THREE.BufferGeometry();
  edges.setAttribute('position', new THREE.Float32BufferAttribute(rails, 3));
  const seams = new THREE.LineSegments(edges,
    new THREE.LineBasicMaterial({ color: 0xe5fcff, transparent: true, opacity: 0.55 }));
  const tin = new THREE.Mesh(new THREE.BoxGeometry(W, TIN - LINE, 0.03), frame);
  tin.position.set(0, (TIN - LINE) / 2, 0.015);
  group.add(seams, tin);
  return wind;
}
