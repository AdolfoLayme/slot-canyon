// The lake the slot opens onto: a height field of beach, lake bed, sandstone
// cliffs and buttes. Pure TypeScript, like the canyon generator, so it can be
// tested without a browser.
import type { Canyon } from './generator';
import { clamp, fbm2, lerp, smoothstep } from './noise';

export interface LakeGrid {
  xs: Float64Array;
  zs: Float64Array;
  /** Heights, x-major: index = iz * xs.length + ix. */
  heights: Float32Array;
}

interface Butte { x: number; z: number; r: number; h: number }

/** Grid coordinates that are fine near `centre` and coarsen with distance. */
function spacedAxis(from: number, to: number, centre: number, fine: number, fineHalf: number, growth: number, coarse: number): Float64Array {
  const step = (v: number) => clamp(fine + Math.max(0, Math.abs(v - centre) - fineHalf) * growth, fine, coarse);
  const out: number[] = [];
  // Walk out from the centre in both directions so the fine band is symmetric.
  const right: number[] = [];
  for (let v = clamp(centre, from, to); v < to; v += step(v)) right.push(v);
  right.push(to);
  const left: number[] = [];
  for (let v = clamp(centre, from, to) - step(centre); v > from; v -= step(v)) left.push(v);
  if (from < clamp(centre, from, to)) left.push(from);
  out.push(...left.reverse(), ...right);
  return Float64Array.from(out);
}

export class Lake {
  readonly canyon: Canyon;
  /** Surface of the water. */
  readonly waterY: number;
  /** x of the canyon mouth's centre line. */
  readonly mouthX: number;
  /** z where the beach meets the water in front of the mouth. */
  readonly shoreZ: number;
  readonly rimY: number;
  /** Extent of the basin in x and z. */
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  private readonly floorEnd: number;
  private readonly profY: Float64Array;
  private readonly profL: Float64Array;
  private readonly profR: Float64Array;
  private readonly seed: number;
  private readonly buttes: Butte[];
  private readonly centerZ: number;
  private readonly rx = 230;
  private readonly rz = 155;

