// Physically-inspired PBR shaders for sculpted Navajo sandstone walls,
// granular quartz sand, fractured river cobbles, and dynamic multi-bounce canyon light.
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
  };
}

const SHARED_GLSL = /* glsl */ `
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

float sampleSunShadow(vec3 worldPos, vec3 Ng, float NoL) {
  float slopeBias = uSunBias + (1.0 - clamp(NoL, 0.0, 1.0)) * 0.0014;
  vec4 sc = uSunMatrix * vec4(worldPos + Ng * 0.045 + uSunDir * 0.04, 1.0);
  vec3 proj = sc.xyz / sc.w * 0.5 + 0.5;
  if (proj.x < 0.002 || proj.x > 0.998 || proj.y < 0.002 || proj.y > 0.998 || proj.z > 0.999) {
    return 0.0;
  }
  float cur = proj.z - slopeBias;
  // Interleaved gradient noise rotation for smooth, staircase-free 12-tap Poisson PCF penumbra
  float ang = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
  float ca = cos(ang), sa = sin(ang);
  mat2 rot = mat2(ca, -sa, sa, ca);
  vec2 spread = uSunTexel * 2.6;
  const vec2 disk[12] = vec2[12](
    vec2(-0.326, -0.406), vec2(-0.840, -0.074), vec2(-0.696,  0.457),
    vec2(-0.203,  0.621), vec2( 0.962, -0.195), vec2( 0.473, -0.480),
    vec2( 0.519,  0.767), vec2( 0.185, -0.893), vec2( 0.507,  0.064),
    vec2( 0.896,  0.412), vec2(-0.322, -0.933), vec2(-0.792, -0.598)
  );
  float sum = 0.0;
  for (int i = 0; i < 12; i++) {
    vec2 off = rot * disk[i] * spread;
    float d = texture(uSunDepth, proj.xy + off).r;
    sum += cur <= d ? 1.0 : 0.0;
  }
  return sum / 12.0;
}

float ggxD(float NoH, float rough) {
  float a = max(rough * rough, 0.02);
  float a2 = a * a;
  float d = NoH * NoH * (a2 - 1.0) + 1.0;
  return a2 / (3.14159265 * d * d);
}

/**
 * Calibrated Antelope / Narrows multi-bounce lighting:
 * - Strong shadow-mapped direct sun
 * - Rich fiery tangerine/amber radiosity bounce ONLY on upward-lit & beam-adjacent rock
 * - Deep espresso-violet / cool slate shadow crevices so sculptural relief pops dramatically!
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

  float f0 = mix(0.03, 0.06, wetAmount);
  vec3 H = normalize(V + uSunDir);
  float NoH = max(dot(N, H), 0.0);
  float VoH = max(dot(V, H), 0.0);
  float F = f0 + (1.0 - f0) * pow(1.0 - VoH, 5.0);
  float spec = ggxD(NoH, rough) * F / max(4.0 * NoV, 0.08);
  vec3 direct = (albedo / 3.14159 + vec3(spec) * (1.0 - rough * 0.5)) * uSunColor * uSunStrength * NoL * shadow;

  // 1) Upper-slit warm Navajo bounce: intense fiery orange on upward-facing curved fins,
  //    falling off steeply underneath overhangs (Antelope's signature gold-over-violet contrast!)
  float upFace = smoothstep(-0.12, 0.82, N.y);
  float slitLight = pow(clamp(skyVis, 0.0, 1.0), 1.65);
  float grottoOpen = smoothstep(uStreamStart - 0.8, uStreamStart + 4.5, p.z);
  vec3 fieryBounce = mix(vec3(0.85, 0.22, 0.04), vec3(1.18, 0.52, 0.14), upFace) * (0.65 + 0.70 * finBoost);
  vec3 upperIndirect = albedo * fieryBounce * slitLight * (0.14 + 0.86 * upFace) * (0.38 + 0.44 * uBeamStrength);

  // 2) Floor sun-pool radiosity: intense golden-amber bounce radiating UP from the sunbeam landing spot!
  vec3 toPool = uBeamPos - p;
  float poolDist = length(toPool);
  vec3 poolDir = toPool / max(poolDist, 0.05);
  float poolAtten = uBeamStrength * 2.4 / (1.0 + 0.34 * poolDist * poolDist);
  float poolNdot = clamp(dot(N, poolDir) * 0.85 + 0.15, 0.0, 1.0);
  vec3 poolBounce = albedo * vec3(1.45, 0.52, 0.10) * poolAtten * poolNdot;

  // 3) Cool cerulean sky fill from the slit (stronger in the open grotto, crisp in shadows)
  vec3 skyCol = mix(uSkyZenith, uSkyHorizon, 0.38);
  vec3 skyFill = albedo * skyCol * slitLight * (0.08 + 0.36 * grottoOpen) * (0.18 + 0.82 * upFace);

  // Specular wet sky/wall reflection on damp rocks & cobbles
  vec3 R = reflect(-V, N);
  float fresnelV = f0 + (1.0 - f0) * pow(1.0 - NoV, 5.0);
  vec3 wetEnv = mix(uBounceColor * 0.18, skyCol * 0.85, clamp(R.y * 0.7 + 0.3, 0.0, 1.0));
  vec3 envSpec = wetEnv * fresnelV * (0.2 + 0.8 * skyVis) * mix(0.12, 1.55, wetAmount) * (1.0 - rough);

  // Deep dramatic overhang shadow floor (rich espresso-violet in dry slot, cool dark slate in grotto)
  float underHang = smoothstep(0.1, -0.65, N.y);
  vec3 shadowCol = mix(uShadowTint, vec3(0.06, 0.10, 0.15), grottoOpen * 0.6);
  vec3 deepAmbient = albedo * shadowCol * (0.13 + 0.16 * underHang);

  // Strongly sculpt crevices with cavity AO^1.85 so dark cracks pop like a real photograph!
  float aoSculpt = pow(clamp(ao, 0.06, 1.0), 1.85);
  vec3 indirect = (upperIndirect + poolBounce + skyFill + deepAmbient) * aoSculpt + envSpec * ao;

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
        // Rich, saturated Antelope & Zion Navajo sandstone bands (no washed-out beige!)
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

        // Anti-aliased fine sedimentary laminae (fades cleanly with distance — zero moire!)
        float nearFade = 1.0 - smoothstep(5.0, 15.0, dist);
        float lam1 = s * 8.5 + sin(p.z * 1.3 + s * 0.8) * 0.4;
        float lam2 = s * 22.0 + warp * 4.0;
        float aa1 = (1.0 - smoothstep(0.22, 0.62, fwidth(lam1))) * (0.4 + 0.6 * nearFade);
        float aa2 = (1.0 - smoothstep(0.18, 0.50, fwidth(lam2))) * nearFade;
        float band1 = sin(lam1 * 6.28318) * 0.5 + 0.5;
        float band2 = sin(lam2 * 6.28318) * 0.5 + 0.5;
        albedo *= 1.0 - 0.16 * smoothstep(0.60, 1.0, band1) * aa1 - 0.08 * smoothstep(0.68, 1.0, band2) * aa2;

        albedo *= detailFactor;

        // Warm ochre-tan sandstone modulation in the grotto stream walls (like Zion Narrows)
        float grotto = smoothstep(uStreamStart - 1.0, uStreamStart + 4.0, p.z);
        albedo = mix(albedo, albedo * vec3(1.04, 1.08, 0.95), grotto * 0.38);
        albedo *= mix(0.76, 1.15, vFin);

        // Wet waterline band, water-seep streaks, and damp velvety moss
        float above = p.y - uWaterY;
        float wetBand = grotto * (1.0 - smoothstep(0.06, 0.55 + 0.25 * warp, above));
        float seep = grotto * smoothstep(0.58, 0.82, vnoise3(vec3(p.z * 0.95, p.y * 0.18, 9.2)))
                   * (1.0 - smoothstep(0.0, 2.2 + 1.0 * warp, above));
        float wetAmt = clamp(max(wetBand, seep * 0.6), 0.0, 1.0);
        albedo *= mix(1.0, 0.44, wetAmt);

        float mossNoise = fbm3(vec3(p.x * 2.8, p.y * 3.2, p.z * 2.8));
        float mossMask = grotto
          * smoothstep(0.48, 0.68, mossNoise)
          * smoothstep(-0.02, 0.08, above)
          * (1.0 - smoothstep(0.18, 1.15 + seep * 1.0, above))
          * clamp(Ng.y * 0.8 + 0.55, 0.0, 1.0);
        vec3 mossCol = vec3(0.09, 0.19, 0.05) * (0.7 + 0.65 * vnoise3(p * 18.0));
        albedo = mix(albedo, mossCol, mossMask * 0.84);

        vec3 nA = triNormal(tANor, pA, Ng, 1.1);
        vec3 nB = triNormal(tBNor, pB, Ng, 0.95);
        vec3 N = normalize(mix(nA, nB, blendB * 0.6));

        // Clean distance-faded strata micro-relief bump (zero grazing-angle shimmering!)
        float ridgeH = (band1 * 0.0022 * aa1 + band2 * 0.0008 * aa2) * nearFade * (1.0 - mossMask * 0.7);
        vec3 dpx = dFdx(p), dpy = dFdy(p);
        float dhx = dFdx(ridgeH), dhy = dFdy(ridgeH);
        vec3 r1 = cross(dpy, N), r2 = cross(N, dpx);
        float det = dot(dpx, r1);
        if (abs(det) > 1e-7) {
          vec3 grad = clamp(sign(det) * (dhx * r1 + dhy * r2) / abs(det), vec3(-0.35), vec3(0.35));
          N = normalize(N - grad);
        }

        float rough = clamp(mix(scanArm.g * 0.92, 0.22, wetAmt * 0.85), 0.18, 0.96);
        rough = mix(rough, 0.92, mossMask);
        float ao = clamp(vAO * mix(0.52, 1.0, scanArm.r), 0.12, 1.0);

        vec3 col = shadeCanyon(p, N, Ng, albedo, rough, ao, vSky, vFin, wetAmt);

        // Animated water caustics underwater & softly bounced onto wet overhangs
        float subMask = grotto * smoothstep(0.04, -0.05, above);
        float reflCausticMask = grotto * smoothstep(-0.02, 0.12, above) * (1.0 - smoothstep(0.25, 2.0, above)) * clamp(-N.y * 0.7 + 0.45, 0.0, 1.0);
        if (subMask > 0.01 || reflCausticMask > 0.01) {
          float cVal = caustics(p.xz * 1.45 + vec2(0.0, p.y * 0.3), uTime);
          col += albedo * vec3(0.35, 0.85, 0.82) * cVal * (subMask * 0.75 + reflCausticMask * 0.28) * (0.35 + 0.65 * vSky);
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

        vec2 uv1 = p.xz * 0.95;
        vec2 uv2 = p.xz * 2.6 + vec2(0.41, 0.73);
        vec3 s1 = texture(tSandDiff, uv1).rgb;
        vec3 s2 = texture(tSandDiff, uv2).rgb;
        vec3 arm1 = texture(tSandArm, uv1).rgb;

        // Warm ochre desert sand in dry cathedral -> clean pale cream-buff river sand on the cobble bar!
        float grotto = smoothstep(uStreamStart - 1.5, uStreamStart + 2.5, p.z);
        vec3 drySandCol = mix(vec3(0.64, 0.39, 0.22), vec3(0.72, 0.65, 0.54), grotto * 0.85);
        float scanLum = dot(mix(s1, s2, 0.45), vec3(0.299, 0.587, 0.114));
        vec3 albedo = drySandCol * clamp(scanLum / 0.46, 0.65, 1.32);

        // Tactile individual sand grains visible up close
        float grainFine = hash31(floor(vec3(p.x * 280.0, 1.0, p.z * 280.0)));
        float grainMed = vnoise3(vec3(p.x * 64.0, 2.3, p.z * 64.0));
        float distFade = 1.0 - smoothstep(1.8, 8.5, dist);
        albedo *= 1.0 + ((grainFine - 0.5) * 0.28 + (grainMed - 0.5) * 0.18) * distFade;

        // Capillary wet sand rim right along the stream edge
        float above = p.y - uWaterY;
        float wetRim = grotto * (1.0 - smoothstep(0.01, 0.20, above));
        float sub = grotto * smoothstep(0.02, -0.04, above);
        albedo *= mix(1.0, 0.56, wetRim * (1.0 - sub * 0.35));

        vec3 n1 = texture(tSandNor, uv1).xyz * 2.0 - 1.0;
        vec3 n2 = texture(tSandNor, uv2).xyz * 2.0 - 1.0;
        vec2 gGrad = vec2(
          hash31(floor(vec3(p.x * 260.0 + 1.0, 3.0, p.z * 260.0))) - grainFine,
          hash31(floor(vec3(p.x * 260.0, 3.0, p.z * 260.0 + 1.0))) - grainFine
        ) * 0.42 * distFade;
        vec3 N = normalize(vec3(
          Ng.x + (n1.x * 0.65 + n2.x * 0.38) + gGrad.x,
          Ng.y,
          Ng.z + (n1.y * 0.65 + n2.y * 0.38) + gGrad.y
        ));

        float rough = mix(clamp(arm1.g * 0.94, 0.72, 0.96), 0.22, wetRim * (1.0 - sub * 0.4));
        float ao = clamp(vAO * mix(0.68, 1.0, arm1.r), 0.22, 1.0);
        vec3 col = shadeCanyon(p, N, Ng, albedo, rough, ao, vSky, 0.0, wetRim);

        // True surface-conforming sunlit golden pool where the midday Antelope beam hits the dry sand!
        float beamR = length(p.xz - uBeamPos.xz);
        float beamSpot = exp(-beamR * beamR * 2.4) * uBeamStrength * (1.0 - grotto);
        col += albedo * vec3(1.55, 0.98, 0.44) * beamSpot * (0.65 + 0.35 * max(dot(N, uSunDir), 0.0));

        // Micro-quartz sand sparkles in sunlit areas
        vec3 V = normalize(cameraPosition - p);
        vec3 H = normalize(V + uSunDir);
        float glintCell = hash31(floor(vec3(p.x * 220.0, 7.0, p.z * 220.0)));
        float glint = step(0.962, glintCell) * pow(max(dot(N, H), 0.0), 28.0) * distFade;
        float shadow = sampleSunShadow(p, Ng, max(dot(N, uSunDir), 0.0));
        col += uSunColor * glint * (0.18 + (shadow + beamSpot) * 1.6) * (1.0 - sub);

        // Animated golden-turquoise underwater caustics on the riverbed
        if (sub > 0.01) {
          float cVal = caustics(p.xz * 1.55, uTime);
          float depthFade = exp(-max(0.0, -above) * 0.9);
          col += albedo * vec3(0.45, 0.92, 0.88) * cVal * sub * depthFade * (0.35 + 0.85 * shadow + 0.55 * vSky);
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
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vLocal;
      varying vec3 vColor;
      varying float vAO;
      varying float vSeed;
      varying float vSky;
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
      varying float vViewZ;

      void main() {
        if (uClipY > -50.0 && vWorld.y < uClipY) discard;
        vec3 Ng = normalize(vNormal);
        vec3 p = vWorld;
        vec3 lp = vLocal * 2.4 + vec3(vSeed * 19.3, vSeed * 7.1, vSeed * 11.7);

        // Rich mineral grain & crystalline flecks
        float speck = vnoise3(lp * 24.0) * 0.55 + vnoise3(lp * 62.0) * 0.45;
        float blotch = fbm3(lp * 2.6);
        vec3 scanT = triSample(tRockDiff, p * 1.2 + vSeed, Ng).rgb;
        float scanL = dot(scanT, vec3(0.299, 0.587, 0.114));
        vec3 albedo = vColor * (0.72 + 0.42 * speck) * (0.76 + 0.42 * blotch) * clamp(scanL / 0.38, 0.72, 1.28);

        // Hair-thin subtle quartz veins on ~30% of larger river cobbles (never chalky stripes!)
        float vein = 1.0 - smoothstep(0.0, 0.012, abs(sin(dot(lp, vec3(2.4, 4.9, 1.8)) * 2.8 + blotch * 3.2)));
        albedo = mix(albedo, vec3(0.84, 0.82, 0.78), vein * step(0.68, fract(vSeed * 9.31)) * ${isGravel ? '0.0' : '0.28'});

        // Wet shoreline darkening + glossy sheen near & below waterline
        float grotto = smoothstep(uStreamStart - 1.5, uStreamStart + 1.5, p.z);
        float above = p.y - uWaterY;
        float wetAmt = grotto * (1.0 - smoothstep(0.01, 0.14, above));
        float sub = grotto * smoothstep(0.02, -0.02, above);
        albedo *= mix(1.0, 0.50, wetAmt);

        // Velvety moss patch on top of larger emergent boulders
        float topUp = smoothstep(0.45, 0.85, Ng.y);
        float moss = ${isGravel ? '0.0' : '1.0'} * grotto * topUp * smoothstep(0.03, 0.14, above) * (1.0 - smoothstep(0.2, 0.65, above)) * smoothstep(0.54, 0.74, blotch);
        albedo = mix(albedo, vec3(0.10, 0.21, 0.05), moss * 0.8);

        vec3 N = triNormal(tRockNor, p * (1.25 + ${isGravel ? '1.8' : '0.45'}) + vSeed, Ng, ${isGravel ? '0.7' : '1.05'});
        float rough = mix(0.82, 0.16, wetAmt * (1.0 - sub * 0.35));
        rough = mix(rough, 0.92, moss);

        vec3 col = shadeCanyon(p, N, Ng, albedo, rough, vAO, vSky, 0.0, wetAmt);

        if (sub > 0.01) {
          float cVal = caustics(p.xz * 1.55, uTime);
          float depthFade = exp(-max(0.0, -above) * 0.9);
          float shadow = sampleSunShadow(p, Ng, max(dot(N, uSunDir), 0.0));
          col += albedo * vec3(0.45, 0.92, 0.88) * cVal * sub * depthFade * (0.35 + 0.85 * shadow + 0.55 * vSky);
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
