import * as THREE from 'three';
import { NOISE_GLSL, SUN_SHADOW_GLSL, TRIPLANAR_GLSL } from './glsl';
import { DECODE_GLSL } from '../light/bakeFormat';
import { SKY_GLSL, STRATA_GLSL } from '../light/model';
import type { PbrSet } from './textures';
import type { BakeSurface } from '../light/bake';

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
  /** Surface of the lake beyond the mouth (for the high-water band on the rock). */
  uLakeY: { value: number };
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
    uLakeY: { value: -100 },
  };
}

const COMMON_FRAG = /* glsl */ `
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
uniform float uTime;
uniform float uWind;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vGrid;

/** Multi-bounce irradiance from the offline bake, blended between two hours. */
vec3 bakedIrradiance() {
  vec2 g = clamp(vGrid * uBakeScale, vec2(0.0), uBakeSize - 1.0);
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
  vec2 g = clamp(vGrid * uBakeScale, vec2(0.0), uBakeSize - 1.0);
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
      uDispAmp: { value: 0.02 },
      uDispScale: { value: 0.42 },
      uNormalScale: { value: 0.3 },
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
      uniform sampler2D tADiff, tANor, tAArm, tBDiff, tBNor, tDisp;
      uniform float uDispScale;
      uniform float uLength;
      uniform float uLakeY;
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
        // Towards the lake the rock weathers like the cliffs outside: fainter
        // bedding and the pale band left by the lake's high water.
        float outside = smoothstep(uLength - 9.0, uLength, p.z);
        albedo = mix(albedo, mix(albedo, vec3(0.52, 0.32, 0.21) * mix(vec3(1.0), detail, 0.5), 0.5), outside);
        float above = p.y - uLakeY;
        float band = smoothstep(0.3, 0.7, above) * (1.0 - smoothstep(13.0, 14.0 + 4.0 * warp, above));
        albedo = mix(albedo, vec3(0.64, 0.55, 0.45) * mix(vec3(1.0), detail, 0.5), band * outside * 0.9);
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
        float vis = sunVisibilityPCF(vWorld + Ng * 0.07 + uSunDir * 0.12);
        vec3 direct = uSunColor * max(dot(N, uSunDir), 0.0) * vis;
        // Bounce light arrives mostly from the sunlit rock around the crack:
        // bumps facing up-slot catch a little more of it.
        vec3 indirect = bakedIrradiance() * ao * bakedRelief(N, Ng);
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
      uDispAmp: { value: 0.02 },
      uDispScale: { value: 0.6 },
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
      uniform sampler2D tSDiff, tSNor, tSArm;
      uniform float uDispScale;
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
        vec3 nt = texture2D(tSNor, suv).xyz * 2.0 - 1.0;
        vec3 N = normalize(vec3(nt.x * 0.8, 1.0, -nt.y * 0.8) + vec3(0.0, 0.0, -dRip * 0.012 * ripAA));
        float ao = mix(1.0, texture2D(tSArm, suv).r, 0.7);
        float vis = sunVisibilityPCF(p + vec3(0.0, 0.05, 0.0) + uSunDir * 0.08);
        vec3 direct = uSunColor * max(dot(N, uSunDir), 0.0) * vis;
        vec3 indirect = bakedIrradiance() * ao * bakedRelief(N, vec3(0.0, 1.0, 0.0));
        gl_FragColor = vec4(albedo / 3.14159 * (direct + indirect), 1.0);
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
