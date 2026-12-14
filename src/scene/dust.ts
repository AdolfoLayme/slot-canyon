import * as THREE from 'three';
import type { Canyon } from '../canyon/generator';
import { mulberry32 } from '../canyon/noise';
import { NOISE_GLSL, SUN_SHADOW_GLSL } from './glsl';
import type { SharedUniforms } from './materials';

/**
 * Suspended dust. Each grain is lit only when the sun's depth map says it sits
 * inside a beam; everywhere else it is a near-invisible speck.
 */
export function createDust(canyon: Canyon, shared: SharedUniforms, maxCount = 16000) {
  const zCount = 256, yCount = 32;
  const table = canyon.boundsTable(zCount, yCount);
  const half = new Uint16Array(table.length);
  for (let i = 0; i < table.length; i++) half[i] = THREE.DataUtils.toHalfFloat(table[i]);
  const bounds = new THREE.DataTexture(half, zCount, yCount, THREE.RGBAFormat, THREE.HalfFloatType);
  bounds.magFilter = bounds.minFilter = THREE.LinearFilter;
  bounds.wrapS = bounds.wrapT = THREE.ClampToEdgeWrapping;
  bounds.needsUpdate = true;
  shared.uBounds.value = bounds;

  const rand = mulberry32(canyon.seed ^ 0x5eed);
  const seeds = new Float32Array(maxCount * 4);
  for (let i = 0; i < maxCount; i++) {
    seeds[i * 4] = 0.04 + rand() * 0.92;
    seeds[i * 4 + 1] = rand() * canyon.length;
    // Denser near the floor where footsteps and gusts lift the sand.
    seeds[i * 4 + 2] = Math.pow(rand(), 1.6) * canyon.height * 0.92;
    seeds[i * 4 + 3] = rand();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  // Positions are computed on the GPU; a dummy attribute keeps three happy.
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxCount * 3), 3));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, canyon.height / 2, canyon.length / 2), canyon.length);

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      ...shared,
      uHeight: { value: canyon.height },
      uViewportH: { value: 800 },
      uMotion: { value: 1 },
      uBright: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform sampler2D uBounds;
      uniform float uLength;
      uniform float uHeight, uViewportH, uMotion, uTime, uWind, uRimY;
      uniform vec3 uSunDir;
      varying float vLight;
      varying float vAlpha;
      ${NOISE_GLSL}
      ${SUN_SHADOW_GLSL}
      void main() {
        float t = uTime * uMotion;
        float ph = aSeed.w * 37.0;
        float speed = 0.04 + uWind * (0.5 + 0.9 * aSeed.w);
        float z = mod(aSeed.y + t * speed, uLength);
        float y = aSeed.z + sin(t * 0.21 + ph) * 0.35 + (vnoise(vec3(z * 0.2, aSeed.z * 0.3, t * 0.1 + ph)) - 0.5) * 1.2 * (0.3 + uWind);
        vec4 b = texture2D(uBounds, vec2(z / uLength, clamp(y / uHeight, 0.0, 1.0)));
        y = max(y, b.z + 0.03);
        float x = mix(b.x + 0.06, b.y - 0.06, aSeed.x + sin(t * 0.37 + ph * 1.7) * 0.04);
        vec3 wp = vec3(x, y, z);
        float vis = sunVisibility(wp);
        vec3 toCam = normalize(cameraPosition - wp);
        float mu = dot(-uSunDir, toCam);
        // Henyey-Greenstein, strongly forward scattering like mineral dust.
        float g = 0.72;
        float hg = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5) / 12.566;
        vLight = vis * (0.06 + 3.2 * hg);
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        gl_Position = projectionMatrix * mv;
        float worldSize = 0.0025 + aSeed.w * aSeed.w * 0.006;
        float px = worldSize * uViewportH * projectionMatrix[1][1] * 0.5 / max(-mv.z, 0.05);
        gl_PointSize = clamp(px * 2.5, 2.0, 10.0);
        // Sub-pixel grains keep their energy instead of popping.
        vAlpha = clamp(px * px, 0.0, 1.0) * smoothstep(0.15, 0.6, -mv.z) * (1.0 - smoothstep(30.0, 55.0, -mv.z));
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunColor;
      uniform vec3 uBounceDeep;
      uniform float uBounce, uBright;
      varying float vLight;
      varying float vAlpha;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float r = dot(c, c);
        if (r > 0.25) discard;
        float soft = exp(-r * 14.0);
        vec3 col = uSunColor * vec3(1.0, 0.82, 0.64) * vLight * 2.6 + uBounceDeep * uBounce * 0.003;
        gl_FragColor = vec4(col * soft * vAlpha * uBright, 1.0);
      }`,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return {
    points,
    material,
    setCount(n: number) { geometry.setDrawRange(0, Math.min(n, maxCount)); },
  };
}
