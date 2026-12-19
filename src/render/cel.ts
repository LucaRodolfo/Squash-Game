import { neonLighting } from './neon';
import { Court } from '../courts';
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
  midLevel: 0.46,
  /** Width of the blend between bands. Near 0 = razor edges. */
  bandSoftness: 0.012,

  // --- colour-tinted shadows
  /** The hue shadows drift towards. */
  shadowTint: 0x5953a4,
  /** 0 = no shadow at all, 1 = shadows fully taken over by the tint. */
  shadowStrength: 0.76,
  /** How much of the surface's own colour survives inside the tinted shadow. */
  shadowKeepsColor: 1.07,

  // --- hard Fresnel rim light
  rimColor: 0x94eaff,
  /** Higher = rim hugs the silhouette more tightly. */
  rimPower: 2.4,
  /** Fresnel value at which the rim switches on. Lower = wider rim. */
  rimThreshold: 0.29,
  rimSoftness: 0.02,
  rimStrength: 0.69,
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
  wallBottom: '#91aac6',
  wallTop: '#6685ad',
  sideWallBottom: '#829ebc',
  sideWallTop: '#55759d',
  floorLight: '#f4c589',
  floorDark: '#dfab70',
  floorSeam: 'rgba(114,65,33,0.33)',
  line: 0xff3344,
  /** How much the walls light themselves (0 = lit only by the lamps; higher evens out the two side walls). */
  wallGlow: 0.36,
  keyColor: 0xffebc5,
  keyIntensity: 2.65,
  skyColor: 0x94baff,
  groundColor: 0x3a4a8c,
  fillIntensity: 1.65,
  /** Ball trail: colour at a gentle pace and on the hardest drives. */
  trailSlow: 0x9fe8ff,
  trailFast: 0xff5a1f,
  /** Ball speed (m/s) at which the trail is fully "hot". */
  trailHotSpeed: 34,
};

// Pick a preset when building a court. The studio portrait keeps the original key.
export const courtLights = {
  court_pro_glass: { direction: [0.15, 1, 0.15], color: 0xf4faff, intensity: 2.6, fill: 1.65, sky: 0xbad8ff },
  court_club: { direction: [0.32, 1, 0.22], color: 0xffdfac, intensity: 2.2, fill: 1.45, sky: 0xfffaf5 },
  court_rooftop: { direction: [0.42, 1, 0.32], color: 0xdceaff, intensity: 3, fill: 1.35, sky: 0x888aff },
  court_meadow: { direction: CEL.lightDir, color: 0xffdfaa, intensity: 2.65, fill: 2, sky: 0x93d5ff },
};
function lightMode(court: Court): number {
  return court === 'court_meadow' ? 2 : court === 'court_rooftop' ? 1 : 0;
}

// Three's toon ramp samples (N.L + 1) / 2. Share the player's three light bands.
const ramp = Uint8Array.from({ length: 256 }, (_, i) => {
  const dot = 2 * i / 255 - 1;
  return 255 * (dot < CEL.bandLow ? 0 : dot < CEL.bandHigh ? CEL.midLevel : 1);
});
export const courtGradient = new THREE.DataTexture(ramp, 256, 1, THREE.RedFormat);
courtGradient.needsUpdate = true;

// Broad overlapping pools under the
// two rows of ceiling fixtures keep the centre of the indoor court evenly lit.
const lightPattern = /* glsl */ `
${neonLighting}
uniform int uMode;
varying vec3 vCourtPos;
float arenaCoverage() {
  vec2 offset = vec2(abs(vCourtPos.x) - 1.9, vCourtPos.z - 4.9);
  offset.y -= 3.3 * clamp(floor(offset.y / 3.3 + 0.5), -1.0, 1.0);
  float pool = 1.0 - smoothstep(0.0, 4.5, dot(offset, offset));
  float downlight = smoothstep(0.0, 4.8, vCourtPos.y);
  return 0.72 + 0.13 * pool + 0.15 * downlight;
}
float lightCoverage() {
  return uMode == 2 ? 1.0 : arenaCoverage();
}
`;

