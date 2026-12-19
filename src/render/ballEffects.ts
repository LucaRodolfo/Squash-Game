import { PERFECT_CONTACT } from '../sim/constants';
import * as THREE from 'three';
import type { SimEvent } from '../sim/sim';
import { clamp, V3 } from '../sim/math';
import { LOOK } from './cel';

type Hit = Extract<SimEvent, { type: 'hit' }>;
type Style = Hit['shot'] | 'rail' | 'cross';
const colors = {
  drive: 0x429aff, rail: 0x20deff, cross: 0x6285ff, drop: 0x54ffe5,
  lob: 0xacdfff, boast: 0xb05bff, smash: 0xff5017, serve: 0x62c8ff,
};
const GOLD = 0xffbf28;
const Z = new THREE.Vector3(0, 0, 1);
const MAX_POINTS = 72;
const TAU = 2 * Math.PI;
interface Burst {
  p: THREE.Vector3;
  axis: THREE.Vector3;
  color: number;
  age: number;
  style: Style;
  quality: number;
  power: number;
  surface: boolean;
  count: number;
}

function batch(vertices: number, glow: boolean) {
  const geometry = new THREE.BufferGeometry();
  for (const [name, n] of [['position', 3], ['color', 4]] as const) {
    geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(vertices * n), n).setUsage(THREE.DynamicDrawUsage));
  }
  geometry.setDrawRange(0, 0);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, toneMapped: false,
    side: THREE.DoubleSide, forceSinglePass: true, blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = glow ? 2 : 6;
  return mesh;
}

/** Render-only motion. Contact events anchor the ribbon even between browser frames. */
export class BallEffects {
  ultra = false;
  get rail() { return this.style === 'rail'; }

  scuff(p: { x: number; z: number }) {
    if (!this.ultra || this.minimal) return;
    const dust = this.nextBurst('drop', 0xe3d9be, .2, .25, true, 8);
    dust.p.set(p.x, .035, p.z);
    dust.axis.set(0, 1, 0);
  }

