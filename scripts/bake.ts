// Offline light bake: multi-bounce diffuse irradiance on the canyon walls and floor
// for a set of times of day. Run with `pnpm bake`; the result is inlined in the build.
//
// Each sample shoots the same cosine-distributed rays once. Rays that leave the slot
// see the sky; rays that hit rock reuse the hit sample's irradiance, so every extra
// bounce is just a sparse sum and every time of day reuses the same rays.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import fs from 'node:fs';
import path from 'node:path';
import { Canyon } from '../src/canyon/generator';
import { mulberry32 } from '../src/canyon/noise';
import { lightAt, skyRadiance, strataAlbedo, SAND_ALBEDO, type RGB } from '../src/light/model';
import { BAKE_HOURS, BAKE_RES, FLOOR_RES, encodeLog, BAKE_RAYS, BOUNCES } from '../src/light/bakeFormat';

const t0 = performance.now();
const canyon = new Canyon();
const walls = canyon.buildWalls(BAKE_RES);
const floor = canyon.buildFloor(FLOOR_RES.alongPerMetre, FLOOR_RES.across);
const floorCols = Math.round(canyon.length * FLOOR_RES.alongPerMetre) + 1, floorRows = FLOOR_RES.across + 1;

// --- geometry for ray casting ------------------------------------------------
const positions: number[] = [];
const indices: number[] = [];
let base = 0;
for (const w of walls) {
  for (let i = 0; i < w.position.length; i++) positions.push(w.position[i]);
  for (let i = 0; i < w.index.length; i++) indices.push(w.index[i] + base);
  base += w.position.length / 3;
}
for (let i = 0; i < floor.position.length; i++) positions.push(floor.position[i]);
for (let i = 0; i < floor.index.length; i++) indices.push(floor.index[i] + base);
const geom = new THREE.BufferGeometry();
geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
geom.setIndex(indices);
const bvh = new MeshBVH(geom);

// --- samples: every other wall vertex, every other floor column ----------------
interface Sample { p: THREE.Vector3; n: THREE.Vector3; albedo: RGB }
const samples: Sample[] = [];
const half = (n: number) => Math.floor((n - 1) / 2) + 1;
const wallDims = walls.map(w => ({ cols: half(w.columns), rows: half(w.rows) }));
const floorDims = { cols: half(floorCols), rows: floorRows };
const offsets: number[] = [];
function vtx(arr: Float32Array, i: number) { return new THREE.Vector3(arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]); }
for (const [wi, w] of walls.entries()) {
  offsets.push(samples.length);
  for (let r = 0; r < wallDims[wi].rows; r++) for (let c = 0; c < wallDims[wi].cols; c++) {
    const col = Math.min(c * 2, w.columns - 1), row = Math.min(r * 2, w.rows - 1);
    const idx = col * w.rows + row;
    const p = vtx(w.position, idx);
    const a = vtx(w.position, Math.min(col + 1, w.columns - 1) * w.rows + row).sub(vtx(w.position, Math.max(col - 1, 0) * w.rows + row));
    const b = vtx(w.position, col * w.rows + Math.min(row + 1, w.rows - 1)).sub(vtx(w.position, col * w.rows + Math.max(row - 1, 0)));
    const n = new THREE.Vector3().crossVectors(a, b).normalize();
    if (w.side < 0) n.negate();
    const alb = strataAlbedo(w.strata[idx]);
    const g = 1 - 0.2 * w.groove[idx];
    samples.push({ p, n, albedo: [alb[0] * g, alb[1] * g, alb[2] * g] });
  }
}
offsets.push(samples.length);
for (let r = 0; r < floorDims.rows; r++) for (let c = 0; c < floorDims.cols; c++) {
  const col = Math.min(c * 2, floorCols - 1);
  const p = vtx(floor.position, col * floorRows + r);
  samples.push({ p, n: new THREE.Vector3(0, 1, 0), albedo: SAND_ALBEDO });
}
const S = samples.length;
console.log(`samples ${S}, triangles ${indices.length / 3}`);