  constructor(canyon: Canyon) {
    this.canyon = canyon;
    this.seed = canyon.seed ^ 0x51ab;
    const L = canyon.length;
    this.floorEnd = canyon.floorY(L);
    this.waterY = this.floorEnd - 1.1;
    this.rimY = canyon.height;
    // Cross-section of the slot where it ends, sampled once.
    const n = 160;
    this.profY = new Float64Array(n); this.profL = new Float64Array(n); this.profR = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const y = lerp(this.waterY - 2, this.rimY, i / (n - 1));
      const b = canyon.bounds(L, Math.max(y, -0.5));
      this.profY[i] = y; this.profL[i] = b.left; this.profR[i] = b.right;
    }
    const mid = canyon.bounds(L, this.floorEnd + 1.6);
    this.mouthX = (mid.left + mid.right) / 2;
    this.shoreZ = L + 12;
    this.centerZ = this.shoreZ + this.rz;
    this.minX = this.mouthX - 330; this.maxX = this.mouthX + 330;
    this.minZ = L - 0.3; this.maxZ = L + 430;
    const c = this.mouthX;
    // Buttes standing in the water, as at Lake Powell.
    this.buttes = [
      { x: c - 78, z: L + 128, r: 20, h: 46 },
      { x: c + 104, z: L + 186, r: 30, h: 72 },
      { x: c + 18, z: L + 262, r: 15, h: 34 },
    ];
  }

  /** Signed lake membership: > 0 in the water, roughly in units of the radii. */
  private lakeField(x: number, z: number): number {
    const dx = (x - this.mouthX) / this.rx, dz = (z - this.centerZ) / this.rz;
    return 1 - Math.sqrt(dx * dx + dz * dz) + 0.13 * fbm2(x * 0.008, z * 0.008, this.seed, 3);
  }

  /** Ground that is not part of the cliffs around the mouth: beach, lake bed, far mesas. */
  private baseHeight(x: number, z: number): number {
    const s = this.lakeField(x, z);
    const r = Math.min(this.rx, this.rz);
    if (s >= 0) {
      // Clear shallows over sand, then a drop into deep water.
      const d = s * r;
      const depth = 0.075 * d + 24 * smoothstep(18, 130, d) + 0.6 * fbm2(x * 0.05, z * 0.05, this.seed + 3, 2);
      return this.waterY - Math.max(depth, 0.02);
    }
    const d = -s * r;
    // A gentle beach, then the sandstone rising in walls and domes.
    let beach = this.waterY + 0.3 + d * 0.0625;
    // In front of the mouth the beach carries straight on from the canyon floor.
    const L = this.canyon.length;
    const ramp = lerp(this.floorEnd, this.waterY + 0.05, smoothstep(L, this.shoreZ + 1, z));
    beach = lerp(beach, ramp, 1 - smoothstep(8, 30, Math.abs(x - this.mouthX)));
    const setBack = 14 + 34 * (0.5 + 0.5 * fbm2(x * 0.007, z * 0.007, this.seed + 5, 3));
    const v = 0.5 + 0.5 * fbm2(x * 0.0035, z * 0.0035, this.seed + 7, 3);
    // Two tiers, as along Lake Powell: a sheer wall off the water, a bench, then
    // a second, higher wall set back from it. Heights wander a lot.
    const low = 18 + 34 * v;
    const high = low + 20 + 60 * (0.5 + 0.5 * fbm2(x * 0.005 + 9, z * 0.005, this.seed + 8, 2));
    const bench = 16 + 30 * (0.5 + 0.5 * fbm2(x * 0.01, z * 0.01, this.seed + 15, 2));
    // Convex profiles: steep at the foot, rolling over into rounded slickrock.
    const dome = (t: number) => 1 - Math.pow(1 - t, 2.4);
    const tier1 = dome(clamp((d - setBack) / 13, 0, 1));
    const tier2 = dome(clamp((d - setBack - bench) / 15, 0, 1));
    let h = low * tier1 + (high - low) * tier2;
    // Ledges where harder beds stand out, and rounded slickrock domes on top.
    h += 1.6 * Math.sin(h * 0.55) * tier1;
    h += 12 * Math.max(0, fbm2(x * 0.016, z * 0.016, this.seed + 9, 3)) * tier1;
    // Side canyons cut back into the walls.
    const cut = smoothstep(0.55, 0.8, Math.abs(fbm2(x * 0.012, z * 0.012, this.seed + 17, 2)) * 2.2);
    h *= 1 - 0.75 * cut * (1 - tier2 * 0.5);
    return beach + h;
  }

  private butteHeight(x: number, z: number): number {
    let h = -Infinity;
    for (const b of this.buttes) {
      const a = Math.atan2(z - b.z, x - b.x);
      const r = b.r * (1 + 0.38 * fbm2(Math.cos(a) * 1.6 + b.x, Math.sin(a) * 1.6, this.seed + 11, 3) + 0.12 * Math.sin(a * 3 + b.z));
      const d = Math.hypot(x - b.x, z - b.z) / r;
      if (d > 1.7) continue;
      // Sheer walls with a ledge part-way up, a talus apron at the waterline
      // and a lumpy, rounded top.
      const wall = 1 - smoothstep(0.86, 1.0, d);
      const ledge = (1 - smoothstep(1.0, 1.12, d)) * 0.35;
      const talus = (1 - smoothstep(1.0, 1.6, d)) * 0.1;
      const cap = 1 - 0.3 * d * d + 0.12 * fbm2(x * 0.08, z * 0.08, this.seed + 19, 2);
      h = Math.max(h, this.waterY - 3 + b.h * Math.max(wall * cap, ledge, talus));
    }
    return h;
  }

  /** Lowest height at which x is inside the slot's end profile, spread by `spread`. */
  private notchHeight(x: number, from: number, e: number): number {
    const n = this.profY.length;
    // Bulges and alcoves: the walls swell and recede as they run out to the lake.
    const z = this.canyon.length + e, f = Math.min(e / 6, 1);
    const spreadAt = (i: number) => {
      const y = this.profY[i];
      return e * (0.16 + 0.42 * clamp(y / this.rimY, 0, 1))
        + f * (1.6 * Math.sin(y * 0.31 + z * 0.13 + Math.sin(z * 0.05) * 2) + 0.9 * Math.sin(y * 0.83 - z * 0.21));
    };
    let prev = -1;
    for (let i = 0; i < n; i++) {
      const y = this.profY[i];
      if (i + 1 < n && this.profY[i + 1] < from) continue;
      const l = this.profL[i] - spreadAt(i), r = this.profR[i] + spreadAt(i);
      if (x >= l && x <= r) {
        if (prev < 0) return from;
        // Interpolate between profile rows so the walls are smooth, not stepped.
        const pl = this.profL[prev] - spreadAt(prev), pr = this.profR[prev] + spreadAt(prev);
        const t = x < pl ? (pl - x) / Math.max(pl - l, 1e-6) : (x - pr) / Math.max(r - pr, 1e-6);
        return Math.max(lerp(this.profY[prev], y, clamp(1 - t, 0, 1)), from);
      }
      prev = i;
    }
    return this.rimY + 0.4;
  }

  /** Line where the plateau around the mouth breaks off towards the lake. */
  cliffEdge(x: number): number {
    const dx = x - this.mouthX;
    // The walls carry on as a short flooded channel before the lake opens out.
    return this.canyon.length + 32 + 4 * fbm2(x * 0.05, 0.5, this.seed + 13, 2) + 0.016 * dx * dx;
  }

  /** Ground height at (x, z), for z from the canyon's end out across the lake. */
  heightAt(x: number, z: number): number {
    const L = this.canyon.length;
    const base = this.baseHeight(x, z);
    // Cliffs around the mouth: the slot's own profile fanning out into a cove.
    const e = Math.max(0, z - L);
    const notch = this.notchHeight(x, base, e);
    const edge = this.cliffEdge(x);
    // Rolling slickrock on top of the walls, flat where they meet the canyon rim.
    const roll = (7 * fbm2(x * 0.03, z * 0.03, this.seed + 21, 3) + 3) * smoothstep(L + 2, L + 20, z);
    const k = clamp((z - edge) / 16, 0, 1);
    // A rounded shoulder, then a sheer drop into the water.
    const fall = k < 0.45 ? 0.35 * Math.pow(k / 0.45, 2) : 0.35 + 0.65 * smoothstep(0.45, 0.8, k);
    const cliff = lerp(this.rimY + 0.4 + roll, this.waterY - 30, fall);
    // The plateau around the cove slopes away into the far shore.
    const dist = Math.hypot(x - this.mouthX, (z - L) * 0.8);
    const mask = 1 - smoothstep(52, 80, dist);
    // Smooth minimum rounds the lip where the cove walls meet the cliff line.
    const r = 5;
    const hh = clamp(0.5 + (0.5 * (cliff - notch)) / r, 0, 1);
    const top = lerp(cliff, notch, hh) - r * hh * (1 - hh);
    const rock = lerp(this.waterY - 30, top, mask);
    return Math.max(base, rock, this.butteHeight(x, z));
  }

  /** Walk from the end of the canyon path out onto the beach. */
  walk(fromZ: number, eye = 1.6): number[][] {
    const L = this.canyon.length;
    const out: number[][] = [];
    for (let z = fromZ; z <= this.shoreZ - 2.2 + 1e-6; z += 1) {
      let x: number, ground: number;
      if (z <= L) {
        const b = this.canyon.bounds(z, this.canyon.floorY(z) + eye);
        x = (b.left + b.right) / 2;
        ground = this.canyon.floorY(z);
      } else {
        x = this.mouthX;
        ground = this.heightAt(x, z);
      }
      out.push([x, ground + eye, z]);
    }
    return out;
  }

  /** The height field on a grid that is fine around the mouth and coarse far out. */
  buildGrid(fine = 0.4): LakeGrid {
    const L = this.canyon.length;
    const xs = spacedAxis(this.minX, this.maxX, this.mouthX, fine, 30, 0.04, 6);
    const zs = spacedAxis(this.minZ, this.maxZ, this.minZ, fine, 30, 0.04, 6);
    const heights = new Float32Array(xs.length * zs.length);
    for (let iz = 0; iz < zs.length; iz++) {
      for (let ix = 0; ix < xs.length; ix++) {
        let h = this.heightAt(xs[ix], zs[iz]);
        // Tuck the seam a hair under the canyon floor.
        if (zs[iz] < L + 0.5 && h < this.floorEnd + 0.2) h -= 0.03;
        heights[iz * xs.length + ix] = h;
      }
    }
    return { xs, zs, heights };
  }
}

