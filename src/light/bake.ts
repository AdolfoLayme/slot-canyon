import * as THREE from 'three';
import bakeUrl from '../assets/bake/bake.bin?url';
import dirUrl from '../assets/bake/bake-dir.bin?url';
import meta from '../assets/bake/bake.json';
import { BAKE_HOURS } from './bakeFormat';

export interface BakeSurface { texture: THREE.DataTexture; dir: THREE.DataTexture; cols: number; rows: number; rowScale: number }
export interface Bake { walls: [BakeSurface, BakeSurface]; floor: BakeSurface; hours: number[] }

/** Load the precomputed bounce light. Returns null when the canyon differs from the baked one. */
export async function loadBake(seed: number, length: number, height: number): Promise<Bake | null> {
  if (meta.seed !== seed || meta.length !== length || meta.height !== height) return null;
  const [buf, dirBuf] = await Promise.all([bakeUrl, dirUrl].map(async u => new Uint8Array(await (await fetch(u)).arrayBuffer())));
  const K = meta.hours.length;
  const surfaces = [...meta.walls, meta.floor];
  const result: BakeSurface[] = [];
  let offset = 0;
  const per = meta.texels;
  // Each surface becomes one texture: its grid, stacked once per baked hour.
  const slice = (src: Uint8Array, n: number, w: number, h: number) => {
    const data = new Uint8Array(n * K * 4);
    for (let k = 0; k < K; k++) data.set(src.subarray((k * per + offset) * 4, (k * per + offset + n) * 4), k * n * 4);
    const tex = new THREE.DataTexture(data, w, h * K, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  };
  for (const [si, d] of surfaces.entries()) {
    const n = d.cols * d.rows;
    result.push({ texture: slice(buf, n, d.cols, d.rows), dir: slice(dirBuf, n, d.cols, d.rows), cols: d.cols, rows: d.rows, rowScale: si < 2 ? 0.5 : 1 });
    offset += n;
  }
  return { walls: [result[0], result[1]], floor: result[2], hours: meta.hours };
}

/** Which two baked hours bracket `hour`, and how far between them. */
export function bakeBlend(hour: number, hours = BAKE_HOURS): { k0: number; k1: number; t: number } {
  if (hour <= hours[0]) return { k0: 0, k1: 0, t: 0 };
  for (let i = 1; i < hours.length; i++) {
    if (hour <= hours[i]) return { k0: i - 1, k1: i, t: (hour - hours[i - 1]) / (hours[i] - hours[i - 1]) };
  }
  const last = hours.length - 1;
  return { k0: last, k1: last, t: 0 };
}