/** Keep the renderer's shadow map and mix in indirect light in linear colour. */
export function shadeCourt(mat: THREE.MeshToonMaterial, halfWidth: number, court: Court, feet: THREE.Vector3[]): void {
  mat.customProgramCacheKey = () => 'court-floor';
  mat.onBeforeCompile = shader => {
    shader.uniforms.uMode = { value: lightMode(court) };
    shader.uniforms.uHalfWidth = { value: halfWidth };
    shader.uniforms.uFeet = { value: feet };
    shader.vertexShader = 'varying vec3 vCourtPos;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\nvCourtPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    );
    shader.fragmentShader = lightPattern + /* glsl */ `
      uniform float uHalfWidth;
      uniform vec3 uFeet[4];
    ` + shader.fragmentShader.replace('#include <opaque_fragment>', /* glsl */ `
      float sun = lightCoverage();
      float sideGap = uHalfWidth - abs(vCourtPos.x);
      vec3 direct = reflectedLight.directDiffuse + reflectedLight.directSpecular;
      outgoingLight -= direct * (0.85 * (1.0 - sun));
      float gap = min(sideGap, vCourtPos.z);
      // Broad reflected skylight, strongest at grazing angles near the front wall.
      float sheen = sun * (1.0 - smoothstep(0.0, 6.5, vCourtPos.z));
      outgoingLight *= mix(vec3(0.72, 0.86, 1.0), vec3(1.0), sun);
      outgoingLight += mix(vec3(0.032, 0.052, 0.13), vec3(0.065, 0.045, 0.036), sun);
      #if COURT_TIER > 0
        outgoingLight += sheen * vec3(0.13, 0.11, 0.085);
      #endif
      #if COURT_TIER == 3
      float contact = 0.0;

      for (int i = 0; i < 4; i++) {
        vec2 d = (vCourtPos.xz - uFeet[i].xz) * vec2(5.5, 4.0);
        float weight = 1.0 - smoothstep(0.10, 0.38, uFeet[i].y);
        contact = max(contact, weight * (1.0 - smoothstep(0.0, 1.0, dot(d,d))));
      }
      outgoingLight *= 1.0 - 0.62 * contact;
      #endif

      outgoingLight *= 0.72 + 0.28 * smoothstep(0.0, 0.48, gap);
      #include <opaque_fragment>
    `);
  };
}

const vertex = /* glsl */ `
varying vec3 vCourtPos;
#include <common>
#include <skinning_pars_vertex>
varying highp vec3 vNormalV;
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
  vCourtPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vNormalV = normalize(transformedNormal);
  vViewPos = -mvPosition.xyz;
}
`;