// Floor samples that lie under the foot of a wall sit behind the rock and see
// the open sky: they take the light of the nearest sample inside the slot.
const donor = new Int32Array(S).map((_, i) => i);
{
  const inside = (i: number) => {
    const { p } = samples[i];
    const b = canyon.bounds(p.z, p.y + 0.08);
    return p.x > b.left + 0.02 && p.x < b.right - 0.02;
  };
  for (let c = 0; c < floorDims.cols; c++) {
    const at = (r: number) => offsets[2] + r * floorDims.cols + c;
    for (let r = 0; r < floorDims.rows; r++) {
      if (inside(at(r))) continue;
      let best = -1;
      for (let d = 1; d < floorDims.rows && best < 0; d++) {
        if (r - d >= 0 && inside(at(r - d))) best = at(r - d);
        else if (r + d < floorDims.rows && inside(at(r + d))) best = at(r + d);
      }
      if (best >= 0) donor[at(r)] = best;
    }
  }
  console.log(`floor samples under the walls: ${donor.reduce((a, v, i) => a + (v !== i ? 1 : 0), 0)}`);
}

// The BVH reorders triangles, so a hit is resolved through its vertices:
// the triangle's corner nearest the hit names the grid cell.
const indexArr = geom.index!.array;
const posArr = geom.attributes.position.array as Float32Array;
const vertexBase = [0, walls[0].position.length / 3, (walls[0].position.length + walls[1].position.length) / 3];
function sampleForVertex(v: number): number {
  for (let wi = 0; wi < walls.length; wi++) {
    const w = walls[wi];
    if (v < vertexBase[wi] + w.columns * w.rows) {
      const local = v - vertexBase[wi];
      const col = Math.floor(local / w.rows), row = local % w.rows;
      const c = Math.min(Math.round(col / 2), wallDims[wi].cols - 1), r = Math.min(Math.round(row / 2), wallDims[wi].rows - 1);
      return offsets[wi] + r * wallDims[wi].cols + c;
    }
  }
  const local = v - vertexBase[2];
  const col = Math.floor(local / floorRows), row = local % floorRows;
  return offsets[2] + row * floorDims.cols + Math.min(Math.round(col / 2), floorDims.cols - 1);
}
/** Nearest bake sample for a ray hit on (reordered) triangle `face`. */
function sampleForHit(face: number, point: THREE.Vector3): number {
  let best = -1, bd = Infinity;
  for (let k = 0; k < 3; k++) {
    const v = indexArr[face * 3 + k];
    const d = (posArr[v * 3] - point.x) ** 2 + (posArr[v * 3 + 1] - point.y) ** 2 + (posArr[v * 3 + 2] - point.z) ** 2;
    if (d < bd) { bd = d; best = v; }
  }
  return sampleForVertex(best);
}

// --- trace the fixed ray set ---------------------------------------------------
const N = BAKE_RAYS;
const hitIndex = new Int32Array(S * N).fill(-1);
const skyDirs = new Float32Array(S * N * 3);
const rayDirs = new Float32Array(S * N * 3);
const rand = mulberry32(99);
const ray = new THREE.Ray();
const tangent = new THREE.Vector3(), bitangent = new THREE.Vector3(), dir = new THREE.Vector3();
const sq = Math.sqrt(N);
for (let i = 0; i < S; i++) {
  const { p, n } = samples[i];
  tangent.set(Math.abs(n.y) < 0.9 ? 0 : 1, Math.abs(n.y) < 0.9 ? 1 : 0, 0).cross(n).normalize();
  bitangent.crossVectors(n, tangent);
  const jitter = rand();
  for (let k = 0; k < N; k++) {
    // Stratified cosine-weighted hemisphere sample.
    const u1 = ((k % sq) + rand()) / sq, u2 = (Math.floor(k / sq) + jitter) / sq;
    const r = Math.sqrt(u1), phi = 2 * Math.PI * u2;
    dir.copy(tangent).multiplyScalar(r * Math.cos(phi)).addScaledVector(bitangent, r * Math.sin(phi)).addScaledVector(n, Math.sqrt(Math.max(0, 1 - u1))).normalize();
    ray.origin.copy(p).addScaledVector(n, 0.03);
    ray.direction.copy(dir);
    rayDirs[(i * N + k) * 3] = dir.x; rayDirs[(i * N + k) * 3 + 1] = dir.y; rayDirs[(i * N + k) * 3 + 2] = dir.z;
    const hit = bvh.raycastFirst(ray, THREE.DoubleSide);
    if (hit && hit.faceIndex !== undefined && hit.faceIndex !== null) hitIndex[i * N + k] = sampleForHit(hit.faceIndex, hit.point);
    else { skyDirs[(i * N + k) * 3] = dir.x; skyDirs[(i * N + k) * 3 + 1] = dir.y; skyDirs[(i * N + k) * 3 + 2] = dir.z; }
  }
}
console.log(`traced ${S * N} rays in ${((performance.now() - t0) / 1000).toFixed(1)} s`);

