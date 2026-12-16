// World-space 2D contact field texture coupling boulders, sand banking,
// damp humus root pads, and water-rock meniscus optics across all shaders.
import * as THREE from 'three';
import { clamp, smoothstep } from '../canyon/noise';

export interface RockFootprint {
  x: number;
  z: number;
  rx: number;
  rz: number;
  /** Peak elevation of the rock top relative to waterY. */
  topAboveWater: number;
  /** Weight 0..1 controlling contact AO & silt intensity. */
  weight: number;
  /** Whether the rock pierces or sits near the water surface. */
  inWater: boolean;
}

export interface VegFootprint {
  x: number;
  z: number;
  r: number;
  weight: number;
}

export interface ContactField {
  texture: THREE.DataTexture;
  /** (minX, minZ, invSizeX, invSizeZ) for world XZ -> UV conversion. */
  bounds: THREE.Vector4;
  dispose(): void;
}

const WIDTH = 256;
const HEIGHT = 512;

function hash2(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function buildContactField(
  dioramaLength: number,
  rocks: readonly RockFootprint[],
  veg: readonly VegFootprint[]
): ContactField {
  const minX = -8.0;
  const sizeX = 16.0;
  const minZ = -1.0;
  const sizeZ = dioramaLength + 2.0;

  const rBuf = new Float32Array(WIDTH * HEIGHT);
  const gBuf = new Float32Array(WIDTH * HEIGHT);
  const bBuf = new Float32Array(WIDTH * HEIGHT);
  const aBuf = new Float32Array(WIDTH * HEIGHT);

  const stampEllipse = (
    cx: number,
    cz: number,
    rx: number,
    rz: number,
    reach: number,
    fn: (idx: number, normD: number, dx: number, dz: number, wobble: number) => void
  ) => {
    const padX = rx * reach;
    const padZ = rz * reach;
    const ix0 = Math.max(0, Math.floor(((cx - padX - minX) / sizeX) * WIDTH));
    const ix1 = Math.min(WIDTH - 1, Math.ceil(((cx + padX - minX) / sizeX) * WIDTH));
    const iz0 = Math.max(0, Math.floor(((cz - padZ - minZ) / sizeZ) * HEIGHT));
    const iz1 = Math.min(HEIGHT - 1, Math.ceil(((cz + padZ - minZ) / sizeZ) * HEIGHT));
    const invRx = 1 / Math.max(rx, 0.03);
    const invRz = 1 / Math.max(rz, 0.03);

    for (let iz = iz0; iz <= iz1; iz++) {
      const wz = minZ + ((iz + 0.5) / HEIGHT) * sizeZ;
      const dz = (wz - cz) * invRz;
      for (let ix = ix0; ix <= ix1; ix++) {
        const wx = minX + ((ix + 0.5) / WIDTH) * sizeX;
        const dx = (wx - cx) * invRx;
        const d = Math.hypot(dx, dz);
        if (d > reach) continue;
        const wobble = (hash2(ix, iz) - 0.5) * 0.16;
        fn(iz * WIDTH + ix, d, dx, dz, wobble);
      }
    }
  };

  // Stamp boulders & cobbles: R = contact AO, G = damp silt & sand banking halo, A = water meniscus/wake
  for (const rk of rocks) {
    stampEllipse(rk.x, rk.z, rk.rx, rk.rz, 2.25, (idx, d, _dx, dz, wobble) => {
      const dw = d + wobble * 0.45;
      // Tight contact AO hugging the rock perimeter & base
      const ao = (1 - smoothstep(0.65, 1.55, dw)) * rk.weight;
      if (ao > rBuf[idx]) rBuf[idx] = ao;

      // Silt & capillary moisture collar, subtly elongated downstream (+z)
      const tailStretch = dz > 0 ? d / 1.25 : d;
      const silt = (1 - smoothstep(0.55, 2.15, tailStretch + wobble * 0.5)) * rk.weight;
      if (silt > gBuf[idx]) gBuf[idx] = silt;

      // Water obstacle ring for emergent / shallow stones
      if (rk.inWater) {
        const ring = smoothstep(0.35, 0.88, dw) * (1 - smoothstep(0.95, 1.75, tailStretch + wobble * 0.35));
        const core = (1 - smoothstep(0.55, 1.12, dw)) * 0.72;
        const obs = Math.max(ring, core) * clamp(rk.weight * 1.1, 0, 1);
        if (obs > aBuf[idx]) aBuf[idx] = obs;
      }
    });
  }

  // Stamp vegetation root crowns & moss cushions: B = dark damp humus & moss-soil substrate
  for (const v of veg) {
    stampEllipse(v.x, v.z, v.r, v.r, 1.9, (idx, d, _dx, _dz, wobble) => {
      const pad = (1 - smoothstep(0.25, 1.75, d + wobble * 0.9)) * v.weight;
      bBuf[idx] = Math.min(1, bBuf[idx] + pad * (1 - bBuf[idx] * 0.45));
      // Subtle organic contact shadowing directly beneath dense root crowns
      const rootAo = (1 - smoothstep(0.15, 1.15, d + wobble * 0.5)) * v.weight * 0.48;
      if (rootAo > rBuf[idx]) rBuf[idx] = rootAo;
    });
  }

  const data = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    data[i * 4] = Math.round(clamp(rBuf[i], 0, 1) * 255);
    data[i * 4 + 1] = Math.round(clamp(gBuf[i], 0, 1) * 255);
    data[i * 4 + 2] = Math.round(clamp(bBuf[i], 0, 1) * 255);
    data[i * 4 + 3] = Math.round(clamp(aBuf[i], 0, 1) * 255);
  }

  const texture = new THREE.DataTexture(data, WIDTH, HEIGHT, THREE.RGBAFormat);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  return {
    texture,
    bounds: new THREE.Vector4(minX, minZ, 1 / sizeX, 1 / sizeZ),
    dispose() {
      texture.dispose();
    },
  };
}

export function createEmptyContactField(dioramaLength: number): ContactField {
  return buildContactField(dioramaLength, [], []);
}
