// Physically-inspired PBR shaders for sculpted Navajo sandstone walls,
// wet/dry quartz sand, embedded river cobbles, and dynamic multi-bounce canyon light.
import * as THREE from 'three';
import { CAUSTIC_GLSL } from './caustics';
import type { PbrSet } from './textures';

export interface CanyonUniforms {
  uTime: { value: number };
  uWind: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uSunStrength: { value: number };
  uSkyZenith: { value: THREE.Color };
  uSkyHorizon: { value: THREE.Color };
  uBounceColor: { value: THREE.Color };
  uShadowTint: { value: THREE.Color };
  uBeamPos: { value: THREE.Vector3 };
  uBeamStrength: { value: number };
  uWaterY: { value: number };
  uStreamStart: { value: number };
  uSunDepth: { value: THREE.Texture | null };
  uSunMatrix: { value: THREE.Matrix4 };
  uSunTexel: { value: THREE.Vector2 };
  uSunBias: { value: number };
  uDepthPass: { value: number };
  uClipY: { value: number };
  uContactMap: { value: THREE.Texture | null };
  uContactBounds: { value: THREE.Vector4 };
}

export function createCanyonUniforms(waterY: number, streamStart: number): CanyonUniforms {
  return {
    uTime: { value: 0 },
    uWind: { value: 0.35 },
    uSunDir: { value: new THREE.Vector3(0.08, 0.96, -0.25).normalize() },
    uSunColor: { value: new THREE.Color(0xfff1d6) },
    uSunStrength: { value: 5.2 },
    uSkyZenith: { value: new THREE.Color(0x285eb8) },
    uSkyHorizon: { value: new THREE.Color(0x9ecae8) },
    uBounceColor: { value: new THREE.Color(0xe85a14) },
    uShadowTint: { value: new THREE.Color(0x1b1024) },
    uBeamPos: { value: new THREE.Vector3(0.8, 0.25, 7.4) },
    uBeamStrength: { value: 1.0 },
    uWaterY: { value: waterY },
    uStreamStart: { value: streamStart },
    uSunDepth: { value: null },
    uSunMatrix: { value: new THREE.Matrix4() },
    uSunTexel: { value: new THREE.Vector2(1 / 2048, 1 / 2048) },
    uSunBias: { value: 0.00055 },
    uDepthPass: { value: 0 },
    uClipY: { value: -100 },
    uContactMap: { value: null },
    uContactBounds: { value: new THREE.Vector4(-8, -1, 1 / 16, 1 / 32) },
  };
}

