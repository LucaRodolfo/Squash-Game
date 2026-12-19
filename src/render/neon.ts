import * as THREE from 'three';
import { COURT, sideOutHeight } from '../sim/constants';

export const railOffset = 0.64;
export const neonColor = (side: number) => side < 0 ? 0x17eaff : 0xff218e;

function rgb(hex: number): string {
  return 'vec3(' + new THREE.Color(hex).toArray().map(v => v.toFixed(5)).join(',') + ')';
}

// Closest point on each luminous rail. Gentle attenuation near a long emitter
// transitions to inverse-square falloff past the ends of the court.
export const neonLighting = /* glsl */ `
const vec3 cyanLight = ${rgb(neonColor(-1))};
const vec3 pinkLight = ${rgb(neonColor(1))};
const float railLength = ${COURT.L};
const float railSlope = ${((COURT.FRONT_OUT - COURT.BACK_OUT) / COURT.L).toFixed(6)};
vec3 railVector(float side, vec3 p) {
  vec3 a = vec3(side * ${COURT.HW}, ${sideOutHeight(0) + railOffset}, 0.0) - p;
  vec3 axis = vec3(0.0, -railSlope, 1.0);
  float along = clamp(-dot(a, axis) / dot(axis, axis), 0.0, railLength);
  return a + along * axis;
}
// Distance between a reflected view ray and the finite light segment.
// Solve in the plane perpendicular to the ray, clamping at both ends.
float railGloss(float side, vec3 p, vec3 ray) {
  vec3 start = railVector(side, vec3(0.0)) - p;
  vec3 axis = vec3(0.0, -railSlope, 1.0);
  vec3 projected = axis - ray * dot(ray, axis);
  float z = clamp(-dot(start, projected) / max(dot(projected, projected), 0.001), 0.0, railLength);
  vec3 offset = start + z * axis;
  float dist = max(0.0, dot(offset, ray));
  vec3 miss = offset - ray * dist;
  float width = 0.16 + 0.13 * dist;
  float r2 = dot(miss, miss) / (width * width);
  return 1.0 / ((1.0 + r2) * (1.0 + r2));
}
float railPower(vec3 ray) {
  float d2 = dot(ray, ray);
  return 8.0 / (1.8 + d2 + 1.8 * sqrt(d2));
}
`;

// Camera-facing light halos, batched into one draw. Depth testing hides the
// strips behind foreground surfaces without a full-screen bloom pass.
export class NeonHalos {
  private centers: number[] = [];
  private ends: number[] = [];
  private params: number[] = [];

  strip(x: number, y: number, z: number, dx: number, dy: number, dz: number, radius: number) {
    for (const i of [0, 1, 2, 2, 1, 3]) {
      this.centers.push(x, y, z);
      this.ends.push(dx, dy, dz);
      this.params.push(i & 1 ? 1 : -1, i < 2 ? -1 : 1, radius);
    }
  }

  mesh(): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.centers, 3));
    geometry.setAttribute('span', new THREE.Float32BufferAttribute(this.ends, 3));
    geometry.setAttribute('corner', new THREE.Float32BufferAttribute(this.params, 3));
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 span;
        attribute vec3 corner;
        varying vec3 glow;
        varying vec2 uvStrip;
        void main() {
          vec3 center = (modelViewMatrix * vec4(position, 1.0)).xyz;
          vec3 axis = mat3(modelViewMatrix) * span;
          vec3 across = normalize(cross(center, axis));
          vec3 p = center + axis * corner.x * 0.5 + across * corner.z * corner.y;
          uvStrip = corner.xy;
          glow = position.x < 0.0 ? ${rgb(neonColor(-1))} : ${rgb(neonColor(1))};
          gl_Position = projectionMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 glow;
        varying vec2 uvStrip;
        void main() {
          float d = abs(uvStrip.y);
          float falloff = exp2(-6.5 * d) * (1.0 - smoothstep(0.8, 1.0, d));
          float fade = 1.0 - smoothstep(0.82, 1.0, abs(uvStrip.x));
          gl_FragColor = vec4(glow, 0.62 * fade * falloff);
          #include <colorspace_fragment>
        }
      `,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    return mesh;
  }
}
