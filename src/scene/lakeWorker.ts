// Builds the lake's height field and its sky and sun visibility off the main thread.
import { Canyon } from '../canyon/generator';
import { Lake, gridNormals, nearHeights, skyVisibility, sunVisibility, type LakeGrid, type NearHeights } from '../canyon/lake';

export interface LakeInitMessage { type: 'init'; seed: number; length: number; height: number; fine: number }
export interface LakeSunMessage { type: 'sun'; id: number; dir: [number, number, number] }
export interface LakeBuilt { type: 'grid'; xs: Float64Array; zs: Float64Array; heights: Float32Array; normals: Float32Array; sky: Float32Array; near: NearHeights }
export interface LakeSunResult { type: 'sun'; id: number; vis: Float32Array }

export interface LakeData { lake: Lake; grid: LakeGrid; normals: Float32Array; sky: Float32Array; near: NearHeights }

export function buildLakeData(seed: number, length: number, height: number, fine: number): LakeData {
  const lake = new Lake(new Canyon({ seed, length, height }));
  const grid = lake.buildGrid(fine);
  const normals = gridNormals(grid);
  const sky = skyVisibility(lake, grid);
  const near = nearHeights(lake);
  return { lake, grid, normals, sky, near };
}

let data: LakeData | null = null;

self.onmessage = (e: MessageEvent<LakeInitMessage | LakeSunMessage>) => {
  const msg = e.data;
  const post = (self as unknown as Worker).postMessage.bind(self);
  if (msg.type === 'init') {
    data = buildLakeData(msg.seed, msg.length, msg.height, msg.fine);
    const { grid, normals, sky, near } = data;
    // Copies go out; the worker keeps its own grid for the sun queries.
    const out: LakeBuilt = { type: 'grid', xs: grid.xs.slice(), zs: grid.zs.slice(), heights: grid.heights.slice(), normals: normals.slice(), sky, near };
    post(out, [out.xs.buffer, out.zs.buffer, out.heights.buffer, out.normals.buffer, out.sky.buffer, near.data.buffer]);
    return;
  }
  if (!data) return;
  const vis = sunVisibility(data.lake, data.grid, data.normals, msg.dir);
  post({ type: 'sun', id: msg.id, vis } satisfies LakeSunResult, [vis.buffer]);
};