export const SHARED_GLSL = /* glsl */ `
float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float vnoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), u.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), u.x), u.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), u.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), u.x), u.y),
    u.z
  );
}

float fbm3(vec3 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise3(p);
    p = p * 2.03 + vec3(13.1, 7.7, 5.3);
    a *= 0.5;
  }
  return v;
}

vec4 triSample(sampler2D tex, vec3 p, vec3 n) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= max(w.x + w.y + w.z, 1e-5);
  return texture(tex, p.zy) * w.x + texture(tex, p.xz) * w.y + texture(tex, p.xy) * w.z;
}

vec3 triNormal(sampler2D tex, vec3 p, vec3 n, float strength) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= max(w.x + w.y + w.z, 1e-5);
  vec3 tx = texture(tex, p.zy).xyz * 2.0 - 1.0;
  vec3 ty = texture(tex, p.xz).xyz * 2.0 - 1.0;
  vec3 tz = texture(tex, p.xy).xyz * 2.0 - 1.0;
  tx.xy *= strength; ty.xy *= strength; tz.xy *= strength;
  vec3 nx = vec3(0.0, tx.y, tx.x) + vec3(n.x, 0.0, 0.0);
  vec3 ny = vec3(ty.x, 0.0, ty.y) + vec3(0.0, n.y, 0.0);
  vec3 nz = vec3(tz.x, tz.y, 0.0) + vec3(0.0, 0.0, n.z);
  return normalize(nx * w.x + ny * w.y + nz * w.z + n * 0.001);
}

uniform sampler2D uSunDepth;
uniform mat4 uSunMatrix;
uniform vec2 uSunTexel;
uniform float uSunBias;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunStrength;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uBounceColor;
uniform vec3 uShadowTint;
uniform vec3 uBeamPos;
uniform float uBeamStrength;
uniform float uWaterY;
uniform float uStreamStart;
uniform float uTime;
uniform float uDepthPass;
uniform float uClipY;
uniform sampler2D uContactMap;
uniform vec4 uContactBounds;

vec4 sampleContact(vec2 xz) {
  vec2 uv = (xz - uContactBounds.xy) * uContactBounds.zw;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0);
  return texture(uContactMap, uv);
}

// Bilinearly filtered 2x2 shadow depth comparison for silky, grain-free PCF taps
float shadowCompareBilinear(vec2 uv, float cur) {
  vec2 texSize = 1.0 / uSunTexel;
  vec2 st = uv * texSize - 0.5;
  vec2 f = fract(st);
  vec2 base = (floor(st) + 0.5) * uSunTexel;
  float s00 = cur <= texture(uSunDepth, base).r ? 1.0 : 0.0;
  float s10 = cur <= texture(uSunDepth, base + vec2(uSunTexel.x, 0.0)).r ? 1.0 : 0.0;
  float s01 = cur <= texture(uSunDepth, base + vec2(0.0, uSunTexel.y)).r ? 1.0 : 0.0;
  float s11 = cur <= texture(uSunDepth, base + uSunTexel).r ? 1.0 : 0.0;
  return mix(mix(s00, s10, f.x), mix(s01, s11, f.x), f.y);
}

// Smooth PCSS (Percentage-Closer Soft Shadows) with bilinearly filtered 16-tap Vogel disk:
// zero halftone checkerboard grain, crisp contact shadows on stones, soft penumbra from the 15 m rim.
float sampleSunShadow(vec3 worldPos, vec3 Ng, float NoL) {
  float slopeBias = uSunBias + (1.0 - clamp(NoL, 0.0, 1.0)) * 0.0011;
  vec4 sc = uSunMatrix * vec4(worldPos + Ng * 0.032 + uSunDir * 0.025, 1.0);
  vec3 proj = sc.xyz / sc.w * 0.5 + 0.5;
  if (proj.x < 0.004 || proj.x > 0.996 || proj.y < 0.004 || proj.y > 0.996 || proj.z > 0.999) {
    return 0.0;
  }
  float cur = proj.z - slopeBias;

  // 1) Blocker search (8 taps across search footprint to estimate rim/rock distance)
  const vec2 searchDisk[8] = vec2[8](
    vec2(-0.24,  0.18), vec2( 0.41, -0.15), vec2(-0.18, -0.52), vec2( 0.58,  0.34),
    vec2(-0.72,  0.22), vec2( 0.16,  0.80), vec2( 0.78, -0.48), vec2(-0.56, -0.76)
  );
  vec2 searchRad = uSunTexel * 11.0;
  float blockerSum = 0.0;
  float blockers = 0.0;
  for (int i = 0; i < 8; i++) {
    vec2 uvS = clamp(proj.xy + searchDisk[i] * searchRad, vec2(0.002), vec2(0.998));
    float d = texture(uSunDepth, uvS).r;
    if (d < cur) {
      blockerSum += d;
      blockers += 1.0;
    }
  }
  if (blockers < 0.5) return 1.0;

  // Orthographic linear depth delta -> physical blocker distance -> clean soft penumbra radius
  float avgBlocker = blockerSum / blockers;
  float blockerDist = clamp(cur - avgBlocker, 0.0, 0.36);
  float penumbraTexels = clamp(1.3 + blockerDist * 32.0, 1.3, 10.5);
  vec2 spread = uSunTexel * penumbraTexels;

  // 2) 16-tap Vogel disk with bilinear 2x2 shadow comparison (64 effective sub-texel taps, zero stipple!)
  const vec2 pcfDisk[16] = vec2[16](
    vec2( 0.177,  0.000), vec2(-0.226,  0.207), vec2( 0.034, -0.394), vec2( 0.324,  0.345),
    vec2(-0.528, -0.059), vec2( 0.427, -0.415), vec2(-0.072,  0.652), vec2(-0.461, -0.542),
    vec2( 0.752,  0.097), vec2(-0.625,  0.509), vec2( 0.145, -0.836), vec2( 0.556,  0.684),
    vec2(-0.908, -0.178), vec2( 0.727, -0.606), vec2(-0.181,  0.955), vec2(-0.682, -0.712)
  );
  float sum = 0.0;
  for (int i = 0; i < 16; i++) {
    vec2 uvP = clamp(proj.xy + pcfDisk[i] * spread, vec2(0.002), vec2(0.998));
    sum += shadowCompareBilinear(uvP, cur);
  }
  return sum / 16.0;
}

float ggxD(float NoH, float rough) {
  float a = max(rough * rough, 0.02);
  float a2 = a * a;
  float d = NoH * NoH * (a2 - 1.0) + 1.0;
  return a2 / (3.14159265 * d * d);
}

/**
 * Physical porous-surface wetting response:
 * water filling surface pores increases internal absorption, darkening luminance
 * dramatically while enriching chromatic saturation instead of washing out to flat grey.
 */
vec3 applyPorousWet(vec3 dryCol, float wetAmt, float darkenStrength) {
  vec3 richWet = pow(max(dryCol, vec3(0.004)), vec3(1.30)) * vec3(0.27, 0.24, 0.21);
  return mix(dryCol, richWet, clamp(wetAmt * darkenStrength, 0.0, 1.0));
}

/**
 * Calibrated canyon multi-bounce lighting:
 * - Shadow-mapped direct sun
 * - Warm Navajo radiosity bounce on upward-lit & beam-adjacent rock
 * - Deep espresso-violet / cool slate shadow crevices so sculptural relief pops
 */
vec3 shadeCanyon(
  vec3 p,
  vec3 N,
  vec3 Ng,
  vec3 albedo,
  float rough,
  float ao,
  float skyVis,
  float finBoost,
  float wetAmount
) {
  vec3 V = normalize(cameraPosition - p);
  float NoV = max(dot(N, V), 0.02);
  float NoL = max(dot(N, uSunDir), 0.0);
  float shadow = sampleSunShadow(p, Ng, NoL);

  float f0 = mix(0.03, 0.065, wetAmount);
  vec3 H = normalize(V + uSunDir);
  float NoH = max(dot(N, H), 0.0);
  float VoH = max(dot(V, H), 0.0);
  float F = f0 + (1.0 - f0) * pow(1.0 - VoH, 5.0);
  float spec = ggxD(NoH, rough) * F / max(4.0 * NoV, 0.08);
  // Smooth terminator wrap avoids hard geometric shadow seams on rounded boulders
  float termWrap = smoothstep(0.0, 0.10, max(dot(Ng, uSunDir), 0.0));
  vec3 direct = (albedo / 3.14159 + vec3(spec) * (1.0 - rough * 0.45)) * uSunColor * (uSunStrength * 0.82) * NoL * shadow * termWrap;

  // 1) Upper-slit warm Navajo bounce (stronger cross-canyon wall radiosity fills shadow edges naturally)
  float upFace = smoothstep(-0.14, 0.80, N.y);
  float slitLight = pow(clamp(skyVis, 0.0, 1.0), 1.45);
  float grottoOpen = smoothstep(uStreamStart - 0.8, uStreamStart + 4.5, p.z);
  vec3 fieryBounce = mix(vec3(0.86, 0.25, 0.06), vec3(1.18, 0.54, 0.16), upFace) * (0.68 + 0.65 * finBoost);
  vec3 upperIndirect = albedo * fieryBounce * slitLight * (0.18 + 0.82 * upFace) * (0.42 + 0.44 * uBeamStrength);

  // 2) Floor sun-pool radiosity radiating up from the sunbeam landing spot
  vec3 toPool = uBeamPos - p;
  float poolDist = length(toPool);
  vec3 poolDir = toPool / max(poolDist, 0.05);
  float poolAtten = uBeamStrength * 2.4 / (1.0 + 0.34 * poolDist * poolDist);
  float poolNdot = clamp(dot(N, poolDir) * 0.85 + 0.15, 0.0, 1.0);
  vec3 poolBounce = albedo * vec3(1.42, 0.54, 0.12) * poolAtten * poolNdot;

  // 3) Cool cerulean sky fill from the canyon opening (natural soft skylight into shadowed banks)
  vec3 skyCol = mix(uSkyZenith, uSkyHorizon, 0.42);
  vec3 skyFill = albedo * skyCol * slitLight * (0.12 + 0.48 * grottoOpen) * (0.24 + 0.76 * upFace);

  // Specular wet film sky/canyon reflection on damp sand, walls & river cobbles
  vec3 R = reflect(-V, N);
  float fresnelV = f0 + (1.0 - f0) * pow(1.0 - NoV, 5.0);
  vec3 wetEnv = mix(uBounceColor * 0.24, skyCol * 0.92, clamp(R.y * 0.75 + 0.25, 0.0, 1.0));
  vec3 envSpec = wetEnv * fresnelV * (0.24 + 0.76 * skyVis) * mix(0.10, 1.85, wetAmount) * pow(max(1.0 - rough, 0.0), 1.35);

  // Deep overhang shadow floor (rich translucent color, never dead black slab)
  float underHang = smoothstep(0.1, -0.65, N.y);
  vec3 shadowCol = mix(uShadowTint * 1.15, vec3(0.085, 0.135, 0.185), grottoOpen * 0.62);
  vec3 deepAmbient = albedo * shadowCol * (0.17 + 0.16 * underHang);

  // Sculpt crevices with cavity AO^1.75 so contact seams & cracks stay rich while open shadow stays readable
  float aoSculpt = pow(clamp(ao, 0.06, 1.0), 1.75);
  vec3 indirect = (upperIndirect + poolBounce + skyFill + deepAmbient) * aoSculpt + envSpec * clamp(ao, 0.2, 1.0);

  // Subtle turquoise-water bounce light onto damp overhangs above the stream
  float aboveWater = p.y - uWaterY;
  float waterBounceMask = grottoOpen * smoothstep(-0.04, 0.12, aboveWater) * (1.0 - smoothstep(0.2, 2.5, aboveWater));
  float downFace = clamp(-N.y * 0.65 + 0.35, 0.0, 1.0);
  indirect += albedo * vec3(0.06, 0.44, 0.42) * waterBounceMask * downFace * (0.25 + 0.4 * skyVis) * ao;

  return direct + indirect;
}
`;