const fragment = /* glsl */ `
#include <common>
${lightPattern}
uniform bool uPolish;
uniform bool uStudio;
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
uniform float uIntroRim;
uniform float uFlash;        // brief white flash on a clean hit
varying highp vec3 vNormalV;
varying vec3 vViewPos;
varying vec2 vUv2;
// Filter just the band boundaries, even when a whole limb spans only a few pixels.
float band(float edge, float width, float x) {
  float w = uPolish ? max(0.001, min(0.08, 0.65 * fwidth(x))) : max(width, min(0.15, 0.5 * fwidth(x)));
  return smoothstep(edge - w, edge + w, x);
}
// Evaluate each rail separately in world space on the skinned surface.
vec3 playerRail(vec3 ray, vec3 tint, vec3 n, vec3 eye, vec3 paint, float edge) {
  vec3 l = normalize(ray);
  float facing = max(0.0, dot(n, l));
  float diffuse = 0.25 * facing + 0.75 * band(0.30, 0.12, facing);
  float spec = max(0.0, dot(n, normalize(l + eye)));
  float sheen = pow(spec, 26.0) * smoothstep(0.0, 0.28, facing);
  float outline = edge * smoothstep(-0.12, 0.52, dot(n, l));
  return tint * railPower(ray) * (diffuse * (0.95 * paint + 0.15) + 0.76 * sheen + 2.1 * outline);
}
void main() {
  vec3 albedo = texture2D(map, vUv2).rgb;
  // the opponent wears the same kit in red: swap red and blue wherever blue clearly dominates
  // (measured relative to the blue itself, so near-white socks and trim are left alone)
  float blue = smoothstep(0.2, 0.29, (albedo.b - max(albedo.r, albedo.g)) / max(albedo.b, 0.001));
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
  float sun = uStudio ? 1.0 : lightCoverage();
  vec3 key = mix(vec3(0.56, 0.71, 1.0), vec3(1.23, 1.06, 0.87), sun);
  vec3 col = mix(shade, albedo * key, lit);
  // A small, flat patch of sky light across upward-facing shadow planes.
  float up = dot(N, viewMatrix[1].xyz);
  col += (1.0 - upper) * band(0.42, 0.025, up) * (albedo + 0.08) * vec3(0.08, 0.22, 0.32);
  float bounce = band(0.38, 0.04, -up) * (1.0 - lit);
  col += bounce * (albedo + 0.04) * vec3(0.26, 0.12, 0.06);
  float glint = band(0.95, 0.008, dot(N, normalize(L + V)));
  col += upper * glint * key * (0.16 * albedo + 0.068);

  // hard rim along the silhouette, strongest where the light hits
  float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), uRim.x);
  float rim = band(uRim.y, uRim.z, fres);
  float edgeLight = band(0.18, 0.04, 0.65 * up - 0.55 * ndl);
  rim *= mix(uRimShadowSide, 1.0, edgeLight);
  if (uMode != 1) col += uRimColor * (0.35 + 0.65 * sqrt(albedo)) * rim * uRim.w;
  if (uPolish) col += uRimColor * rim * (0.08 + 0.18 * smoothstep(3., 14., length(vViewPos)));
  float gold = rim * band(0.38, 0.05, ndl) * sun;
  if (uMode != 1) col += vec3(1.0, 0.68, 0.31) * gold * uRim.w;
  // Ink the very edge without a second skinned mesh or outline pass.
  col = mix(col, vec3(0.014, 0.011, 0.046), 0.70 * band(0.78, 0.025, fres));
  if (uMode == 1) {
    vec3 n = N * mat3(viewMatrix);
    vec3 eye = V * mat3(viewMatrix);
    vec3 left = railVector(-1.0, vCourtPos);
    vec3 right = railVector(1.0, vCourtPos);
    float edge = max(fres, rim * 0.76);
    col *= vec3(0.70, 0.67, 0.86);
    col += playerRail(left, cyanLight, n, eye, albedo, edge)
         + playerRail(right, pinkLight, n, eye, albedo, edge);
    // Let the rooftop lights draw the silhouettes before the court lights come up.
    col = mix(col, col * (0.055 + 1.35 * edge) + vec3(0.004,0.003,0.02), uIntroRim);
  }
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
      uMode: { value: 0 },
      uPolish: { value: false },
      uStudio: { value: false },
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
      uIntroRim: { value: 0 },
      uFlash: { value: 0 },
    },
  });
  syncCel(mat, null);
  return mat;
}

/** Copy the CEL config into a material (call every frame so live edits to CEL show at once). */
export function syncCel(mat: THREE.ShaderMaterial, camera: THREE.Camera | null): void {
  const u = mat.uniforms;
  u.uPolish.value = !!camera?.userData.ultra;
  const court: Court = camera?.userData.court ?? 'court_pro_glass';
  u.uMode.value = lightMode(court);
  u.uStudio.value = !!camera?.userData.studio;
  u.uIntroRim.value = camera?.userData.introRim ?? 0;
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
  lightWorld.fromArray(u.uStudio.value ? CEL.lightDir : courtLights[court].direction).normalize();
  if (camera) u.uLightDirV.value.copy(lightWorld).transformDirection(camera.matrixWorldInverse);
  else u.uLightDirV.value.copy(lightWorld);
}