// Monte Carlo noise in the bounce light is low-frequency enough to smooth away:
// one pass of a [1 2 1] filter on each surface's own grid, which keeps the
// light and shade of each fold.
const surfaces = [...wallDims, floorDims];
function smooth(field: Float32Array) {
  let base = 0;
  const tmp = new Float32Array(field.length);
  for (const d of surfaces) {
    for (let pass = 0; pass < 1; pass++) {
      for (const [dc, dr] of [[1, 0], [0, 1]]) {
        tmp.set(field);
        for (let r = 0; r < d.rows; r++) for (let c = 0; c < d.cols; c++) {
          const at = (cc: number, rr: number) => base + Math.min(d.rows - 1, Math.max(0, rr)) * d.cols + Math.min(d.cols - 1, Math.max(0, cc));
          const i = at(c, r), a = at(c - dc, r - dr), b = at(c + dc, r + dr);
          for (let ch = 0; ch < 3; ch++) field[i * 3 + ch] = (tmp[a * 3 + ch] + 2 * tmp[i * 3 + ch] + tmp[b * 3 + ch]) / 4;
        }
      }
    }
    base += d.cols * d.rows;
  }
}

// --- per time of day: direct, sky, bounces -------------------------------------
const textureTexels = wallDims.reduce((a, d) => a + d.cols * d.rows, 0) + floorDims.cols * floorDims.rows;
const out = new Uint8Array(BAKE_HOURS.length * textureTexels * 4);
const dirOut = new Uint8Array(BAKE_HOURS.length * textureTexels * 4);
const E = new Float32Array(S * 3), Ed = new Float32Array(S * 3), Es = new Float32Array(S * 3);
for (const [hi, hour] of BAKE_HOURS.entries()) {
  const L = lightAt(hour);
  const sd = new THREE.Vector3(...L.sun.direction);
  for (let i = 0; i < S; i++) {
    const { p, n } = samples[i];
    const cos = Math.max(0, n.dot(sd));
    let vis = 0;
    if (cos > 0 && sd.y > 0) {
      ray.origin.copy(p).addScaledVector(n, 0.03);
      ray.direction.copy(sd);
      vis = bvh.raycastFirst(ray, THREE.DoubleSide) ? 0 : 1;
    }
    let sr = 0, sg = 0, sb = 0;
    for (let k = 0; k < N; k++) {
      if (hitIndex[i * N + k] >= 0) continue;
      const o = (i * N + k) * 3;
      const L2 = skyRadiance([skyDirs[o], skyDirs[o + 1], skyDirs[o + 2]], L);
      sr += L2[0]; sg += L2[1]; sb += L2[2];
    }
    const f = Math.PI / N;
    Es[i * 3] = sr * f; Es[i * 3 + 1] = sg * f; Es[i * 3 + 2] = sb * f;
    for (let c = 0; c < 3; c++) { Ed[i * 3 + c] = cos * vis * L.sunIrr[c]; E[i * 3 + c] = Ed[i * 3 + c] + Es[i * 3 + c]; }
  }
  for (let b = 0; b < BOUNCES; b++) {
    for (let i = 0; i < S; i++) {
      let r = 0, g = 0, bl = 0;
      for (let k = 0; k < N; k++) {
        const h = hitIndex[i * N + k];
        if (h < 0) continue;
        const a = samples[h].albedo;
        r += a[0] * E[h * 3]; g += a[1] * E[h * 3 + 1]; bl += a[2] * E[h * 3 + 2];
      }
      // Gauss-Seidel: update in place so light creeps down the slot faster.
      E[i * 3] = Ed[i * 3] + Es[i * 3] + r / N;
      E[i * 3 + 1] = Ed[i * 3 + 1] + Es[i * 3 + 1] + g / N;
      E[i * 3 + 2] = Ed[i * 3 + 2] + Es[i * 3 + 2] + bl / N;
    }
  }
  // Where the bounce light comes from: luminance-weighted mean direction of the
  // gathered light and how concentrated it is, so normal-mapped relief can
  // catch it (a directional light map).
  for (let i = 0; i < S; i++) {
    let dx = 0, dy = 0, dz = 0, total = 0;
    const { n } = samples[i];
    tangent.set(Math.abs(n.y) < 0.9 ? 0 : 1, Math.abs(n.y) < 0.9 ? 1 : 0, 0).cross(n).normalize();
    for (let k = 0; k < N; k++) {
      const h = hitIndex[i * N + k];
      let l: number;
      if (h >= 0) {
        const a = samples[h].albedo;
        l = 0.2126 * a[0] * E[h * 3] + 0.7152 * a[1] * E[h * 3 + 1] + 0.0722 * a[2] * E[h * 3 + 2];
      } else {
        const o = (i * N + k) * 3;
        const L2 = skyRadiance([skyDirs[o], skyDirs[o + 1], skyDirs[o + 2]], L);
        l = 0.2126 * L2[0] + 0.7152 * L2[1] + 0.0722 * L2[2];
      }
      const d = rayDirs.subarray((i * N + k) * 3, (i * N + k) * 3 + 3);
      dx += d[0] * l; dy += d[1] * l; dz += d[2] * l; total += l;
    }
    const len = Math.hypot(dx, dy, dz) || 1;
    const o = (hi * textureTexels + i) * 4;
    dirOut[o] = Math.round((dx / len * 0.5 + 0.5) * 255);
    dirOut[o + 1] = Math.round((dy / len * 0.5 + 0.5) * 255);
    dirOut[o + 2] = Math.round((dz / len * 0.5 + 0.5) * 255);
    // Mean of cosine-weighted directions is at most about 2/3 long.
    dirOut[o + 3] = Math.round(Math.min(1, total > 0 ? len / total * 1.5 : 0) * 255);
  }

  // Store indirect only: the renderer adds crisp direct sun from its shadow map.
  const ind = new Float32Array(S * 3);
  for (let i = 0; i < S * 3; i++) ind[i] = Math.max(E[i] - Ed[i], 0);
  for (let i = 0; i < S; i++) if (donor[i] !== i) for (let c = 0; c < 3; c++) ind[i * 3 + c] = ind[donor[i] * 3 + c];
  for (let i = 0; i < S; i++) if (donor[i] !== i) {
    const a = (hi * textureTexels + i) * 4, b = (hi * textureTexels + donor[i]) * 4;
    for (let c = 0; c < 4; c++) dirOut[a + c] = dirOut[b + c];
  }
  smooth(ind);
  const o = hi * textureTexels * 4;
  for (let i = 0; i < S; i++) {
    for (let c = 0; c < 3; c++) out[o + i * 4 + c] = encodeLog(ind[i * 3 + c]);
    out[o + i * 4 + 3] = 255;
  }
  console.log(`hour ${hour}: mean indirect ${(E.reduce((a, v, j) => a + (v - Ed[j]), 0) / E.length).toFixed(4)}`);
}

const meta = { seed: canyon.seed, length: canyon.length, height: canyon.height, hours: BAKE_HOURS, walls: wallDims, floor: floorDims, texels: textureTexels };
const dir2 = path.join(path.dirname(new URL(import.meta.url).pathname), '../src/assets/bake');
fs.mkdirSync(dir2, { recursive: true });
fs.writeFileSync(path.join(dir2, 'bake.bin'), out);
fs.writeFileSync(path.join(dir2, 'bake-dir.bin'), dirOut);
fs.writeFileSync(path.join(dir2, 'bake.json'), JSON.stringify(meta));
console.log(`done in ${((performance.now() - t0) / 1000).toFixed(1)} s, ${(out.length / 1024).toFixed(0)} KiB`);