export interface NearHeights { minX: number; minZ: number; sizeX: number; sizeZ: number; w: number; h: number; data: Float32Array }

/**
 * A regular height map around the mouth for sharp per-pixel shadows. Inside
 * the canyon it holds the floor along the slot and the rim either side.
 */
export function nearHeights(lake: Lake, res = 0.35): NearHeights {
  const c = lake.canyon, L = c.length;
  const minX = lake.mouthX - 70, sizeX = 140, minZ = L - 30, sizeZ = 120;
  const w = Math.round(sizeX / res), h = Math.round(sizeZ / res);
  const data = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    const z = minZ + (j / (h - 1)) * sizeZ;
    let left = 0, right = 0;
    if (z < L - 0.3) { const b = c.bounds(z, c.floorY(z) + 6); left = b.left; right = b.right; }
    for (let i = 0; i < w; i++) {
      const x = minX + (i / (w - 1)) * sizeX;
      data[j * w + i] = z >= L - 0.3 ? lake.heightAt(x, z) : x > left && x < right ? c.floorY(z) : lake.rimY;
    }
  }
  return { minX, minZ, sizeX, sizeZ, w, h, data };
}

/** Index of the cell containing v in a sorted axis. */
function cell(axis: Float64Array, v: number): number {
  let lo = 0, hi = axis.length - 2;
  if (v <= axis[0]) return 0;
  if (v >= axis[hi + 1]) return hi;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (axis[mid] <= v) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/** Bilinear height from the grid; -Infinity outside it. */
export function sampleGrid(g: LakeGrid, x: number, z: number): number {
  const nx = g.xs.length;
  if (x < g.xs[0] || x > g.xs[nx - 1] || z < g.zs[0] || z > g.zs[g.zs.length - 1]) return -Infinity;
  const i = cell(g.xs, x), j = cell(g.zs, z);
  const tx = (x - g.xs[i]) / (g.xs[i + 1] - g.xs[i]), tz = (z - g.zs[j]) / (g.zs[j + 1] - g.zs[j]);
  const h = g.heights;
  const a = lerp(h[j * nx + i], h[j * nx + i + 1], tx), b = lerp(h[(j + 1) * nx + i], h[(j + 1) * nx + i + 1], tx);
  return lerp(a, b, tz);
}

/** Smooth vertex normals of the height field (central differences on the uneven grid). */
export function gridNormals(g: LakeGrid): Float32Array {
  const nx = g.xs.length, nz = g.zs.length;
  const out = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const i0 = Math.max(i - 1, 0), i1 = Math.min(i + 1, nx - 1), j0 = Math.max(j - 1, 0), j1 = Math.min(j + 1, nz - 1);
      const dhdx = (g.heights[j * nx + i1] - g.heights[j * nx + i0]) / (g.xs[i1] - g.xs[i0]);
      const dhdz = (g.heights[j1 * nx + i] - g.heights[j0 * nx + i]) / (g.zs[j1] - g.zs[j0]);
      const l = Math.hypot(dhdx, 1, dhdz);
      const o = (j * nx + i) * 3;
      out[o] = -dhdx / l; out[o + 1] = 1 / l; out[o + 2] = -dhdz / l;
    }
  }
  return out;
}

