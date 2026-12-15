import * as THREE from 'three';
import { NOISE_GLSL, SUN_SHADOW_GLSL, TRIPLANAR_GLSL } from './glsl';
import { DECODE_GLSL } from '../light/bakeFormat';
import { SKY_GLSL, STRATA_GLSL } from '../light/model';
import type { PbrSet } from './textures';
import type { BakeSurface } from '../light/bake';
import { CAUSTIC_GLSL } from './caustics';

export interface SharedUniforms {
  uSunDepth: { value: THREE.Texture | null };
  uSunMatrix: { value: THREE.Matrix4 };
  uSunTexel: { value: THREE.Vector2 };
  uSunBias: { value: number };
  uSunWorldTexel: { value: THREE.Vector2 };
  uSunRange: { value: number };
  uSunDir: { value: THREE.Vector3 };
  /** Direct sun irradiance (colour times strength). */
  uSunColor: { value: THREE.Color };
  uSkyZenith: { value: THREE.Color };
  uSkyHorizon: { value: THREE.Color };
  uSunTint: { value: THREE.Color };
  uSunStrength: { value: number };
  /** Baked keyframes k0, k1 and blend t. */
  uBakeBlend: { value: THREE.Vector3 };
  uBakeCount: { value: number };
  /** Rough indirect level used when no bake matches (custom seeds). */
  uAmbient: { value: THREE.Color };
  uHasBake: { value: number };
  uDebug: { value: number };
  uRimY: { value: number };
  uTime: { value: number };
  uWind: { value: number };
  uBounds: { value: THREE.Texture | null };
  uLength: { value: number };
  uCamPos: { value: THREE.Vector3 };
  /** Distance over which GPU displacement fades out (start, end). */
  uDispFade: { value: THREE.Vector2 };
  /** Surface of the stream in the narrows. */
  uWaterY: { value: number };
}

export function createSharedUniforms(rimY: number, length: number): SharedUniforms {
  return {
    uSunDepth: { value: null },
    uSunMatrix: { value: new THREE.Matrix4() },
    uSunTexel: { value: new THREE.Vector2(1 / 1024, 1 / 4096) },
    uSunBias: { value: 0.0002 },
    uSunWorldTexel: { value: new THREE.Vector2(0.02, 0.02) },
    uSunRange: { value: 100 },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color(1, 1, 1) },
    uSkyZenith: { value: new THREE.Color(0.1, 0.2, 0.5) },
    uSkyHorizon: { value: new THREE.Color(0.4, 0.5, 0.6) },
    uSunTint: { value: new THREE.Color(1, 1, 1) },
    uSunStrength: { value: 1 },
    uBakeBlend: { value: new THREE.Vector3(0, 0, 0) },
    uBakeCount: { value: 1 },
    uAmbient: { value: new THREE.Color(0.2, 0.08, 0.05) },
    uHasBake: { value: 0 },
    uDebug: { value: 0 },
    uRimY: { value: rimY },
    uTime: { value: 0 },
    uWind: { value: 0.4 },
    uBounds: { value: null },
    uLength: { value: length },
    uCamPos: { value: new THREE.Vector3() },
    uDispFade: { value: new THREE.Vector2(14, 24) },
    uWaterY: { value: -100 },
  };
}