export function createWallMaterial(wallA: PbrSet, wallB: PbrSet, shared: CanyonUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      tADiff: { value: wallA.diff },
      tANor: { value: wallA.nor },
      tAArm: { value: wallA.arm },
      tBDiff: { value: wallB.diff },
      tBNor: { value: wallB.nor },
      tBArm: { value: wallB.arm },
    },
    vertexShader: /* glsl */ `
      attribute float aStrata;
      attribute float aSky;
      attribute float aAO;
      attribute float aFin;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying float vStrata;
      varying float vSky;
      varying float vAO;
      varying float vFin;
      varying float vViewZ;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vStrata = aStrata;
        vSky = aSky;
        vAO = aAO;
        vFin = aFin;
        vec4 mv = viewMatrix * wp;
        vViewZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${SHARED_GLSL}
      ${CAUSTIC_GLSL}
      uniform sampler2D tADiff, tANor, tAArm, tBDiff, tBNor, tBArm;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying float vStrata;
      varying float vSky;
      varying float vAO;
      varying float vFin;
      varying float vViewZ;

      vec3 navajoStrata(float s) {
        vec3 c0 = vec3(0.42, 0.14, 0.06); // deep burnt sienna
        vec3 c1 = vec3(0.68, 0.28, 0.10); // rich Navajo amber-orange
        vec3 c2 = vec3(0.76, 0.44, 0.20); // warm golden-ochre seam
        vec3 c3 = vec3(0.28, 0.09, 0.05); // dark hematite iron-oxide vein
        vec3 c4 = vec3(0.58, 0.20, 0.08); // glowing terracotta
        float t = fract(s * 0.24);
        vec3 col = mix(c0, c1, smoothstep(0.0, 0.24, t));
        col = mix(col, c2, smoothstep(0.24, 0.36, t) * (1.0 - smoothstep(0.36, 0.48, t)));
        col = mix(col, c3, smoothstep(0.47, 0.53, t) * (1.0 - smoothstep(0.53, 0.60, t)));
        col = mix(col, c4, smoothstep(0.60, 0.80, t));
        col = mix(col, c0, smoothstep(0.84, 1.0, t));
        return col;
      }

      void main() {
        if (uClipY > -50.0 && vWorld.y < uClipY) discard;
        vec3 Ng = normalize(vNormal);
        if (!gl_FrontFacing) Ng = -Ng;
        vec3 p = vWorld;
        float dist = length(cameraPosition - p);

        // Triplanar 2K CC0 Poly Haven scans blended across two scales
        float blendB = smoothstep(0.32, 0.68, fbm3(vec3(p.z * 0.18, vStrata * 0.28, 2.4)));
        vec3 pA = p * 0.46;
        vec3 pB = p * 0.28 + vec3(0.31, 0.57, 0.19);
        vec3 diffA = triSample(tADiff, pA, Ng).rgb;
        vec3 diffB = triSample(tBDiff, pB, Ng).rgb;
        vec3 armA = triSample(tAArm, pA, Ng).rgb;
        vec3 armB = triSample(tBArm, pB, Ng).rgb;
        vec3 scanDiff = mix(diffA, diffB, blendB * 0.65);
        vec3 scanArm = mix(armA, armB, blendB * 0.6);

        float scanLum = dot(scanDiff, vec3(0.299, 0.587, 0.114));
        vec3 detailFactor = mix(vec3(scanLum / 0.38), scanDiff / max(scanLum, 0.04) * (scanLum / 0.38), 0.38);
        detailFactor = clamp(detailFactor, 0.42, 1.52);

        float warp = fbm3(vec3(p.z * 0.18, vStrata * 0.22, p.x * 0.18));
        float s = vStrata + warp * 0.85;
        vec3 albedo = navajoStrata(s);

        // Anti-aliased fine sedimentary laminae
        float nearFade = 1.0 - smoothstep(5.0, 15.0, dist);
        float lam1 = s * 8.5 + sin(p.z * 1.3 + s * 0.8) * 0.4;
        float lam2 = s * 22.0 + warp * 4.0;
        float aa1 = (1.0 - smoothstep(0.22, 0.62, fwidth(lam1))) * (0.4 + 0.6 * nearFade);
        float aa2 = (1.0 - smoothstep(0.18, 0.50, fwidth(lam2))) * nearFade;
        float band1 = sin(lam1 * 6.28318) * 0.5 + 0.5;
        float band2 = sin(lam2 * 6.28318) * 0.5 + 0.5;
        albedo *= 1.0 - 0.16 * smoothstep(0.60, 1.0, band1) * aa1 - 0.08 * smoothstep(0.68, 1.0, band2) * aa2;

        albedo *= detailFactor;

        // Warm ochre-tan modulation in the grotto stream walls
        float grotto = smoothstep(uStreamStart - 1.0, uStreamStart + 4.0, p.z);
        albedo = mix(albedo, albedo * vec3(1.03, 1.06, 0.94), grotto * 0.35);
        albedo *= mix(0.76, 1.15, vFin);

        // Capillary wet waterline band, vertical water-seep streaks, and localized dark seep moss
        float waterZone = smoothstep(uStreamStart - 1.8, uStreamStart + 0.2, p.z);
        float above = p.y - uWaterY;
        float capWave = fbm3(vec3(p.z * 1.6, p.y * 1.2, p.x * 1.6)) * 0.18;
        float wetBand = waterZone * (1.0 - smoothstep(0.02, 0.44 + capWave, above));
        float seep = grotto * smoothstep(0.62, 0.84, vnoise3(vec3(p.z * 0.95, p.y * 0.18, 9.2)))
                   * (1.0 - smoothstep(0.0, 1.9 + 0.8 * warp, above));
        float wetAmt = clamp(max(wetBand, seep * 0.58), 0.0, 1.0);
        albedo = applyPorousWet(albedo, wetAmt, 0.98);

        // Localized deep dark-emerald canyon moss (strictly in wet seep pockets, never a wide green wash)
        float mossNoise = fbm3(vec3(p.x * 3.1, p.y * 3.4, p.z * 3.1));
        float mossPatch = smoothstep(0.60, 0.78, mossNoise);
        float mossMask = grotto
          * mossPatch
          * smoothstep(0.02, 0.10, above)
          * (1.0 - smoothstep(0.18, 0.75 + seep * 0.7, above))
          * clamp(Ng.y * 0.9 + 0.38, 0.0, 1.0);
        float mossTex = vnoise3(p * 24.0);
        vec3 mossCol = mix(vec3(0.032, 0.072, 0.018), vec3(0.072, 0.130, 0.030), mossTex);
        albedo = mix(albedo, mossCol, mossMask * 0.84);

        vec3 nA = triNormal(tANor, pA, Ng, 1.1);
        vec3 nB = triNormal(tBNor, pB, Ng, 0.95);
        vec3 N = normalize(mix(nA, nB, blendB * 0.6));

        // Distance-faded strata micro-relief bump
        float ridgeH = (band1 * 0.0022 * aa1 + band2 * 0.0008 * aa2) * nearFade * (1.0 - mossMask * 0.7);
        vec3 dpx = dFdx(p), dpy = dFdy(p);
        float dhx = dFdx(ridgeH), dhy = dFdy(ridgeH);
        vec3 r1 = cross(dpy, N), r2 = cross(N, dpx);
        float det = dot(dpx, r1);
        if (abs(det) > 1e-7) {
          vec3 grad = clamp(sign(det) * (dhx * r1 + dhy * r2) / abs(det), vec3(-0.35), vec3(0.35));
          N = normalize(N - grad);
        }

        float rough = clamp(mix(scanArm.g * 0.92, 0.16, wetAmt * 0.92), 0.14, 0.96);
        rough = mix(rough, 0.93, mossMask);
        float ao = clamp(vAO * mix(0.52, 1.0, scanArm.r), 0.12, 1.0);

        vec3 col = shadeCanyon(p, N, Ng, albedo, rough, ao, vSky, vFin, wetAmt * (1.0 - mossMask * 0.7));

        // Animated water caustics underwater & softly bounced onto wet overhangs
        float subMask = grotto * smoothstep(0.04, -0.05, above);
        float reflCausticMask = grotto * smoothstep(-0.02, 0.10, above) * (1.0 - smoothstep(0.22, 1.45, above)) * clamp(-N.y * 0.7 + 0.45, 0.0, 1.0);
        if (subMask > 0.01 || reflCausticMask > 0.01) {
          float cVal = caustics(p.xz * 1.45 + vec2(0.0, p.y * 0.3), uTime);
          col += albedo * vec3(0.32, 0.82, 0.80) * cVal * (subMask * 0.72 + reflCausticMask * 0.18) * (0.35 + 0.65 * vSky);
        }

        // Subtle atmospheric depth in the far grotto bend
        float fogAmt = 1.0 - exp(-dist * dist * 0.00038);
        vec3 fogCol = mix(vec3(0.14, 0.06, 0.04), vec3(0.10, 0.20, 0.22), grotto * 0.6);
        col = mix(col, fogCol, fogAmt * 0.35);

        if (uDepthPass > 0.5) {
          gl_FragColor = vec4(col, vViewZ);
        } else {
          gl_FragColor = vec4(col, 1.0);
        }
      }
    `,
  });
}

