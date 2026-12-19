import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { COURT, CUT_DURATION, LUNGE_DIST, REACH } from '../sim/constants';
import type { Sim } from '../sim/sim';

// Two narrow bands share one draw call. The radii stay fixed even during a boost.
export class FloorIndicators {
  private readonly uniforms = {
    intensity: { value: 1 },
    reach: { value: REACH }, lunge: { value: LUNGE_DIST },
    bounds: { value: new THREE.Vector2(COURT.HW, COURT.L) },
    ready: { value: 0 }, available: { value: 0 }, boost: { value: 0 },
  };
  readonly mesh: THREE.Mesh;
  private lastCheck = -Infinity;

  constructor() {
    const bands = [REACH, LUNGE_DIST].map(r => new THREE.RingGeometry(r - 0.14, r + 0.11, 128));
    const geometry = mergeGeometries(bands);
    bands.forEach(b => b.dispose());
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, toneMapped: false,
      vertexShader: `
        varying vec2 local, court;
        void main() {
          local = position.xy;
          vec4 world = modelMatrix * vec4(position, 1.);
          court = world.xz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: `
        varying vec2 local, court;
        uniform float reach, lunge, ready, available, boost, intensity;
        uniform vec2 bounds;
        void main() {
          float r = length(local);
          bool outer = r > (reach + lunge) * .5;
          float d = abs(r - (outer ? lunge : reach));
          float aa = max(.002, .55 * fwidth(r));
          if (abs(court.x) > bounds.x || court.y < 0. || court.y > bounds.y) discard;

          float turns = atan(local.y, local.x) / 6.2831853;
          float count = outer ? 24. : 8.;
          float segment = abs(fract(turns * count + .5) - .5);
          float span = outer ? mix(.14, .285, available) : .415;
          float ends = (segment - span) * (6.2831853 * r / count);
          float width = outer ? mix(.014, .018, available) : .019 + .009 * ready;
          float edge = max(d - width, ends);
          float line = 1. - smoothstep(-aa, aa, edge);
          float border = 1. - smoothstep(.012 - aa, .012 + aa, edge);
          float strength = outer ? available * (1. - .65 * ready) : max(ready, boost);
          float glow = strength * .23 * (1. - smoothstep(0., .105, max(edge, 0.)));
          vec3 ink = vec3(.006, .016, .06);
          vec3 color = outer ? mix(vec3(.72,.81,.92), vec3(.08,.92,1.), available)
            : mix(mix(vec3(.05,.43,1.), vec3(1.,.67,.085), boost), vec3(.045,1.,.31), ready);
          float opacity = outer ? mix(.43,.78,available) - .16 * available * ready : mix(.56,.96,strength);
          // Keep green contact feedback visible through a simultaneous boost.
          if (!outer) color = mix(color, vec3(1.,.67,.085), boost * smoothstep(.32,.37,segment));
          float alpha = max(border * .65 * opacity, line * opacity);
          vec3 rgb = mix(ink, color, line / max(.001, border));
          gl_FragColor = vec4(mix(rgb, color, 1. - border), max(alpha, glow) * intensity);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.reset();
  }

  reset(): void {
    this.mesh.visible = false;
    this.lastCheck = -Infinity;
    this.uniforms.available.value = 0;
  }

  update(sim: Sim, i: 0 | 1, show: boolean, reducedMotion: boolean, opacity = 1): void {
    this.uniforms.intensity.value = opacity;
    if (opacity <= 0 || !show || sim.phase !== 'live') { this.reset(); return; }
    const p = sim.players[i], u = this.uniforms;
    this.mesh.visible = true;
    this.mesh.position.x = p.x;
    this.mesh.position.z = p.z;
    u.ready.value = Number(sim.ballVisible && sim.canHit(i) && sim.inReach(i));
    u.boost.value = reducedMotion ? 0 : THREE.MathUtils.smoothstep(p.cut, 0, CUT_DURATION);
    // Check the flight at most 30 times a second. Cooldown and stamina apply immediately.
    if (!sim.ballVisible || !sim.canStartLunge(i)) {
      u.available.value = 0;
      this.lastCheck = -Infinity;
    } else if (sim.time < this.lastCheck || sim.time - this.lastCheck >= 1 / 30) {
      this.lastCheck = sim.time;
      u.available.value = Number(!!sim.lungeSpot(i, true));
    }
  }
}
