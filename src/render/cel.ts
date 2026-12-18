import * as THREE from 'three';

/**
 * THE LOOK. Everything that shapes the cel shading on the players lives here.
 *
 * Sharper / deeper shadows:  raise `shadowStrength`, lower `bandSoftness`, raise `bandHigh`
 *                            (more of the body falls into the mid and shadow bands).
 * Stronger rim light:        raise `rimStrength`, lower `rimThreshold` (wider rim),
 *                            lower `rimPower` (rim reaches further in from the edge).
 */
export const CEL = {
  // --- stepped light bands, driven by dot(N, L) which runs from -1 (facing away) to 1 (facing the light)
  /** Above this the surface is fully lit. */
  bandHigh: 0.52,
  /** Below this the surface is in full shadow. Between the two is the middle band. */
  bandLow: 0.02,
  /** How lit the middle band is: 0 = same as shadow, 1 = same as lit. Set to 0 or 1 for two bands. */
  midLevel: 0.39,
  /** Width of the blend between bands. Near 0 = razor edges. */
  bandSoftness: 0.012,

  // --- colour-tinted shadows
  /** The hue shadows drift towards. */
  shadowTint: 0x493c98,
  /** 0 = no shadow at all, 1 = shadows fully taken over by the tint. */
  shadowStrength: 0.84,
  /** How much of the surface's own colour survives inside the tinted shadow. */
  shadowKeepsColor: 1.35,

  // --- hard Fresnel rim light
  rimColor: 0x94eaff,
  /** Higher = rim hugs the silhouette more tightly. */
  rimPower: 2.4,
  /** Fresnel value at which the rim switches on. Lower = wider rim. */
  rimThreshold: 0.34,
  rimSoftness: 0.02,
  rimStrength: 0.58,
  /** How much rim remains on the shadowed side (the lit side always gets the full rim). */
  rimOnShadowSide: 0.08,

  // --- overall
  /** Colour boost applied to the texture: 1 = as painted. */
  saturation: 1.09,
  brightness: 1.16,
  /** How white the hitter flashes for an instant on a clean hit (0 = off). */
  hitFlash: 0.25,
  /** Direction the key light comes FROM, in world space (x right, y up, z towards the camera). */
  lightDir: [0.68, 0.86, 0.36] as [number, number, number],
};

/** Court, lights and effects palette. */
export const LOOK = {
  background: 0x080b18,
  wallBottom: '#8795b8',
  wallTop: '#5a688f',
  sideWallBottom: '#7a89ad',
  sideWallTop: '#4f5c82',
  floorLight: '#f0a85a',
  floorDark: '#d98a3d',
  floorSeam: 'rgba(110,50,10,0.55)',
  line: 0xff3344,
  /** How much the walls light themselves (0 = lit only by the lamps; higher evens out the two side walls). */
  wallGlow: 0.42,
  keyColor: 0xfff0d2,
  keyIntensity: 2.2,
  skyColor: 0xa8c2ff,
  groundColor: 0x3a4a8c,
  fillIntensity: 1.25,
  /** Ball trail: colour at a gentle pace and on the hardest drives. */
  trailSlow: 0x9fe8ff,
  trailFast: 0xff5a1f,
  /** Ball speed (m/s) at which the trail is fully "hot". */
  trailHotSpeed: 34,
};