export function createFloorMaterial(sand: PbrSet, shared: CanyonUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      tSandDiff: { value: sand.diff },
      tSandNor: { value: sand.nor },
      tSandArm: { value: sand.arm },
    },
    vertexShader: /* glsl */ `
      attribute float aSky;
      attribute float aAO;
      attribute float aWet;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying float vSky;
      varying float vAO;
      varying float vWet;
      varying float vViewZ;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vSky = aSky;
        vAO = aAO;
        vWet = aWet;
        vec4 mv = viewMatrix * wp;
        vViewZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${SHARED_GLSL}
      ${CAUSTIC_GLSL}
      uniform sampler2D tSandDiff, tSandNor, tSandArm;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying float vSky;
      varying float vAO;
      varying float vWet;
      varying float vViewZ;

      void main() {
        if (uClipY > -50.0 && vWorld.y < uClipY) discard;
        vec3 Ng = normalize(vNormal);
        vec3 p = vWorld;
        float dist = length(cameraPosition - p);

        vec4 contact = sampleContact(p.xz);
        float rockAO = contact.r;
        float siltBank = contact.g;
        float vegSub = contact.b;

        vec2 uv1 = p.xz * 0.95;
        vec2 uv2 = p.xz * 2.6 + vec2(0.41, 0.73);
        vec3 s1 = texture(tSandDiff, uv1).rgb;
        vec3 s2 = texture(tSandDiff, uv2).rgb;
        vec3 arm1 = texture(tSandArm, uv1).rgb;

        // Unified warm Navajo terracotta sand -> warm river-buff sandstone sand on dry upper banks
        float grotto = smoothstep(uStreamStart - 1.2, uStreamStart + 3.2, p.z);
        float waterZone = smoothstep(uStreamStart - 1.8, uStreamStart + 0.2, p.z);
        float patchVar = fbm3(vec3(p.x * 0.85, 0.5, p.z * 0.85));
        vec3 dryCathedral = vec3(0.54, 0.32, 0.18);
        vec3 dryBank = mix(vec3(0.49, 0.33, 0.21), vec3(0.43, 0.30, 0.20), patchVar);
        vec3 drySandCol = mix(dryCathedral, dryBank, grotto * 0.80);

        float scanLum = dot(mix(s1, s2, 0.45), vec3(0.299, 0.587, 0.114));
        vec3 albedo = drySandCol * clamp(scanLum / 0.45, 0.66, 1.26);

        // Smooth continuous multi-scale quartz & mineral grit (zero blocky floor() squares at close range!)
        float grainFine = vnoise3(vec3(p.x * 165.0, 1.0, p.z * 165.0));
        float grainCoarse = vnoise3(vec3(p.x * 54.0, 2.3, p.z * 54.0));
        float pebbleSpeck = smoothstep(0.64, 0.90, vnoise3(vec3(p.x * 34.0, 5.7, p.z * 34.0)));
        float distFade = 1.0 - smoothstep(1.2, 6.5, dist);
        albedo *= 1.0 + ((grainFine - 0.5) * 0.18 + (grainCoarse - 0.5) * 0.16) * distFade;
        // Darker gritty mineral silt & coarse quartz pebbles accumulate tightly around boulder seams
        vec3 siltCol = mix(vec3(0.20, 0.14, 0.10), vec3(0.30, 0.24, 0.18), pebbleSpeck);
        albedo = mix(albedo, siltCol, clamp(siltBank * (0.50 + 0.36 * pebbleSpeck), 0.0, 0.80));

        // Calibrated real-scale capillary wet sand gradient (active from the very head of the stream!):
        // Dry light powdery sand (above > 0.15 m) -> unmistakable dark glossy wet shoreline (0..0.07 m) -> dark wet riverbed
        float above = p.y - uWaterY;
        float capNoise = (fbm3(vec3(p.x * 2.6, 1.4, p.z * 2.6)) - 0.5) * 0.07 + (grainCoarse - 0.5) * 0.022;
        float wickBoost = 0.05 * siltBank + 0.045 * vegSub;
        float dampTop = 0.155 + capNoise + wickBoost;
        float dampAmt = waterZone * (1.0 - smoothstep(0.02, dampTop, above));
        float satWet = waterZone * (1.0 - smoothstep(-0.005, 0.070 + capNoise * 0.5 + 0.025 * siltBank, above));
        float sub = waterZone * smoothstep(0.012, -0.040, above);

        // True porous darkening + chromatic enrichment for wet & submerged sand
        float totalWetColor = clamp(max(dampAmt, sub), 0.0, 1.0);
        albedo = applyPorousWet(albedo, totalWetColor, 1.0);
        // Distinct darker glistening capillary tide-line right where water laps the sandbar
        float meniscusEdge = satWet * (1.0 - sub);
        albedo *= 1.0 - 0.26 * meniscusEdge;
        float deepSilt = sub * smoothstep(-0.10, -0.55, above) * (0.65 + 0.35 * patchVar);
        albedo = mix(albedo, albedo * vec3(0.72, 0.74, 0.68), deepSilt * 0.45);

        // Damp organic humus & earthy mossy-soil substrate beneath every fern, sedge, and moss tuft
        float soilBreak = fbm3(vec3(p.x * 7.2, 3.1, p.z * 7.2));
        float microSoil = vnoise3(vec3(p.x * 32.0, 4.4, p.z * 32.0));
        float humusMask = smoothstep(0.06, 0.54, vegSub + (soilBreak - 0.5) * 0.28) * (1.0 - sub * 0.9);
        float mossFloorMask = smoothstep(0.42, 0.86, vegSub + (soilBreak - 0.45) * 0.34) * (1.0 - sub);
        vec3 darkHumus = vec3(0.072, 0.052, 0.032) * (0.72 + 0.56 * microSoil);
        vec3 dampMossSoil = mix(vec3(0.038, 0.068, 0.020), vec3(0.068, 0.115, 0.030), microSoil);
        albedo = mix(albedo, darkHumus, humusMask * 0.92);
        albedo = mix(albedo, dampMossSoil, mossFloorMask * 0.72);

        vec3 n1 = texture(tSandNor, uv1).xyz * 2.0 - 1.0;
        vec3 n2 = texture(tSandNor, uv2).xyz * 2.0 - 1.0;
        float gritAmp = 0.22 + 0.24 * siltBank + 0.22 * humusMask;
        vec2 gGrad = vec2(
          vnoise3(vec3(p.x * 165.0 + 0.45, 3.0, p.z * 165.0)) - grainFine,
          vnoise3(vec3(p.x * 165.0, 3.0, p.z * 165.0 + 0.45)) - grainFine
        ) * gritAmp * distFade;
        // Saturated water film smooths powdery micro-grains so the wet rim gleams realistically
        float filmSmooth = 1.0 - 0.52 * meniscusEdge * (1.0 - humusMask);
        vec3 N = normalize(vec3(
          Ng.x + (n1.x * 0.65 + n2.x * 0.38 + gGrad.x) * filmSmooth,
          Ng.y,
          Ng.z + (n1.y * 0.65 + n2.y * 0.38 + gGrad.y) * filmSmooth
        ));

        // Roughness: powdery matte dry sand (0.92) -> damp (0.34) -> glossy glistening waterline (0.09)
        float dryRough = clamp(arm1.g * 0.96, 0.82, 0.96);
        float rough = mix(dryRough, 0.34, dampAmt * 0.88);
        rough = mix(rough, 0.09, meniscusEdge);
        rough = mix(rough, 0.24, sub);
        rough = mix(rough, 0.95, max(humusMask * 0.85, mossFloorMask));

        // Contact AO from canyon walls, nestled rocks, and plant root crowns
        float rockShadow = mix(1.0, 0.26, rockAO);
        float ao = clamp(vAO * mix(0.68, 1.0, arm1.r) * rockShadow * (1.0 - 0.34 * humusMask), 0.12, 1.0);
        float wetSheen = clamp(max(meniscusEdge, dampAmt * 0.56) * (1.0 - humusMask * 0.85) * (1.0 - sub * 0.55), 0.0, 1.0);
        vec3 col = shadeCanyon(p, N, Ng, albedo, rough, ao, vSky, 0.0, wetSheen);

        // Surface-conforming sunlit golden pool where the midday ray hits the dry sand (avoid blowing out sunlit sand)
        float shadow = sampleSunShadow(p, Ng, max(dot(N, uSunDir), 0.0));
        float beamR = length(p.xz - uBeamPos.xz);
        float beamSpot = exp(-beamR * beamR * 2.4) * uBeamStrength * (1.0 - grotto);
        col += albedo * vec3(1.15, 0.72, 0.32) * beamSpot * (1.0 - shadow * 0.55) * (0.65 + 0.35 * max(dot(N, uSunDir), 0.0));

        // Subtle organic quartz micro-shimmer strictly on directly sunlit dry sand (zero blocky dots in shadow!)
        vec3 V = normalize(cameraPosition - p);
        vec3 H = normalize(V + uSunDir);
        float glintMask = smoothstep(0.76, 0.94, vnoise3(vec3(p.x * 180.0, 7.3, p.z * 180.0)))
                        * smoothstep(0.68, 0.90, vnoise3(vec3(p.x * 310.0 + 4.1, 2.1, p.z * 310.0)));
        float glint = glintMask * pow(max(dot(N, H), 0.0), 32.0) * distFade;
        float sunLit = max(shadow, beamSpot * 0.85);
        col += uSunColor * glint * sunLit * 1.45 * (1.0 - totalWetColor * 0.90) * (1.0 - humusMask);

        // Animated golden-turquoise underwater caustics on the dark wet riverbed
        if (sub > 0.01) {
          float cVal = caustics(p.xz * 1.55, uTime);
          float depthFade = exp(-max(0.0, -above) * 0.85);
          col += albedo * vec3(0.45, 0.95, 0.90) * cVal * sub * depthFade * (0.38 + 0.85 * shadow + 0.55 * vSky) * rockShadow;
        }

        if (uDepthPass > 0.5) {
          gl_FragColor = vec4(col, vViewZ);
        } else {
          gl_FragColor = vec4(col, 1.0);
        }
      }
    `,
  });
}

