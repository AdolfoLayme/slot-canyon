import * as THREE from 'three';
import { CANYON_LIGHT_GLSL, NOISE_GLSL, SUN_SHADOW_GLSL, TBN_GLSL } from './glsl';
import type { PbrSet } from './textures';

export interface SharedUniforms {
  uSunDepth: { value: THREE.Texture | null };
  uSunMatrix: { value: THREE.Matrix4 };
  uSunTexel: { value: THREE.Vector2 };
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uSkyIrr: { value: THREE.Color };
  uBounceTop: { value: THREE.Color };
  uBounceDeep: { value: THREE.Color };
  uBounce: { value: number };
  uRimY: { value: number };
  uTime: { value: number };
  uWind: { value: number };
  uFill: { value: THREE.Color };
  uBounds: { value: THREE.Texture | null };
  uLength: { value: number };
}

export function createSharedUniforms(rimY: number, length: number): SharedUniforms {
  return {
    uSunDepth: { value: null },
    uSunMatrix: { value: new THREE.Matrix4() },
    uSunTexel: { value: new THREE.Vector2(1 / 1024, 1 / 4096) },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color(1, 1, 1) },
    uSkyIrr: { value: new THREE.Color(0.3, 0.4, 0.6) },
    uBounceTop: { value: new THREE.Color(1, 0.7, 0.45) },
    uBounceDeep: { value: new THREE.Color(1, 0.4, 0.2) },
    uBounce: { value: 1 },
    uRimY: { value: rimY },
    uTime: { value: 0 },
    uWind: { value: 0.4 },
    uFill: { value: new THREE.Color(0.5, 0.2, 0.3) },
    uBounds: { value: null },
    uLength: { value: length },
  };
}

const VERTEX_DECL = /* glsl */ `
attribute vec2 aUv;
attribute float aSky;
varying vec3 vWorld;
varying vec3 vWorldN;
varying vec2 vSurfUv;
varying float vSky;
`;
const VERTEX_BODY = /* glsl */ `
vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
vWorldN = normalize(mat3(modelMatrix) * objectNormal);
vSurfUv = aUv;
vSky = aSky;
`;

const FRAG_DECL = /* glsl */ `
varying vec3 vWorld;
varying vec3 vWorldN;
varying vec2 vSurfUv;
varying float vSky;
${NOISE_GLSL}
${SUN_SHADOW_GLSL}
${TBN_GLSL}
${CANYON_LIGHT_GLSL}
`;

/** Replace lighting so the sun uses our light-space depth and indirect light models the slot's bounce. */
function lightingChunks(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = surfRough;')
    .replace('#include <normal_fragment_maps>', /* glsl */ `
      {
        mat3 tf = cotangentFrame(normal, -vViewPosition, surfUv);
        normal = normalize(tf * surfNt);
      }
      vec3 nWorld = normalize((vec4(normal, 0.0) * viewMatrix).xyz);`)
    .replace('#include <lights_fragment_begin>', /* glsl */ `
      #include <lights_fragment_begin>
      {
        IncidentLight sunL;
        sunL.direction = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
        float vis = sunVisibilityPCF(vWorld + normalize(vWorldN) * 0.035);
        sunL.color = uSunColor * vis;
        sunL.visible = true;
        RE_Direct(sunL, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
      }`)
    .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\nirradiance += canyonIndirect(vWorld, nWorld, vSky);')
    .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= surfAO;');
}