const vertex = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
varying vec3 vNormalV;
varying vec3 vViewPos;
varying vec2 vUv2;
void main() {
  vUv2 = uv;
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vNormalV = normalize(transformedNormal);
  vViewPos = -mvPosition.xyz;
}
`;

const fragment = /* glsl */ `
#include <common>
uniform sampler2D map;
uniform vec3 uLightDirV;     // towards the light, view space
uniform vec3 uBands;         // high, low, mid level
uniform float uBandSoft;
uniform vec3 uShadowTint;
uniform float uShadowStrength;
uniform float uShadowKeep;
uniform vec3 uRimColor;
uniform vec4 uRim;           // power, threshold, softness, strength
uniform float uRimShadowSide;
uniform float uSaturation;
uniform float uBrightness;
uniform float uKitSwap;      // 1 = recolour the blue kit to red (the opponent)
uniform float uFlash;        // brief white flash on a clean hit
varying vec3 vNormalV;
varying vec3 vViewPos;
varying vec2 vUv2;
// Filter just the band boundaries, even when a whole limb spans only a few pixels.
float band(float edge, float width, float x) {
  float w = max(width, min(0.15, 0.5 * fwidth(x)));
  return smoothstep(edge - w, edge + w, x);
}
void main() {
  vec3 albedo = texture2D(map, vUv2).rgb;
  // the opponent wears the same kit in red: swap red and blue wherever blue clearly dominates
  // (measured relative to the blue itself, so near-white socks and trim are left alone)
  float blue = smoothstep(0.2, 0.34, (albedo.b - max(albedo.r, albedo.g)) / max(albedo.b, 0.001));
  albedo = mix(albedo, albedo.bgr * vec3(1.05, 0.55, 0.9), blue * uKitSwap);
  float grey = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
  albedo = max(vec3(0.0), mix(vec3(grey), albedo, uSaturation)) * uBrightness;

  vec3 N = normalize(vNormalV);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(vViewPos);
  vec3 L = normalize(uLightDirV);
  float ndl = dot(N, L);

  // two thresholds make three flat bands: shadow, middle, lit
  float upper = band(uBands.x, uBandSoft, ndl);
  float lower = band(uBands.y, uBandSoft, ndl);
  float lit = mix(lower * uBands.z, 1.0, upper);

  // shadows slide towards a cool hue instead of going grey
  vec3 shade = mix(albedo, albedo * uShadowTint * uShadowKeep * 2.0 + uShadowTint * 0.10, uShadowStrength);
  vec3 col = mix(shade, albedo * vec3(1.08, 1.0, 0.94), lit);
  // A small, flat patch of sky light across upward-facing shadow planes.
  float up = dot(N, viewMatrix[1].xyz);
  col += (1.0 - upper) * band(0.42, 0.025, up) * (albedo + 0.08) * vec3(0.08, 0.22, 0.32);
  float glint = band(0.965, 0.008, dot(N, normalize(L + V)));
  col += upper * glint * (0.13 * albedo + vec3(0.048, 0.039, 0.026));

  // hard rim along the silhouette, strongest where the light hits
  float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), uRim.x);
  float rim = band(uRim.y, uRim.z, fres);
  float edgeLight = band(0.18, 0.04, 0.65 * up - 0.55 * ndl);
  rim *= mix(uRimShadowSide, 1.0, edgeLight);
  col += uRimColor * (0.35 + 0.65 * sqrt(albedo)) * rim * uRim.w;
  col = mix(col, vec3(1.0), uFlash);

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const lightWorld = new THREE.Vector3();

/** A cel-shaded material for a (skinned or static) mesh, keeping only its base colour texture. */
export function makeCelMaterial(map: THREE.Texture | null, kitSwap = false): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    side: THREE.DoubleSide,
    uniforms: {
      map: { value: map },
      uLightDirV: { value: new THREE.Vector3(0, 1, 0) },
      uBands: { value: new THREE.Vector3() },
      uBandSoft: { value: 0 },
      uShadowTint: { value: new THREE.Color() },
      uShadowStrength: { value: 0 },
      uShadowKeep: { value: 1 },
      uRimColor: { value: new THREE.Color() },
      uRim: { value: new THREE.Vector4() },
      uRimShadowSide: { value: 0 },
      uSaturation: { value: 1 },
      uBrightness: { value: 1 },
      uKitSwap: { value: kitSwap ? 1 : 0 },
      uFlash: { value: 0 },
    },
  });
  syncCel(mat, null);
  return mat;
}

/** Copy the CEL config into a material (call every frame so live edits to CEL show at once). */
export function syncCel(mat: THREE.ShaderMaterial, camera: THREE.Camera | null): void {
  const u = mat.uniforms;
  u.uBands.value.set(CEL.bandHigh, CEL.bandLow, CEL.midLevel);
  u.uBandSoft.value = Math.max(0.0005, CEL.bandSoftness);
  u.uShadowTint.value.set(CEL.shadowTint);
  u.uShadowStrength.value = CEL.shadowStrength;
  u.uShadowKeep.value = CEL.shadowKeepsColor;
  u.uRimColor.value.set(CEL.rimColor);
  u.uRim.value.set(CEL.rimPower, CEL.rimThreshold, Math.max(0.0005, CEL.rimSoftness), CEL.rimStrength);
  u.uRimShadowSide.value = CEL.rimOnShadowSide;
  u.uSaturation.value = CEL.saturation;
  u.uBrightness.value = CEL.brightness;
  lightWorld.set(CEL.lightDir[0], CEL.lightDir[1], CEL.lightDir[2]).normalize();
  if (camera) u.uLightDirV.value.copy(lightWorld).transformDirection(camera.matrixWorldInverse);
  else u.uLightDirV.value.copy(lightWorld);
}
