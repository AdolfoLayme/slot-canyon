import * as THREE from 'three';
import type { Canyon } from '../canyon/generator';
import { mulberry32 } from '../canyon/noise';
import type { SharedUniforms } from './materials';
import { boundsTexture } from './dust';
import { PARTICLE_FRAG_GLSL, PARTICLE_VERT_GLSL } from './particles';

export const MAX_STREAMS = 12;
/** Terminal velocity of fine sand in air, m/s. */
export const TERMINAL = 2.6;
const G = 9.81;

/** Height fallen after `t` seconds, starting at rest, with quadratic-ish drag. */
export function fallen(t: number, vt = TERMINAL): number {
  return vt * t - (vt * vt / G) * (1 - Math.exp(-G * t / vt));
}
/** Time to fall `h` metres (Newton iterations on `fallen`). */
export function fallTime(h: number, vt = TERMINAL): number {
  let t = h / vt + vt / G;
  for (let i = 0; i < 6; i++) t -= (fallen(t, vt) - h) / (vt * (1 - Math.exp(-G * t / vt)));
  return t;
}

export interface StreamSource { x: number; y: number; z: number; floor: number }

/**
 * Where sand pours from: the crack's lip right above each sunbeam first, so
 * the streams fall through the light like the sand guides toss into it,
 * then ledges on the walls near the camera.
 */
export function chooseSources(canyon: Canyon, beams: { z: number; x: number }[], camZ: number, count: number, seed = 7): StreamSource[] {
  const rand = mulberry32(seed);
  const out: StreamSource[] = [];
  for (const b of beams) {
    for (const dz of [0, 0.7, -0.55]) {
      const z = b.z + dz;
      const y = canyon.height - 0.6 - rand() * 2;
      const w = canyon.bounds(z, y);
      out.push({ x: (w.left + w.right) / 2 + (rand() - 0.5) * 0.3, y, z, floor: canyon.floorY(z) });
    }
  }
  for (let k = 0; out.length < MAX_STREAMS && k < 40; k++) {
    const z = Math.min(canyon.length - 2, Math.max(2, camZ + (rand() - 0.5) * 24));
    const y = 6 + rand() * (canyon.height - 10);
    const w = canyon.bounds(z, y);
    const side = rand() < 0.5;
    out.push({ x: side ? w.left + 0.08 : w.right - 0.08, y, z, floor: canyon.floorY(z) });
  }
  return out.slice(0, Math.max(0, Math.min(count, MAX_STREAMS)));
}

/**
 * Thin streams of sand pouring from the rim and from ledges, falling at their
 * terminal speed, fanning out a little and drifting with the wind, with a
 * small puff where each lands; plus loose grains that gusts lift off the floor.
 */