export function createWallMaterial(a: PbrSet, b: PbrSet, shared: SharedUniforms): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, side: THREE.FrontSide });
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, shared, {
      tADiff: { value: a.diff }, tANor: { value: a.nor }, tAArm: { value: a.arm },
      tBDiff: { value: b.diff }, tBNor: { value: b.nor }, tBArm: { value: b.arm },
      uNormalScale: { value: 0.22 },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_DECL}\nattribute float aStrata;\nattribute float aGroove;\nvarying float vStrata;\nvarying float vGroove;`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${VERTEX_BODY}\nvStrata = aStrata;\nvGroove = aGroove;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_DECL}
        uniform sampler2D tADiff, tANor, tAArm, tBDiff, tBNor, tBArm;
        uniform float uNormalScale;
        varying float vStrata;
        varying float vGroove;
        // Navajo sandstone bedding colours (linear), cycled by the strata coordinate.
        vec3 strataColor(float s, vec3 wp) {
          float k = s * 0.155 + 0.45 * vnoise(vec3(wp.z * 0.025, s * 0.04, 11.0));
          float f = fract(k);
          vec3 salmon = vec3(0.76, 0.40, 0.18);
          vec3 orange = vec3(0.72, 0.31, 0.09);
          vec3 red = vec3(0.54, 0.17, 0.07);
          vec3 cream = vec3(0.82, 0.56, 0.32);
          vec3 maroon = vec3(0.40, 0.12, 0.07);
          vec3 c = mix(orange, salmon, smoothstep(0.0, 0.22, f));
          c = mix(c, cream, smoothstep(0.30, 0.36, f) * (1.0 - smoothstep(0.42, 0.52, f)));
          c = mix(c, red, smoothstep(0.62, 0.72, f));
          c = mix(c, maroon, smoothstep(0.80, 0.86, f) * (1.0 - smoothstep(0.88, 0.95, f)));
          c = mix(c, orange, smoothstep(0.93, 1.0, f));
          // thin laminae within each bed, dipping like cross-beds
          float ls = (s + wp.z * 0.09 * sin(s * 0.37)) * 5.0;
          float aa = 1.0 - smoothstep(0.25, 0.7, fwidth(ls));
          float lam = vnoise(vec3(wp.z * 0.12, ls, 5.0));
          return c * (1.0 + (lam - 0.5) * 0.3 * aa);
        }`)
      .replace('#include <map_fragment>', /* glsl */ `
        vec2 surfUv = vSurfUv;
        float bandN = vnoise(vec3(vWorld.z * 0.04, vStrata * 0.35, 3.0));
        float mixB = smoothstep(0.38, 0.62, vnoise(vec3(vStrata * 0.3 + bandN * 1.3, vWorld.z * 0.02, 7.0)));
        vec2 uvA = surfUv / 3.4;
        vec2 uvB = surfUv / 4.3 + vec2(0.37, 0.11);
        vec3 dA = texture2D(tADiff, uvA).rgb, dB = texture2D(tBDiff, uvB).rgb;
        vec3 avgA = textureLod(tADiff, vec2(0.5), 12.0).rgb, avgB = textureLod(tBDiff, vec2(0.5), 12.0).rgb;
        vec3 detail = pow(clamp(mix(dA / max(avgA, vec3(0.02)), dB / max(avgB, vec3(0.02)), mixB * 0.7), 0.3, 1.9), vec3(0.65));
        float detailL = dot(detail, vec3(0.3, 0.5, 0.2));
        float s = vStrata + 0.6 * bandN;
        vec3 albedo = strataColor(s, vWorld) * mix(vec3(1.0), mix(vec3(detailL), detail, 0.35), 0.7);
        // Hair-thin laminae, the fine parallel lines of wind-deposited sand.
        float hl = vStrata * 9.0 + vWorld.z * 0.05 + bandN * 2.0;
        float hlAA = 1.0 - smoothstep(0.3, 0.9, fwidth(hl));
        albedo *= 1.0 - 0.16 * hlAA * smoothstep(0.75, 1.0, sin(hl * 6.2831) * 0.5 + 0.5);
        albedo *= mix(vec3(1.0), vec3(0.78, 0.66, 0.62), vGroove * 0.55);
        // Paler, wind-polished rock where flood debris sands the lower wall.
        float scour = 1.0 - smoothstep(0.4, 2.4, vWorld.y);
        albedo = mix(albedo, albedo * vec3(1.12, 1.05, 1.0), scour * 0.6);
        diffuseColor.rgb = albedo;
        vec3 armS = mix(texture2D(tAArm, uvA).rgb, texture2D(tBArm, uvB).rgb, mixB);
        float surfRough = clamp(0.7 + 0.3 * armS.g, 0.0, 1.0);
        float surfAO = mix(1.0, armS.r, 0.75) * (1.0 - 0.3 * vGroove);
        vec3 nA = texture2D(tANor, uvA).xyz * 2.0 - 1.0, nB = texture2D(tBNor, uvB).xyz * 2.0 - 1.0;
        vec3 surfNt = mix(nA, nB, mixB);
        surfNt.xy *= uNormalScale;
        // Fine flutes between the modelled grooves, faded out before they alias.
        float fl = vStrata / 0.29 * 6.2831 + bandN * 3.0;
        float flAA = 1.0 - smoothstep(0.6, 1.6, fwidth(fl));
        surfNt.y += cos(fl) * 0.22 * flAA;
        surfNt = normalize(surfNt);`);
    lightingChunks(shader);
    mat.userData.shader = shader;
  };
  return mat;
}

