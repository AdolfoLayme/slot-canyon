import * as THREE from 'three';
import type { Canyon } from '../canyon/generator';
import { mulberry32 } from '../canyon/noise';
import type { SharedUniforms } from './materials';
import { PARTICLE_FRAG_GLSL, PARTICLE_VERT_GLSL } from './particles';

/** Region around the camera, along the canyon, that the motes fill. */
export const DUST_SPAN = 26;

export function boundsTexture(canyon: Canyon): THREE.DataTexture {
  const zCount = 640, yCount = 128;
  const table = canyon.boundsTable(zCount, yCount);
  const half = new Uint16Array(table.length);
  for (let i = 0; i < table.length; i++) half[i] = THREE.DataUtils.toHalfFloat(table[i]);
  const t = new THREE.DataTexture(half, zCount, yCount, THREE.RGBAFormat, THREE.HalfFloatType);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

/**
 * Suspended dust motes, GPU-animated points. Each one drifts in slow eddies
 * that move down-canyon with the wind, and is lit only where the sun's shadow
 * map says it is inside a beam; in the shade it is all but invisible.
 */
export function createDust(canyon: Canyon, shared: SharedUniforms, maxCount = 200000) {
  shared.uBounds.value ??= boundsTexture(canyon);
  const rand = mulberry32(canyon.seed ^ 0x5eed);
  const seeds = new Float32Array(maxCount * 4);
  for (let i = 0; i < maxCount; i++) {
    seeds[i * 4] = rand();
    seeds[i * 4 + 1] = rand();
    // More dust near the floor, where feet and gusts lift it.
    seeds[i * 4 + 2] = Math.pow(rand(), 1.5);
    seeds[i * 4 + 3] = rand();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxCount * 3), 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      ...shared,
      uViewportH: { value: 800 },
      uMotion: { value: 1 },
      uBright: { value: 1 },
      uFocus: { value: 6 },
      uAperture: { value: 0 },
      uSpan: { value: DUST_SPAN },
      uAmbient: { value: new THREE.Color() },
    },
    vertexShader: /* glsl */ `
      ${PARTICLE_VERT_GLSL}
      attribute vec4 aSeed;
      uniform vec3 uCamPos;
      uniform float uSpan;
      uniform vec3 uAmbient;
      void main() {
        float t = uTime * uMotion;
        float ph = aSeed.w * 61.0;
        // Advected down-canyon by the wind, wrapped around the camera.
        float drift = (0.02 + uWind * (0.25 + 0.5 * aSeed.w)) * t;
        float z = uCamPos.z + (fract(aSeed.y + drift / uSpan - uCamPos.z / uSpan) - 0.5) * uSpan;
        float y = aSeed.z * (uRimY - 1.0);
        // Slow eddies: two octaves of drifting noise, stronger when gusty.
        vec3 q = vec3(z * 0.35, y * 0.3, t * 0.05 + ph);
        float ex = vnoise(q) - 0.5, ey = vnoise(q + 17.3) - 0.5;
        y += ey * (0.6 + uWind * 1.4) + sin(t * 0.13 + ph) * 0.15;
        vec3 b = slotBounds(z, y);
        y = max(y, b.z + 0.02);
        float x = mix(b.x, b.y, clamp(aSeed.x + ex * 0.25, 0.0, 1.0));
        // Mineral dust: most grains are a few microns, a rare few are coarse silt.
        float radius = 0.00012 + 0.0009 * pow(aSeed.w, 6.0);
        placeGrain(vec3(x, y, z), radius, 0.0022, uAmbient * exp((y - uRimY) / 4.0));
      }`,
    fragmentShader: PARTICLE_FRAG_GLSL,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 2;
  return {
    points,
    material,
    setCount(n: number) { geometry.setDrawRange(0, Math.min(n, maxCount)); },
  };
}
