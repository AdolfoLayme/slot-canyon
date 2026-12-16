// Crystal turquoise cave stream with screen-space refraction,
// Beer-Lambert mineral turquoise optics, planar canyon reflection, and flowing riffles.
import * as THREE from 'three';
import type { SlotDiorama } from '../canyon/diorama';
import type { CanyonUniforms } from './materials';

export interface WaterSystem {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  setTargets(refract: THREE.Texture, reflect: THREE.Texture, reflectMatrix: THREE.Matrix4, hasReflect: boolean, w: number, h: number): void;
  dispose(): void;
}

export function createWaterSystem(diorama: SlotDiorama, shared: CanyonUniforms): WaterSystem {
  // Build a finely tessellated water strip covering only the grotto stream zone (z = streamStart-1 .. length)
  const z0 = diorama.streamStart - 1.2;
  const z1 = diorama.length + 0.4;
  const segZ = 96;
  const segX = 32;
  const verts = (segZ + 1) * (segX + 1);
  const pos = new Float32Array(verts * 3);

  for (let i = 0; i <= segZ; i++) {
    const z = z0 + (z1 - z0) * (i / segZ);
    const cx = diorama.centerX(z);
    const span = diorama.floorHalfWidth(z) + 1.05;
    for (let j = 0; j <= segX; j++) {
      const v = (j / segX) * 2 - 1;
      const idx = (i * (segX + 1) + j) * 3;
      pos[idx] = cx + v * span;
      pos[idx + 1] = diorama.waterY;
      pos[idx + 2] = z;
    }
  }
  const idxArr = new Uint32Array(segZ * segX * 6);
  let ptr = 0;
  for (let i = 0; i < segZ; i++) {
    for (let j = 0; j < segX; j++) {
      const a = i * (segX + 1) + j;
      const b = a + 1;
      const c = a + segX + 1;
      const d = c + 1;
      // (+Z) x (+X) = +Y upward-facing water surface
      idxArr[ptr++] = a; idxArr[ptr++] = c; idxArr[ptr++] = b;
      idxArr[ptr++] = b; idxArr[ptr++] = c; idxArr[ptr++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(idxArr, 1));
  geo.computeBoundingSphere();

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      ...shared,
      tRefract: { value: null },
      tReflect: { value: null },
      uReflectMatrix: { value: new THREE.Matrix4() },
      uHasReflect: { value: 0 },
      uResolution: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying float vViewZ;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vec4 mv = viewMatrix * wp;
        vViewZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tRefract;
      uniform sampler2D tReflect;
      uniform mat4 uReflectMatrix;
      uniform float uHasReflect;
      uniform vec2 uResolution;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uSunStrength;
      uniform vec3 uSkyZenith;
      uniform vec3 uSkyHorizon;
      uniform float uTime;
      uniform float uWind;
      varying vec3 vWorld;
      varying float vViewZ;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      // Gentle downstream current riffles + crisp micro-capillary ripples
      float waveHeight(vec2 p, float lod) {
        float t = uTime;
        float flow = 0.55 + uWind * 0.45;
        vec2 q = vec2(p.x * 1.4, p.y * 0.95);
        float h = 0.0;
        h += 0.0085 * noise2(q * 1.8 - vec2(0.0, t * 0.55 * flow));
        h += 0.0042 * noise2(q * 4.2 + vec2(t * 0.12, -t * 0.95 * flow));
        h += 0.0019 * noise2(q * 9.8 - vec2(t * 0.25, t * 1.55 * flow)) * lod;
        h += 0.0008 * noise2(q * 21.0 + vec2(-t * 0.3, -t * 2.2 * flow)) * lod * lod;
        return h;
      }

      float ggx(float NoH, float a) {
        float a2 = a * a;
        float d = NoH * NoH * (a2 - 1.0) + 1.0;
        return a2 / (3.14159265 * d * d);
      }

      void main() {
        vec3 V = normalize(cameraPosition - vWorld);
        float dist = length(cameraPosition - vWorld);
        float lod = 1.0 - smoothstep(4.0, 22.0, dist);
        vec2 p = vWorld.xz;
        float eps = mix(0.05, 0.009, lod);
        float h0 = waveHeight(p, lod);
        float hx = waveHeight(p + vec2(eps, 0.0), lod);
        float hz = waveHeight(p + vec2(0.0, eps), lod);
        vec3 N = normalize(vec3(-(hx - h0) / eps, 1.0, -(hz - h0) / eps));

        vec2 screenUV = gl_FragCoord.xy / uResolution;
        vec4 baseUnder = texture(tRefract, screenUV);
        float thick = max(baseUnder.a - vViewZ, 0.0);
        if (thick <= 0.001) discard;

        // Screen-space refraction offset scaled by water thickness so shallow edges stay crisp
        vec2 refractUV = clamp(screenUV + N.xz * vec2(0.038, 0.052) * clamp(thick * 2.2, 0.0, 1.0), vec2(0.002), vec2(0.998));
        vec4 bentUnder = texture(tRefract, refractUV);
        vec3 underCol = baseUnder.rgb;
        if (bentUnder.a > vViewZ + 0.005) {
          underCol = bentUnder.rgb;
          thick = bentUnder.a - vViewZ;
        }

        // Physical Beer-Lambert absorption + travertine/mineral turquoise scatter
        // Shallow (5-18 cm): crystal clear sand & sharp multicolored cobbles.
        // Deeper (30-75 cm): luminous emerald-turquoise glow like Zion / Havasu cave streams!
        vec3 absorb = vec3(2.45, 0.42, 0.34);
        vec3 scatter = vec3(0.08, 0.62, 0.58);
        vec3 ext = absorb + scatter;
        float cosV = max(dot(V, vec3(0.0, 1.0, 0.0)), 0.12);
        float pathLen = min(thick * mix(1.0, 1.33 * cosV / sqrt(1.0 - (1.0 - cosV * cosV) / 1.77), 0.55), 5.0);
        vec3 T = exp(-ext * pathLen);

        // Illuminated mineral turquoise volume scatter (calibrated for AgX — vivid turquoise, never white!)
        float grottoLight = 0.55 + 0.55 * smoothstep(14.0, 24.0, vWorld.z);
        vec3 scatterLight = vec3(0.06, 0.46, 0.48) * grottoLight;
        vec3 refracted = underCol * T + scatterLight * (1.0 - T);

        // Planar reflection of glowing sandstone walls & sky slit
        vec3 reflCol;
        if (uHasReflect > 0.5) {
          vec4 rc = uReflectMatrix * vec4(vWorld, 1.0);
          vec2 ruv = rc.xy / max(rc.w, 1e-4) + N.xz * vec2(0.055, 0.038);
          reflCol = texture(tReflect, clamp(ruv, vec2(0.002), vec2(0.998))).rgb;
        } else {
          reflCol = mix(uSkyHorizon, uSkyZenith, 0.5) * 0.45;
        }

        float NoV = max(dot(N, V), 0.02);
        float F = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
        F = clamp(F * 0.82, 0.02, 0.72) * smoothstep(0.0, 0.08, thick);

        vec3 col = mix(refracted, reflCol, F);

        // Crisp sun sparkle glints on flowing riffles
        vec3 H = normalize(V + uSunDir);
        float NoH = max(dot(N, H), 0.0);
        float spec = ggx(NoH, 0.04) * (0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0)) / max(4.0 * NoV, 0.08);
        float sunVis = smoothstep(15.0, 23.0, vWorld.z) * 0.7;
        col += uSunColor * min(spec, 18.0) * 0.16 * uSunStrength * sunVis * smoothstep(0.02, 0.14, thick);

        // Soft foam/meniscus kiss right where water meets sand & rocks
        float shoreEdge = smoothstep(0.0, 0.025, thick);
        gl_FragColor = vec4(col, shoreEdge);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.renderOrder = 10;
  mesh.frustumCulled = false;

  return {
    mesh,
    material,
    setTargets(refract, reflect, reflectMatrix, hasReflect, w, h) {
      material.uniforms.tRefract.value = refract;
      material.uniforms.tReflect.value = reflect;
      material.uniforms.uReflectMatrix.value.copy(reflectMatrix);
      material.uniforms.uHasReflect.value = hasReflect ? 1 : 0;
      material.uniforms.uResolution.value.set(w, h);
    },
    dispose() {
      geo.dispose();
      material.dispose();
    },
  };
}