export function createStoneMaterial(rock: PbrSet, shared: CanyonUniforms, isGravel: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      tRockNor: { value: rock.nor },
      tRockDiff: { value: rock.diff },
    },
    vertexShader: /* glsl */ `
      attribute float aAO;
      attribute vec3 iColor;
      attribute float iSeed;
      attribute float iSky;
      attribute float iFloorY;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vLocal;
      varying vec3 vColor;
      varying float vAO;
      varying float vSeed;
      varying float vSky;
      varying float vFloorY;
      varying float vViewZ;
      void main() {
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vLocal = position;
        vColor = iColor;
        vAO = aAO;
        vSeed = iSeed;
        vSky = iSky;
        vFloorY = iFloorY;
        vec4 mv = viewMatrix * wp;
        vViewZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${SHARED_GLSL}
      ${CAUSTIC_GLSL}
      uniform sampler2D tRockNor, tRockDiff;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vLocal;
      varying vec3 vColor;
      varying float vAO;
      varying float vSeed;
      varying float vSky;
      varying float vFloorY;
      varying float vViewZ;

      void main() {
        if (uClipY > -50.0 && vWorld.y < uClipY) discard;
        vec3 Ng = normalize(vNormal);
        vec3 p = vWorld;
        vec3 lp = vLocal * 2.4 + vec3(vSeed * 19.3, vSeed * 7.1, vSeed * 11.7);

        // Rich mineral grain, weathered iron mottling, and crystalline flecks
        float speck = vnoise3(lp * 24.0) * 0.55 + vnoise3(lp * 62.0) * 0.45;
        float blotch = fbm3(lp * 2.6);
        vec3 scanT = triSample(tRockDiff, p * 1.25 + vSeed, Ng).rgb;
        float scanL = dot(scanT, vec3(0.299, 0.587, 0.114));
        vec3 albedo = vColor * (0.72 + 0.42 * speck) * (0.76 + 0.42 * blotch) * clamp(scanL / 0.40, 0.70, 1.24);

        // Subtle mineral stratification / quartz veins on a subset of larger stones
        float vein = 1.0 - smoothstep(0.0, 0.011, abs(sin(dot(lp, vec3(2.4, 4.9, 1.8)) * 2.8 + blotch * 3.2)));
        albedo = mix(albedo, vec3(0.68, 0.65, 0.60), vein * step(0.70, fract(vSeed * 9.31)) * ${isGravel ? '0.0' : '0.24'});

        // Rock-to-sand seam: sand & damp river silt nestle organically onto the lowest 0..8.5 cm of the stone
        float grotto = smoothstep(uStreamStart - 1.4, uStreamStart + 2.2, p.z);
        float waterZone = smoothstep(uStreamStart - 1.8, uStreamStart + 0.2, p.z);
        float sandDist = p.y - vFloorY;
        float seamNoise = (fbm3(p * 8.5 + vec3(vSeed * 5.1, 1.3, vSeed * 3.7)) - 0.5) * 0.055 + (speck - 0.5) * 0.018;
        float sandSeamAO = mix(${isGravel ? '0.46' : '0.24'}, 1.0, smoothstep(-0.015, ${isGravel ? '0.055' : '0.16'}, sandDist + seamNoise * 0.6));
        float sandCrust = (1.0 - smoothstep(-0.015, ${isGravel ? '0.032' : '0.088'}, sandDist + seamNoise))
                        * smoothstep(-0.45, 0.30, Ng.y);

        // Matching dry sand color before wetness is applied so rock-sand seam welds seamlessly
        vec3 matchingSand = mix(vec3(0.52, 0.31, 0.18), vec3(0.45, 0.31, 0.20), grotto * 0.85) * (0.80 + 0.38 * speck);
        albedo = mix(albedo, matchingSand, sandCrust * ${isGravel ? '0.54' : '0.84'});

        // Calibrated dry-crown vs dark glossy wet lower skirt on river stones:
        // Above +0.15 m = clearly lighter matte dry rock; 0..+0.095 m = dark glossy capillary wet band; <0 = dark submerged stone
        float above = p.y - uWaterY;
        float capWave = (fbm3(p * 4.2 + vec3(vSeed * 11.3, 0.0, vSeed * 6.7)) - 0.5) * 0.075;
        float wetBand = waterZone * (1.0 - smoothstep(0.02, 0.145 + capWave, above));
        float satStone = waterZone * (1.0 - smoothstep(-0.005, 0.085 + capWave * 0.55, above));
        // Capillary wicking climbs ~10 cm up from wet sand bases on shore stones
        float baseWick = waterZone * (1.0 - smoothstep(0.0, 0.105, sandDist + seamNoise * 0.5))
                       * (1.0 - smoothstep(0.04, 0.24, above)) * 0.92;
        float wetAmt = clamp(max(wetBand, baseWick), 0.0, 1.0);
        float sub = waterZone * smoothstep(0.012, -0.025, above);

        // Unmistakable physical wet stone darkening & deep saturation
        albedo = applyPorousWet(albedo, max(wetAmt, sub), 1.0);
        // Extra dark glistening waterline band right at water contact
        albedo *= 1.0 - 0.26 * satStone * (1.0 - sub * 0.35);

        // Subtle organic waterline biofilm / dark mineral stain right around the stream surface
        float bioRing = waterZone
          * smoothstep(-0.16, -0.01, above)
          * (1.0 - smoothstep(0.01, 0.08 + capWave * 0.45, above))
          * smoothstep(0.34, 0.70, blotch);
        albedo = mix(albedo, albedo * vec3(0.54, 0.62, 0.38), bioRing * ${isGravel ? '0.36' : '0.56'});

        // Subtle dark river moss clinging only to sheltered damp boulder pockets
        float topUp = smoothstep(0.45, 0.85, Ng.y);
        float moss = ${isGravel ? '0.0' : '1.0'} * grotto * topUp
          * smoothstep(0.03, 0.12, above)
          * (1.0 - smoothstep(0.18, 0.48, above))
          * smoothstep(0.58, 0.76, blotch);
        vec3 mossCol = mix(vec3(0.035, 0.078, 0.020), vec3(0.075, 0.135, 0.032), speck);
        albedo = mix(albedo, mossCol, moss * 0.82);

        vec3 N = triNormal(tRockNor, p * (1.28 + ${isGravel ? '1.8' : '0.48'}) + vSeed, Ng, ${isGravel ? '0.72' : '1.08'});
        // Dry matte stone (0.86) -> damp (0.30) -> glossy glistening wet film (0.08) -> submerged wet stone (0.20)
        float rough = mix(0.86, 0.28, wetAmt);
        rough = mix(rough, 0.08, satStone * (1.0 - sub * 0.65));
        rough = mix(rough, 0.20, sub);
        rough = mix(rough, 0.90, sandCrust * (1.0 - wetAmt * 0.78));
        rough = mix(rough, 0.94, moss);

        float ao = clamp(vAO * sandSeamAO, 0.12, 1.0);
        float wetSheen = clamp(max(satStone, wetAmt * 0.65) * (1.0 - sub * 0.65) * (1.0 - moss * 0.85), 0.0, 1.0);
        vec3 col = shadeCanyon(p, N, Ng, albedo, rough, ao, vSky, 0.0, wetSheen);

        if (sub > 0.01) {
          float cVal = caustics(p.xz * 1.55, uTime);
          float depthFade = exp(-max(0.0, -above) * 0.85);
          float shadow = sampleSunShadow(p, Ng, max(dot(N, uSunDir), 0.0));
          col += albedo * vec3(0.45, 0.95, 0.90) * cVal * sub * depthFade * (0.38 + 0.85 * shadow + 0.55 * vSky) * sandSeamAO;
        }

        if (uDepthPass > 0.5) {
          gl_FragColor = vec4(col, vViewZ);
        } else {
          gl_FragColor = vec4(col, 1.0);
        }
      }
    `,
  });
}