/**
 * Is the point under rock? Beyond the canyon's end the height field decides;
 * inside the canyon, everything below the rim counts as rock except the slot.
 */
function occluded(lake: Lake, g: LakeGrid, x: number, y: number, z: number): boolean {
  if (z >= g.zs[0]) {
    const h = sampleGrid(g, x, z);
    return h !== -Infinity && y < h;
  }
  if (y >= lake.rimY) return false;
  return Math.abs(x - lake.canyon.centerX(z)) > 1.5 + 12 * lake.canyon.mouth(z);
}

/** Fraction of sunlight reaching each vertex (1 = full sun), by marching towards the sun. */
export function sunVisibility(lake: Lake, g: LakeGrid, normals: Float32Array, sunDir: [number, number, number], out?: Float32Array): Float32Array {
  const nx = g.xs.length, nz = g.zs.length;
  const vis = out ?? new Float32Array(nx * nz);
  const [sx, sy, sz] = sunDir;
  const top = 140;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (sy <= 0.01) { vis[k] = 0; continue; }
      const o = k * 3;
      let x = g.xs[i] + normals[o] * 0.3, y = g.heights[k] + normals[o + 1] * 0.3, z = g.zs[j] + normals[o + 2] * 0.3;
      // Soft shadow: the closest the ray passes over the rock, relative to how
      // far it has gone, gives a penumbra between grid points.
      let lit = 1, t = 0;
      let step = 0.4;
      for (let s = 0; s < 120 && y < top; s++) {
        x += sx * step; y += sy * step; z += sz * step; t += step;
        if (occluded(lake, g, x, y, z)) { lit = 0; break; }
        if (z >= g.zs[0]) {
          const h = sampleGrid(g, x, z);
          if (h !== -Infinity) lit = Math.min(lit, (y - h) / (t * 0.06 + 0.15));
        }
        step *= 1.07;
      }
      vis[k] = clamp(lit, 0, 1);
    }
  }
  return vis;
}

/** Fraction of the sky each vertex sees, from horizon angles in eight directions. */
export function skyVisibility(lake: Lake, g: LakeGrid): Float32Array {
  const nx = g.xs.length, nz = g.zs.length;
  const out = new Float32Array(nx * nz);
  const dirs = Array.from({ length: 8 }, (_, a) => [Math.cos((a * Math.PI) / 4), Math.sin((a * Math.PI) / 4)]);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      const x0 = g.xs[i], z0 = g.zs[j], y0 = g.heights[k] + 0.2;
      let sum = 0;
      for (const [dx, dz] of dirs) {
        let maxSin = 0;
        let t = 0.6;
        for (let s = 0; s < 22; s++) {
          const x = x0 + dx * t, z = z0 + dz * t;
          let h: number;
          if (z < g.zs[0]) h = lake.rimY;
          else h = sampleGrid(g, x, z);
          if (h === -Infinity) break;
          const dy = h - y0;
          if (dy > 0) maxSin = Math.max(maxSin, dy / Math.hypot(dy, t));
          t *= 1.35;
        }
        // Cosine-weighted sky above a horizon at elevation asin(maxSin).
        sum += 1 - maxSin * maxSin;
      }
      out[k] = sum / dirs.length;
    }
  }
  return out;
}