export const COMMON_FRAG = /* glsl */ `
${NOISE_GLSL}
${SUN_SHADOW_GLSL}
${TRIPLANAR_GLSL}
${DECODE_GLSL}
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uBakeBlend;
uniform float uBakeCount;
uniform vec3 uAmbient;
uniform float uHasBake;
uniform float uDebug;
uniform sampler2D tBake;
uniform sampler2D tBakeDir;
uniform vec2 uBakeSize;
uniform vec2 uBakeScale;
uniform float uBakeMinRow;
uniform float uTime;
uniform float uWind;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vGrid;

/** Multi-bounce irradiance from the offline bake, blended between two hours. */
vec3 bakedIrradiance() {
  vec2 g = clamp(vGrid * uBakeScale, vec2(0.0, uBakeMinRow), uBakeSize - 1.0);
  float u = (g.x + 0.5) / uBakeSize.x;
  float v0 = (uBakeBlend.x * uBakeSize.y + g.y + 0.5) / (uBakeSize.y * uBakeCount);
  float v1 = (uBakeBlend.y * uBakeSize.y + g.y + 0.5) / (uBakeSize.y * uBakeCount);
  vec3 a = decodeBake(texture2D(tBake, vec2(u, v0)).rgb);
  vec3 b = decodeBake(texture2D(tBake, vec2(u, v1)).rgb);
  return mix(uAmbient, mix(a, b, uBakeBlend.z), uHasBake);
}
/**
 * How much more (or less) bounce light a bump receives than the smooth wall
 * under it, from the baked direction the light mostly arrives from.
 */
float bakedRelief(vec3 N, vec3 Ng) {
  vec2 g = clamp(vGrid * uBakeScale, vec2(0.0, uBakeMinRow), uBakeSize - 1.0);
  float u = (g.x + 0.5) / uBakeSize.x;
  float v0 = (uBakeBlend.x * uBakeSize.y + g.y + 0.5) / (uBakeSize.y * uBakeCount);
  float v1 = (uBakeBlend.y * uBakeSize.y + g.y + 0.5) / (uBakeSize.y * uBakeCount);
  vec4 d = mix(texture2D(tBakeDir, vec2(u, v0)), texture2D(tBakeDir, vec2(u, v1)), uBakeBlend.z);
  vec3 dir = normalize(d.xyz * 2.0 - 1.0);
  float conc = d.a * uHasBake;
  return max(0.08, 1.0 + 2.6 * conc * (dot(N, dir) - dot(Ng, dir)));
}
`;

const COMMON_VERT = /* glsl */ `
${TRIPLANAR_GLSL}
attribute vec2 aGrid;
uniform sampler2D tDisp;
uniform float uDispAmp;
uniform float uDispScale;
uniform vec2 uDispFade;
uniform vec3 uCamPos;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vGrid;
`;

/**
 * Sandstone walls: GPU-displaced from a scanned height map, triplanar scanned
 * albedo and normals, bedding colours that follow the strata coordinate, live
 * sun with the canyon's shadow map and multi-bounce light from the bake.
 */