export function createSandStreams(canyon: Canyon, shared: SharedUniforms, maxCount = 60000) {
  shared.uBounds.value ??= boundsTexture(canyon);
  const rand = mulberry32(0x5a4d);
  const seeds = new Float32Array(maxCount * 4);
  const kind = new Float32Array(maxCount);
  for (let i = 0; i < maxCount; i++) {
    const r = i % 10;
    // 6 falling grains, 2 puff motes, 2 saltating grains in every ten.
    kind[i] = r < 6 ? 0 : r < 8 ? 1 : 2;
    seeds[i * 4] = (i * 7) % MAX_STREAMS; // stream
    seeds[i * 4 + 1] = rand();
    seeds[i * 4 + 2] = rand();
    seeds[i * 4 + 3] = rand();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxCount * 3), 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  geometry.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const sources = Array.from({ length: MAX_STREAMS }, () => new THREE.Vector4(0, -100, 0, 0));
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
      uSources: { value: sources },
      uFloors: { value: new Array(MAX_STREAMS).fill(0) },
      uStreams: { value: 0 },
      uAmbient: { value: new THREE.Color() },
      uTerminal: { value: TERMINAL },
    },
    vertexShader: /* glsl */ `
      ${PARTICLE_VERT_GLSL}
      attribute vec4 aSeed;
      attribute float aKind;
      uniform vec4 uSources[${MAX_STREAMS}];
      uniform float uFloors[${MAX_STREAMS}];
      uniform float uStreams;
      uniform vec3 uCamPos;
      uniform vec3 uAmbient;
      uniform float uTerminal;
      const float G = 9.81;
      float fallen(float t) { return uTerminal * t - uTerminal * uTerminal / G * (1.0 - exp(-G * t / uTerminal)); }
      void main() {
        float t = uTime * uMotion;
        int si = int(aSeed.x);
        vec4 src = uSources[si];
        float floorY = uFloors[si];
        float on = step(aSeed.x + 0.5, uStreams) * step(-50.0, src.y);
        float h = max(src.y - floorY, 0.1);
        float tFall = h / uTerminal + uTerminal / G;
        float gust = 0.5 + 0.5 * sin(t * 0.7 + aSeed.x * 1.3) * sin(t * 0.23 + aSeed.x);
        vec3 wp;
        float radius, power;
        if (aKind < 0.5) {
          // A grain of the stream: each one leaves the lip at its own moment.
          float age = fract(aSeed.y + t / tFall) * tFall;
          float drop = fallen(age);
          float a = aSeed.z * 6.2831;
          // The stream fans out as it falls; turbulence widens it further down.
          float spread = 0.012 + 0.045 * sqrt(age) * (0.4 + aSeed.w);
          wp = src.xyz + vec3(cos(a) * spread, -drop, sin(a) * spread);
          wp.z += uWind * 0.35 * age * (0.6 + gust);
          wp.x += sin(age * 2.3 + aSeed.x) * 0.03 * age;
          radius = 0.0003 + 0.0004 * aSeed.w;
          power = 0.03;
          on *= step(floorY + 0.01, wp.y);
        } else if (aKind < 1.5) {
          // A puff of fine dust where the stream lands, billowing and settling.
          float age = fract(aSeed.y + t * 0.6);
          float a = aSeed.z * 6.2831;
          float r = 0.35 * (1.0 - exp(-3.0 * age)) * (0.3 + aSeed.w);
          wp = vec3(src.x + cos(a) * r, floorY + 0.03 + 0.35 * age * (0.4 + aSeed.w) , src.z + sin(a) * r + uWind * 0.4 * age);
          radius = 0.00025;
          power = 0.02 * (1.0 - age) * (1.0 - age);
        } else {
          // Loose sand hopping along the floor near the camera when a gust passes.
          float span = 14.0;
          float z = uCamPos.z + (fract(aSeed.y + t * uWind * 0.05 - uCamPos.z / span) - 0.5) * span;
          vec3 b = slotBounds(z, 0.3);
          float lift = smoothstep(0.55, 0.85, vnoise(vec3(z * 0.25 - t * uWind * 1.5, aSeed.z * 3.0, t * 0.2))) * smoothstep(0.1, 0.6, uWind);
          float hop = fract(aSeed.w * 13.0 + t * (1.2 + aSeed.z));
          wp = vec3(mix(b.x, b.y, aSeed.z), b.z + 0.01 + lift * 0.22 * aSeed.w * 4.0 * hop * (1.0 - hop), z + hop * 0.3 * uWind);
          radius = 0.0003;
          power = 0.03 * lift;
          on = 1.0;
        }
        placeGrain(wp, radius, power * on, uAmbient * exp((wp.y - uRimY) / 5.0));
        if (on < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; }
      }`,
    fragmentShader: PARTICLE_FRAG_GLSL,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 3;
  return {
    points,
    material,
    setCount(n: number) { geometry.setDrawRange(0, Math.min(n, maxCount)); },
    setSources(list: StreamSource[]) {
      const floors = material.uniforms.uFloors.value as number[];
      for (let i = 0; i < MAX_STREAMS; i++) {
        const s = list[i];
        if (s) { sources[i].set(s.x, s.y, s.z, 0); floors[i] = s.floor; } else sources[i].set(0, -100, 0, 0);
      }
      material.uniforms.uStreams.value = list.length;
    },
  };
}