  intensity: 'minimal' | 'standard' | 'cinematic' = 'standard';
  private reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)');
  get minimal() { return this.intensity === 'minimal' || (this.reduced && this.reduced.matches); }
  get scale() { return this.minimal ? 0.52 : this.intensity === 'cinematic' ? 1.35 : 1; }
  trailContrast = 1;
  readonly trail = batch(MAX_POINTS * 5, true);
  readonly sparks = batch(2048, false);
  private history = Array.from({ length: MAX_POINTS }, () => ({
    point: new THREE.Vector3(), time: 0, heat: 0, color: new THREE.Color(), width: 1,
  }));
  private length = 0;
  private t = 0;
  private style: Style = 'drive';
  get shotLabel() { return this.style; }
  private hitTime = -1;
  private bursts: Burst[] = Array.from({length:8}, () => ({
    p: new THREE.Vector3(), axis: new THREE.Vector3(), age:0, power:0, surface:false,
    color:0, quality:0, style:'drive', count:0
  }));
  private burstCount = 0;
  private head = 0;
  private nextBurst(style: Style, color: number, quality: number, power: number, surface: boolean, count: number) {
    let index = this.burstCount;
    if (index === this.bursts.length) {
      index = 0;
      for (let i=1;i<this.burstCount;i++) if (this.bursts[i].age > this.bursts[index].age) index = i;
    } else this.burstCount++;
    const b = this.bursts[index];
    b.age = 0;
    b.style = style;
    b.color = color;
    b.quality = quality;
    b.power = power;
    b.surface = surface;
    b.count = count;
    return b;
  }

  private at(index: number) { return this.history[(this.head + index) % MAX_POINTS]; }
  private squash = 0;
  private cone = false;
  private normal = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  private across = new THREE.Vector3();
  private center = new THREE.Vector3();
  private tangent = new THREE.Vector3();
  private color = new THREE.Color();
  private fast = new THREE.Color(LOOK.trailFast);
  private tint = new THREE.Color();
  private written = 0;

  constructor() {
    const indices: number[] = [];
    for (let i = 0; i < MAX_POINTS - 1; i++) {
      for (let j = 0; j < 4; j++) {
        const a = 5 * i + j;
        indices.push(a, a + 1, a + 5, a + 1, a + 6, a + 5);
      }
    }
    this.trail.geometry.setIndex(indices);
  }

  reset() {
    this.burstCount = this.length = this.squash = 0;
    this.hitTime = -1;
    this.cone = false;
    this.style = 'drive';
    this.trail.geometry.setDrawRange(0, 0);
    this.sparks.geometry.setDrawRange(0, 0);
  }

  hit(e: Hit) {
    const { p, v, speed } = e;
    const x = p.x + v.x * p.z / Math.max(1, -v.z);
    this.style = e.shot !== 'drive' ? e.shot
      : Math.abs(x - p.x) > 2.6 ? 'cross' : Math.abs(x) > 2.5 ? 'rail' : 'drive';
    this.hitTime = this.t;
    this.cone = this.style === 'smash';
    const quality = e.quality ?? 0.8;
    const color = quality < 0.48 && this.style !== 'smash' ? 0xe4eefb : colors[this.style];
    this.contact(p, v, speed, color, quality, false);
    return quality >= PERFECT_CONTACT ? GOLD : color;
  }

  bounce(p: V3, normal: V3, speed: number, surface: string, tin: boolean) {
    const special = (this.style === 'boast' && (surface === 'left' || surface === 'right'))
      || (this.style === 'smash' && surface === 'front');
    const color = tin ? 0xff251c : special ? colors[this.style] : 0xdaf3ff;
    this.contact(p, normal, speed, color, 0.8, true);
    return { color, scale: tin ? 1.7 : special ? 1.55 : 1 };
  }

  private contact(p: V3, axis: V3, speed: number, color: number, quality: number, surface: boolean) {
    this.normal.copy(axis).normalize();
    this.squash = this.minimal ? 0 : 0.07;
    this.sample(p, speed, true);
    if (surface) this.cone = false;
    if (this.minimal) return;
    const power = clamp(speed / 35, 0.2, 1);
    const count = Math.round(this.scale * (surface ? 3 + 6 * power : quality < 0.48 ? 5 : 4 + quality * 8 + 6 * power));
    const b = this.nextBurst(this.style, color, quality, power, surface, count);
    b.p.copy(p);
    b.axis.copy(this.normal);
  }

  private sample(p: V3, speed: number, anchor = false) {
    const heat = clamp((speed - 6) / (LOOK.trailHotSpeed - 6), 0, 1);
    const head = this.at(0);
    if (this.length && head.point.distanceToSquared(p) < 0.0002 && !anchor) return;
    this.head = (this.head + MAX_POINTS - 1) % MAX_POINTS;
    const item = this.at(0);
    item.point.copy(p);
    item.time = this.t;
    item.heat = heat;
    item.width = this.style === 'rail' ? 0.62 : this.style === 'smash' ? 1.24 : 1;
    item.color.set(LOOK.trailSlow).lerp(this.fast, heat)
      .lerp(this.tint.set(colors[this.style]), clamp(1 - (this.t - this.hitTime) / 0.62, 0, 1));
    this.length = Math.min(this.minimal ? 8 : this.ultra ? MAX_POINTS : 32, this.length + 1);
  }

  private ribbon(camera: THREE.Camera) {
    const g = this.trail.geometry;
    const pos = g.getAttribute('position'), col = g.getAttribute('color');
    const duration = (0.105 + 0.085 * this.at(0).heat) * this.scale;
    while (this.length && this.t - this.at(this.length - 1).time > duration) this.length--;
    if (!this.length) { g.setDrawRange(0, 0); return; }
    this.across.copy(this.right);
    for (let i = 0; i < this.length; i++) {
      const { point, color, time, heat, width } = this.at(i);
      const k = 1 - (this.t - time) / duration;
      const before = this.at(Math.max(0, i - 1)).point;
      const after = this.at(Math.min(this.length - 1, i + 1)).point;
      this.dir.subVectors(after, before).cross(this.tangent.subVectors(camera.position, point));
      if (this.dir.lengthSq() > 1e-8) this.across.copy(this.dir).normalize();
      const w = (0.042 + 0.068 * heat) * k * width * (0.6 + this.scale * 0.4);
      for (let j = 0; j < 5; j++) {
        const d = j - 2, index = i * 5 + j;
        this.center.copy(point).addScaledVector(this.across, w * (Math.abs(d) === 2 ? d / 2 : d * 0.27));
        pos.setXYZ(index, this.center.x, this.center.y, this.center.z);
        const core = d === 0 ? (this.ultra && this.t - this.hitTime < 0.25 ? 1.6 : 0.7) : 0;
        const alpha = Math.abs(d) === 2 ? 0 : d === 0 ? 0.9 : 0.42;
        col.setXYZW(index, color.r + core, color.g + core, color.b + core, Math.min(1, this.trailContrast * k * alpha * (0.58 + 0.42 * heat)));
      }
    }
    pos.needsUpdate = col.needsUpdate = true;
    g.setDrawRange(0, Math.max(0, this.length - 1) * 24);
  }

  // Two tapered triangles form a brush stroke. All active bursts share one draw.
  private stroke(angle: number, length: number, width: number, color: number, alpha: number) {
    const g = this.sparks.geometry;
    const pos = g.getAttribute('position'), col = g.getAttribute('color');
    if (this.written + 6 > pos.count) return;
    this.color.set(color);
    const x = Math.cos(angle), y = Math.sin(angle);
    for (let i = 0; i < 6; i++) {
      const a = i === 0 ? -length : i === 3 ? length : 0;
      const b = a ? 0 : i === 1 || i === 5 ? width : -width;
      this.dir.copy(this.center).addScaledVector(this.right, a * x - b * y).addScaledVector(this.up, a * y + b * x);
      pos.setXYZ(this.written, this.dir.x, this.dir.y, this.dir.z);
      col.setXYZW(this.written++, this.color.r, this.color.g, this.color.b, alpha * (a < 0 ? 0.1 : 1));
    }
  }

  private burst(b: Burst) {
    const smash = b.style === 'smash' && !b.surface;
    const perfect = b.quality >= PERFECT_CONTACT && !b.surface;
    const soft = !b.surface && (b.style === 'lob' || b.style === 'drop');
    // Hold the smash silhouette for a beat. Never stop simulation or the live ball.
    const age = Math.max(0, b.age - (smash ? 0.036 : 0));
    const u = age / ((soft ? 0.44 : smash ? 0.31 : b.surface ? 0.21 : 0.25) * this.scale);
    if (u >= 1) return false;
    const fade = 1 - u * u;
    const travel = u * (2 - u);
    const size = (0.18 + 0.46 * b.power) * this.scale * (b.surface ? 0.66 : smash ? 1.55 : b.quality + 0.12);
    const chalk = this.ultra && b.surface && b.quality === .2;
    const heading = Math.atan2(b.axis.dot(this.up), b.axis.dot(this.right));
    for (let i = 0; i < b.count; i++) {
      const seed = (i * 0.618 + 0.35) % 1;
      let angle = i * 2.4 + 0.46;
      if (b.style === 'cross' && !b.surface) angle = heading + (seed - 0.5) * 2.6 + travel * 0.85;
      if (b.style === 'rail' && !b.surface) angle = heading + (seed - 0.5) * 0.94;
      const r = size * (0.24 + seed) * (0.24 + travel);
      this.center.copy(b.p).addScaledVector(this.right, r * Math.cos(angle)).addScaledVector(this.up, r * Math.sin(angle));
      this.center.addScaledVector(b.axis, size * (b.surface ? 0.12 + travel * 0.85 : travel * 1.2));
      if (b.surface) {
        // Reflect any inward velocity back into the court.
        const d = this.tangent.subVectors(this.center, b.p).dot(b.axis);
        if (d < 0.02) this.center.addScaledVector(b.axis, 0.02 - 2 * d);
        this.center.y -= 1.9 * age * age;
      } else if (soft) {
        this.center.y += (b.style === 'lob' ? 0.38 : 0.1) * travel;
        angle = 1.57 + 0.55 * Math.sin(i + u * 5);
      }
      if (chalk || (perfect && this.ultra && i%5 === 0)) {
        this.stroke(angle, .045 * fade, .037 * fade, b.color, fade * .28);
        continue;
      }
      const color = i % 4 === 0 ? 0xffffff : perfect && i % 3 === 0 ? GOLD : b.color;
      const len = soft ? (b.style === 'lob' ? 0.09 : 0.035) : size * (0.12 + 0.25 * seed);
      this.stroke(angle, len * fade, (0.012 + seed * 0.018) * this.scale * fade, color, fade);
    }
    if (perfect || smash) {
      this.center.copy(b.p);
      for (let i = 0; i < 4; i++) {
        this.stroke(i * Math.PI / 4 + 0.16, (i % 2 ? 0.22 : 0.47) * fade * this.scale,
          0.036 * fade, perfect ? GOLD : 0xff8c19, fade);
      }
      this.stroke(0, 0.115 * fade, 0.082 * fade, 0xffffff, fade);
    }
    return true;
  }

  update(dt: number, camera: THREE.Camera, ball: THREE.Group, velocity: V3,
         live: boolean, racket?: THREE.Object3D) {
    this.t += dt;
    const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
    const heat = clamp(speed / 38, 0, 1);
    this.right.setFromMatrixColumn(camera.matrixWorld, 0);
    this.up.setFromMatrixColumn(camera.matrixWorld, 1);
    this.written = 0;
    if (live) {
      this.sample(ball.position, speed);
      const stretch = this.minimal ? 1 : this.squash > 0 ? 1 - 0.43 * (this.squash / 0.07) ** 2
        : 1 + heat * heat * 0.43 * this.scale;
      this.dir.copy(velocity).normalize();
      if (this.squash > 0 || speed > 0) ball.quaternion.setFromUnitVectors(Z, this.squash > 0 ? this.normal : this.dir);
      const radial = 1 / Math.sqrt(stretch);
      ball.scale.set(radial, radial, stretch);
      if (!this.minimal && this.cone && this.t - this.hitTime < 0.115) {
        const age = (this.t - this.hitTime) / 0.115;
        // A ring perpendicular to flight opens into tapered speed lines.
        this.across.crossVectors(this.dir, this.up).normalize();
        this.tangent.crossVectors(this.across, this.dir).normalize();
        for (let i = 0; i < 12; i++) {
          const angle = i * TAU / 12, r = 0.065 + 0.22 * age;
          this.center.copy(ball.position).addScaledVector(this.dir, -0.17 - 0.54 * age)
            .addScaledVector(this.across, r * Math.cos(angle)).addScaledVector(this.tangent, r * Math.sin(angle));
          const dx = this.center.dot(this.right) - ball.position.dot(this.right);
          const dy = this.center.dot(this.up) - ball.position.dot(this.up);
          this.stroke(Math.atan2(dy, dx), Math.hypot(dx, dy) * 0.69, 0.017, i % 2 ? 0xff6819 : 0xffe7a2, 1 - age);
        }
      }
      if (racket && !this.minimal) {
        racket.getWorldPosition(this.tangent);
        for (let i = 0; i < 12; i++) {
          const a = i * TAU / 12 + this.t * 7, r = 0.18 + 0.048 * Math.sin(3 * a - this.t * 14);
          this.center.copy(this.tangent).addScaledVector(this.right, r * Math.cos(a)).addScaledVector(this.up, r * Math.sin(a));
          this.stroke(a + 1.2, 0.062, 0.018, i % 3 ? 0xff650e : 0xffdc37, 0.92);
        }
      }
    } else {
      ball.scale.setScalar(1);
      ball.quaternion.identity();
      this.length = 0;
    }
    this.squash = Math.max(0, this.squash - dt);
    this.ribbon(camera);
    for (let i = this.burstCount - 1; i >= 0; i--) {
      const b = this.bursts[i];
      if (this.minimal || !this.burst(b)) {
        this.bursts[i] = this.bursts[--this.burstCount];
        this.bursts[this.burstCount] = b;
      }
      else b.age += dt;
    }
    const g = this.sparks.geometry;
    g.setDrawRange(0, this.written);
    if (this.written) g.getAttribute('position').needsUpdate = g.getAttribute('color').needsUpdate = true;
  }
}