export function createWallMaterial(a: PbrSet, b: PbrSet, bake: BakeSurface | null, shared: SharedUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      tADiff: { value: a.diff }, tANor: { value: a.nor }, tAArm: { value: a.arm },
      tBDiff: { value: b.diff }, tBNor: { value: b.nor },
      tDisp: { value: a.disp },
      tBake: { value: bake?.texture ?? null },
      tBakeDir: { value: bake?.dir ?? null },
      uBakeSize: { value: new THREE.Vector2(bake?.cols ?? 1, bake?.rows ?? 1) },
      uBakeScale: { value: new THREE.Vector2(0.5, 0.5) },
      // Wall samples below the sand read light leaking under it: start at 1 m.
      uBakeMinRow: { value: 0.5 * 1.9 * 5 },
      uDispAmp: { value: 0.02 },
      uDispScale: { value: 0.42 },
      uNormalScale: { value: 0.3 },
      uWetStart: { value: 1e4 },
    },
    vertexShader: /* glsl */ `
      ${COMMON_VERT}
      attribute float aStrata;
      attribute float aSky;
      attribute float aGroove;
      varying float vStrata;
      varying float vGroove;
      varying float vSky;
      void main() {
        vec3 n = normalize(normal);
        vec3 p = position;
        float fade = 1.0 - smoothstep(uDispFade.x, uDispFade.y, distance(p, uCamPos));
        // Scanned relief at two scales, plus fine flutes cut along the bedding.
        float h = triHeight(tDisp, p * uDispScale, n) * 0.7 + triHeight(tDisp, p * uDispScale * 2.7 + 0.37, n) * 0.3 - 0.5;
        float flute = sin(aStrata * 23.0 + p.z * 0.6) * 0.5 + sin(aStrata * 57.0 - p.z * 0.9) * 0.25;
        p += n * ((h - 0.5) * uDispAmp + (flute - 0.75) * 0.006 * (1.0 - aGroove)) * fade;
        vWorld = p;
        vNormal = n;
        vGrid = aGrid;
        vStrata = aStrata;
        vGroove = aGroove;
        vSky = aSky;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_FRAG}
      ${STRATA_GLSL}
      ${CAUSTIC_GLSL}
      uniform sampler2D tADiff, tANor, tAArm, tBDiff, tBNor, tDisp;
      uniform float uDispScale;
      uniform float uLength;
      uniform float uWaterY;
      uniform float uWetStart;
      uniform float uNormalScale;
      varying float vStrata;
      varying float vGroove;
      varying float vSky;
      void main() {
        vec3 Ng = normalize(vNormal);
        if (!gl_FrontFacing) Ng = -Ng;
        vec3 p = vWorld;
        // Two scanned rocks mixed by a slow noise so no single scan repeats.
        float mixB = smoothstep(0.35, 0.65, vnoise(vec3(p.z * 0.07, vStrata * 0.18, 3.0)));
        vec3 pa = p * uDispScale, pb = p * uDispScale * 0.61 + vec3(0.21, 0.47, 0.13);
        vec3 dA = triSample(tADiff, pa, Ng).rgb, dB = triSample(tBDiff, pb, Ng).rgb;
        vec3 dA2 = triSample(tADiff, p * 0.09 + 0.5, Ng).rgb;
        vec3 avgA = textureLod(tADiff, vec2(0.5), 12.0).rgb, avgB = textureLod(tBDiff, vec2(0.5), 12.0).rgb;
        vec3 detail = mix(dA / max(avgA, vec3(0.03)), dB / max(avgB, vec3(0.03)), mixB * 0.6);
        detail *= mix(1.0, dot(dA2 / max(avgA, vec3(0.03)), vec3(0.33)), 0.15);
        float lumD = dot(detail, vec3(0.3, 0.5, 0.2));
        // Bedding: thick colour beds with wavy, cross-bedded laminae inside them.
        float warp = fbm3(vec3(p.z * 0.05, vStrata * 0.12, 1.7));
        float s = vStrata + 1.4 * warp + 0.25 * sin(p.z * 0.21 + vStrata * 0.3);
        vec3 albedo = strataAlbedo(s);
        float lam = s * 7.0 + sin(p.z * 0.9 + s * 0.8) * 0.35;
        float lamAA = 1.0 - smoothstep(0.35, 0.9, fwidth(lam));
        float laminae = smoothstep(0.55, 1.0, sin(lam * 6.2831) * 0.5 + 0.5) * lamAA;
        // Hairline laminae: irregular spacing, and only in some beds.
        float hair = s * 31.0 + warp * 4.0 + fbm3(vec3(p.z * 0.3, s * 0.5, 4.0)) * 6.0;
        float hairPatch = smoothstep(0.45, 0.7, vnoise(vec3(p.z * 0.11, s * 0.35, 6.0)));
        float hairAA = (1.0 - smoothstep(0.3, 0.8, fwidth(hair))) * hairPatch;
        albedo *= 1.0 - 0.08 * laminae - 0.05 * hairAA * smoothstep(0.6, 1.0, sin(hair * 6.2831));
        // Iron staining and paler wind-polished patches.
        float stain = fbm3(vec3(p.x * 0.4, p.y * 0.15, p.z * 0.25));
        albedo *= mix(vec3(1.0), vec3(1.08, 0.92, 0.9), smoothstep(0.55, 0.8, stain));
        albedo *= mix(vec3(1.0), vec3(0.8, 0.7, 0.68), vGroove * 0.5);
        albedo = mix(albedo, albedo * vec3(1.15, 1.08, 1.02), (1.0 - smoothstep(0.3, 2.5, p.y)) * 0.5);
        albedo *= pow(clamp(lumD, 0.3, 2.0), 0.3) * mix(vec3(1.0), detail / max(lumD, 0.05), 0.3);
        // Along the stream: a dark damp band, water stains and moss where seeps keep the rock wet.
        float wetZone = smoothstep(uWetStart, uWetStart + 8.0, p.z);
        float above = p.y - uWaterY;
        float damp = (1.0 - smoothstep(0.25, 0.7 + 0.3 * warp, above)) * wetZone;
        float seep = smoothstep(0.55, 0.8, vnoise(vec3(p.z * 0.6, p.y * 0.08, 11.0))) * (1.0 - smoothstep(0.0, 3.0 + 2.0 * warp, above));
        albedo *= 1.0 - 0.38 * max(damp, seep * 0.7 * wetZone);
        float mossN = fbm3(vec3(p.x * 2.0, p.y * 2.5, p.z * 2.0)) * 0.5 + vnoise(vec3(p.z * 0.4, p.y * 0.5, 5.0)) * 0.7;
        float moss = smoothstep(0.55, 0.75, mossN) * (1.0 - smoothstep(0.1, 1.1 + seep * 1.5, above)) * smoothstep(-0.02, 0.06, above) * wetZone;
        albedo = mix(albedo, vec3(0.16, 0.22, 0.07) * (0.7 + 0.6 * dot(detail, vec3(0.33))), moss * 0.85);
        albedo = clamp(albedo, 0.0, 0.85);

        vec3 nA = triNormal(tANor, pa, Ng, uNormalScale);
        vec3 nB = triNormal(tBNor, pb, Ng, uNormalScale * 0.8);
        vec3 N = normalize(mix(nA, nB, mixB * 0.6));
        // Wind-laid laminae stand out as fine ridges a few centimetres apart:
        // bump the normal across them so they catch the light (Mikkelsen 2010).
        float ridge = (sin(hair * 6.2831) * 0.5 * hairAA + sin(lam * 6.2831) * 0.3 * lamAA) * 0.0005;
        vec3 dpx = dFdx(p), dpy = dFdy(p);
        float dhx = dFdx(ridge), dhy = dFdy(ridge);
        vec3 r1 = cross(dpy, N), r2 = cross(N, dpx);
        float det = dot(dpx, r1);
        vec3 grad = (sign(det) * (dhx * r1 + dhy * r2)) / max(abs(det), 1e-8);
        N = normalize(abs(det) > 1e-10 ? N - grad : N);
        float ao = mix(1.0, triSample(tAArm, pa, Ng).r, 0.8) * (1.0 - 0.25 * vGroove);

        // The shadow caster is the smooth baked mesh; step clear of the carved
        // relief (and towards the sun) so the relief never shadows itself in stripes.
        // The sharp lips drawn up close stand a few centimetres proud of the
        // coarser shadow caster, so step further out before testing.
        float vis = sunVisibilityPCF(vWorld + Ng * 0.13 + uSunDir * 0.22);
        vec3 direct = uSunColor * max(dot(N, uSunDir), 0.0) * vis;
        // Bounce light arrives mostly from the sunlit rock around the crack:
        // bumps facing up-slot catch a little more of it.
        vec3 indirect = bakedIrradiance() * ao * bakedRelief(N, Ng);
        // In a slot the bounce light pours down from the sunlit rock near the
        // crack: faces turned up glow warm orange, undercut faces turned down
        // see only the deep, many-times-bounced light and go violet.
        float up = clamp(N.y * 0.8 + 0.32, 0.0, 1.0);
        // Near the floor the upturned faces see the dim slot around them, not the crack.
        float ground = mix(0.25, uWaterY, wetZone);
        up *= 0.45 + 0.55 * smoothstep(0.4, 3.0, p.y - ground);
        indirect *= mix(vec3(0.5, 0.36, 0.6), vec3(1.7, 1.3, 0.85), up * up * (3.0 - 2.0 * up));
        // Light thrown up by the stream dances on the rock just above it.
        float rip = caustics(vec2(p.z * 2.2 + p.x * 0.6, p.y * 3.5), uTime * 0.8);
        indirect *= 1.0 + wetZone * (rip - 0.35) * 0.35 * smoothstep(0.02, 0.12, above) * (1.0 - smoothstep(0.15, 0.7, above));
        vec3 col = albedo / 3.14159 * (direct + indirect);
        if (uDebug > 1.5) col = vec3(vis, max(dot(N, uSunDir), 0.0), max(dot(Ng, uSunDir), 0.0)) * 0.3;
        else if (uDebug > 0.5) col = vec3(fract(log2(dot(bakedIrradiance(), vec3(0.3, 0.6, 0.1)) + 1e-6) / 4.0), vGrid.y / 170.0, 0.0) * 0.2;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

/** Sand floor with real ripple relief near the camera and scanned grain detail. */
export function createFloorMaterial(sand: PbrSet, bake: BakeSurface | null, shared: SharedUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      tSDiff: { value: sand.diff }, tSNor: { value: sand.nor }, tSArm: { value: sand.arm },
      tDisp: { value: sand.disp },
      tBake: { value: bake?.texture ?? null },
      tBakeDir: { value: bake?.dir ?? null },
      uBakeSize: { value: new THREE.Vector2(bake?.cols ?? 1, bake?.rows ?? 1) },
      uBakeScale: { value: new THREE.Vector2(0.5, 1) },
      uBakeMinRow: { value: 0 },
      uDispAmp: { value: 0.02 },
      uDispScale: { value: 0.6 },
      uWetStart: { value: 1e4 },
    },
    vertexShader: /* glsl */ `
      ${COMMON_VERT}
      ${NOISE_GLSL}
      uniform float uTime;
      uniform float uWind;
      float ripples(vec2 xz) {
        float warp = fbm3(vec3(xz * 0.6, 1.0)) * 1.6;
        float ph = xz.y * 52.0 + warp * 9.0 + sin(xz.x * 3.1 + xz.y * 0.7) * 1.5 - uTime * uWind * 0.6;
        float saw = fract(ph / 6.2831);
        float rip = saw < 0.72 ? saw / 0.72 : (1.0 - saw) / 0.28;
        return (rip - 0.5) * (0.35 + 0.65 * vnoise(vec3(xz * 0.5, 9.0)));
      }
      void main() {
        vec3 p = position;
        float fade = 1.0 - smoothstep(uDispFade.x * 0.6, uDispFade.y * 0.6, distance(p, uCamPos));
        float h = texture2D(tDisp, p.xz * uDispScale).r - 0.5;
        p.y += (h * uDispAmp + ripples(p.xz) * 0.012) * fade;
        vWorld = p;
        vNormal = normal;
        vGrid = aGrid;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_FRAG}
      ${CAUSTIC_GLSL}
      uniform sampler2D tSDiff, tSNor, tSArm;
      uniform float uDispScale;
      uniform float uWaterY;
      uniform float uWetStart;
      // Sand grains: a cell pattern a few millimetres across, each grain its
      // own colour (quartz, iron-stained, dark mineral) with a rounded top.
      vec3 grains(vec2 x, out vec2 bump) {
        vec2 n = floor(x), f = fract(x);
        float best = 8.0; vec2 id = n, rv = vec2(0.0);
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
          vec2 g = vec2(float(i), float(j));
          vec2 o = hash22c(n + g);
          vec2 r = g + o - f;
          float d = dot(r, r);
          if (d < best) { best = d; id = n + g; rv = r; }
        }
        float h = hash22c(id + 17.0).x, k = hash22c(id + 41.0).y;
        bump = rv * (1.0 - smoothstep(0.1, 0.5, best));
        vec3 c = vec3(1.0);
        if (h < 0.18) c = vec3(1.25, 1.22, 1.15);        // clear quartz
        else if (h < 0.3) c = vec3(0.62, 0.42, 0.36);    // iron-stained
        else if (h < 0.36) c = vec3(0.35, 0.33, 0.34);   // dark grains
        return c * (0.85 + 0.3 * k);
      }
      void main() {
        vec3 p = vWorld;
        vec2 suv = p.xz * uDispScale;
        vec3 sd = texture2D(tSDiff, suv).rgb;
        vec3 sAvg = textureLod(tSDiff, vec2(0.5), 12.0).rgb;
        vec3 detail = clamp(sd / max(sAvg, vec3(0.02)), 0.4, 1.8);
        float big = vnoise(vec3(p.xz * 0.15, 2.0));
        vec3 sandCol = vec3(0.5, 0.34, 0.24) * (0.88 + 0.24 * big);
        // Darker, coarser sand gathers in the ripple troughs.
        float warp = fbm3(vec3(p.xz * 0.6, 1.0)) * 1.6;
        float ph = p.z * 52.0 + warp * 9.0 + sin(p.x * 3.1 + p.z * 0.7) * 1.5 - uTime * uWind * 0.6;
        float ripAA = 1.0 - smoothstep(0.8, 2.2, fwidth(ph));
        float saw = fract(ph / 6.2831);
        float trough = smoothstep(0.62, 0.78, saw) * (1.0 - smoothstep(0.9, 1.0, saw)) * ripAA;
        float dRip = (saw < 0.72 ? 1.0 / 0.72 : -1.0 / 0.28) * 52.0 / 6.2831;
        // Fine sand streaming along the floor in gusts.
        float flow = fbm3(vec3(p.x * 1.6, p.z * 0.22 - uTime * uWind * 1.1, uTime * 0.07));
        float streak = smoothstep(0.52, 0.78, flow) * smoothstep(0.02, 0.4, uWind);
        vec3 albedo = sandCol * mix(vec3(dot(detail, vec3(0.3, 0.5, 0.2))), detail, 0.5);
        albedo *= 1.0 - 0.12 * trough;
        albedo = mix(albedo, albedo * vec3(1.18, 1.12, 1.05), streak * 0.7);
        // Individual grains, coarser in the troughs; they blur into the average far away.
        vec2 gx = p.xz * mix(260.0, 160.0, trough);
        float gAA = 1.0 - smoothstep(0.25, 0.7, fwidth(gx.x));
        vec2 gb;
        vec3 gc = grains(gx, gb);
        albedo *= mix(vec3(1.0), gc, gAA * 0.85);
        vec3 nt = texture2D(tSNor, suv).xyz * 2.0 - 1.0;
        vec3 N = normalize(vec3(nt.x * 0.8 + gb.x * 0.9 * gAA, 1.0, -nt.y * 0.8 + gb.y * 0.9 * gAA) + vec3(0.0, 0.0, -dRip * 0.012 * ripAA));
        float ao = mix(1.0, texture2D(tSArm, suv).r, 0.7);
        // The stream: wet sand at its edge, and a silty bed with caustics under it.
        float depth = uWaterY - p.y;
        float wetZone = smoothstep(uWetStart, uWetStart + 8.0, p.z);
        float wet = smoothstep(-0.05, 0.005, depth) * wetZone;
        albedo *= mix(1.0, 0.5, wet);
        albedo = mix(albedo, albedo * vec3(0.8, 0.95, 0.85), smoothstep(0.0, 0.15, depth) * wetZone * 0.6);
        float vis = sunVisibilityPCF(p + vec3(0.0, 0.05, 0.0) + uSunDir * 0.08);
        vec3 direct = uSunColor * max(dot(N, uSunDir), 0.0) * vis;
        // The floor sits deepest in the slot, under the overhangs: it sees less
        // of the bright rock near the crack than the walls' upturned faces do.
        vec3 indirect = bakedIrradiance() * ao * bakedRelief(N, vec3(0.0, 1.0, 0.0)) * vec3(0.72, 0.6, 0.62);
        // The outermost bake samples sit inside the foot of the walls and read
        // too bright; the corner where sand meets rock is the darkest place.
        float edge = abs(vGrid.y / 22.0 - 0.5) * 2.0;
        indirect *= mix(1.0, 0.4, smoothstep(0.72, 1.0, edge));
        vec3 col = albedo / 3.14159 * (direct + indirect);
        if (depth > 0.0) col *= 1.0 + caustics(p.xz, uTime) * vis * 1.5 * wetZone * smoothstep(0.0, 0.05, depth);
        // Sparkle: a few quartz grains catch the sun like glass.
        vec3 V = normalize(cameraPosition - p);
        float glint = pow(max(dot(reflect(-uSunDir, N), V), 0.0), 400.0) * step(1.2, gc.r) * gAA;
        col += uSunColor * glint * vis * 0.4 * (1.0 - wet);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

/** HDR sky, seen only through the crack. Same radiance model the bake used. */
export function createSkyMaterial(shared: SharedUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { ...shared },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = skyRadiance(d, uSunDir);
        // Sun disc: about 0.27 deg radius.
        col += uSunColor * smoothstep(0.999985, 0.999992, dot(d, uSunDir)) * 6000.0;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}