export function createFloorMaterial(sand: PbrSet, shared: SharedUniforms): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, shared, { tSDiff: { value: sand.diff }, tSNor: { value: sand.nor }, tSArm: { value: sand.arm } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_DECL}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_DECL}\nuniform sampler2D tSDiff, tSNor, tSArm;`)
      .replace('#include <map_fragment>', /* glsl */ `
        vec2 surfUv = vWorld.xz;
        vec2 suv = surfUv / 1.7;
        vec3 sd = texture2D(tSDiff, suv).rgb;
        vec3 sAvg = textureLod(tSDiff, vec2(0.5), 12.0).rgb;
        vec3 detail = clamp(sd / max(sAvg, vec3(0.02)), 0.4, 1.8);
        // Wind ripples: crests about 12 cm apart run across the slot and migrate
        // slowly down-wind. They fade out before they would alias at a distance.
        float warp = fbm3(vec3(vWorld.xz * 0.6, 1.0)) * 1.6;
        float ph = vWorld.z * 52.0 + warp * 9.0 + sin(vWorld.x * 3.1 + vWorld.z * 0.7) * 1.5 - uTime * uWind * 0.6;
        float ripAA = 1.0 - smoothstep(0.8, 2.2, fwidth(ph));
        float saw = fract(ph / 6.2831);
        float rip = saw < 0.72 ? saw / 0.72 : (1.0 - saw) / 0.28; // gentle stoss, steep lee
        float dRip = (saw < 0.72 ? 1.0 / 0.72 : -1.0 / 0.28) * 52.0 / 6.2831;
        float ripAmp = (0.35 + 0.65 * vnoise(vec3(vWorld.xz * 0.5, 9.0))) * ripAA;
        // Fine sand streaming along the floor in gusts.
        float flow = fbm3(vec3(vWorld.x * 1.6, vWorld.z * 0.22 - uTime * uWind * 1.1, uTime * 0.07));
        float streak = smoothstep(0.52, 0.78, flow) * smoothstep(0.02, 0.4, uWind);
        vec3 sandCol = vec3(0.62, 0.33, 0.17) * (0.92 + 0.16 * vnoise(vec3(vWorld.xz * 0.15, 2.0)));
        vec3 albedo = sandCol * mix(vec3(dot(detail, vec3(0.3, 0.5, 0.2))), detail, 0.5);
        albedo *= 1.0 + 0.05 * (rip - 0.5) * ripAmp;
        albedo = mix(albedo, albedo * vec3(1.22, 1.14, 1.06), streak * 0.85);
        diffuseColor.rgb = albedo;
        vec3 armS = texture2D(tSArm, suv).rgb;
        float surfRough = clamp(0.8 + 0.2 * armS.g - streak * 0.08, 0.0, 1.0);
        float surfAO = mix(1.0, armS.r, 0.7);
        vec3 surfNt = texture2D(tSNor, suv).xyz * 2.0 - 1.0;
        surfNt.xy *= 0.9;
        surfNt.y -= dRip * 0.0035 * ripAmp;
        surfNt = normalize(surfNt);`);
    lightingChunks(shader);
    mat.userData.shader = shader;
  };
  return mat;
}
