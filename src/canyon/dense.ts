// Dense wall patches near the camera, interpolated from the coarse grid with
// Catmull-Rom splines. Fine erosion detail is added on the GPU by displacement.
import type { WallGeometry, FloorGeometry } from './generator';

export interface DensePatch {
  position: Float32Array;
  normal: Float32Array;
  /** Coarse-grid coordinates (column, row) of each vertex, for the light bake. */
  grid: Float32Array;
  strata: Float32Array;
  sky: Float32Array;
  groove: Float32Array;
  index: Uint32Array;
}

const cr = (p0: number, p1: number, p2: number, p3: number, t: number) => {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
};

/** Catmull-Rom sample of a column-major (cols x rows) field with `stride` channels. */
function sampleGrid(field: Float32Array, cols: number, rows: number, stride: number, ch: number, u: number, v: number): number {
  const ci = Math.floor(u), ri = Math.floor(v);
  const fu = u - ci, fv = v - ri;
  const col = (c: number) => Math.min(cols - 1, Math.max(0, c));
  const row = (r: number) => Math.min(rows - 1, Math.max(0, r));
  const at = (c: number, r: number) => field[(col(c) * rows + row(r)) * stride + ch];
  const q = [-1, 0, 1, 2].map(dc => cr(at(ci + dc, ri - 1), at(ci + dc, ri), at(ci + dc, ri + 1), at(ci + dc, ri + 2), fv));
  return cr(q[0], q[1], q[2], q[3], fu);
}

/**
 * Build a dense patch of one wall between two coarse columns, `fz` x `fy`
 * times finer than the coarse grid, covering every coarse row (floor to rim rock).
 */
export interface ExactWall {
  /** Wall surface x at (z, y), evaluated exactly instead of interpolated. */
  x(side: -1 | 1, z: number, y: number): number;
  length: number;
  height: number;
}

export function denseWall(w: WallGeometry, colStart: number, colEnd: number, fz: number, fy: number, exact?: ExactWall): DensePatch {
  const c0 = Math.max(0, colStart), c1 = Math.min(w.columns - 1, colEnd);
  const nc = (c1 - c0) * fz + 1, nr = (w.rows - 1) * fy + 1;
  const n = nc * nr;
  const position = new Float32Array(n * 3), normal = new Float32Array(n * 3), grid = new Float32Array(n * 2);
  const strata = new Float32Array(n), sky = new Float32Array(n), groove = new Float32Array(n);
  for (let i = 0; i < nc; i++) {
    const u = c0 + i / fz;
    for (let j = 0; j < nr; j++) {
      const v = j / fy;
      const k = i * nr + j;
      if (exact && v <= w.wallRows - 1 && (fz > 1 || fy > 1)) {
        // Sharp scallop ridges would be rounded off by the spline: sample the surface itself.
        const z = (u / (w.columns - 1)) * exact.length;
        const y = w.bottom + (v / (w.wallRows - 1)) * (exact.height - w.bottom);
        position[k * 3] = exact.x(w.side, z, y); position[k * 3 + 1] = y; position[k * 3 + 2] = z;
      } else {
        for (let ch = 0; ch < 3; ch++) position[k * 3 + ch] = sampleGrid(w.position, w.columns, w.rows, 3, ch, u, v);
      }
      grid[k * 2] = u; grid[k * 2 + 1] = v;
      strata[k] = sampleGrid(w.strata, w.columns, w.rows, 1, 0, u, v);
      sky[k] = Math.max(0, sampleGrid(w.sky, w.columns, w.rows, 1, 0, u, v));
      groove[k] = Math.min(1, Math.max(0, sampleGrid(w.groove, w.columns, w.rows, 1, 0, u, v)));
    }
  }
  // Normals from central differences on the dense grid, facing into the slot.
  const p = (i: number, j: number, ch: number) => position[(Math.min(nc - 1, Math.max(0, i)) * nr + Math.min(nr - 1, Math.max(0, j))) * 3 + ch];
  for (let i = 0; i < nc; i++) for (let j = 0; j < nr; j++) {
    const ax = p(i + 1, j, 0) - p(i - 1, j, 0), ay = p(i + 1, j, 1) - p(i - 1, j, 1), az = p(i + 1, j, 2) - p(i - 1, j, 2);
    const bx = p(i, j + 1, 0) - p(i, j - 1, 0), by = p(i, j + 1, 1) - p(i, j - 1, 1), bz = p(i, j + 1, 2) - p(i, j - 1, 2);
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    if (w.side < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const l = Math.hypot(nx, ny, nz) || 1;
    const k = (i * nr + j) * 3;
    normal[k] = nx / l; normal[k + 1] = ny / l; normal[k + 2] = nz / l;
  }
  const index = new Uint32Array((nc - 1) * (nr - 1) * 6);
  let m = 0;
  for (let i = 0; i < nc - 1; i++) for (let j = 0; j < nr - 1; j++) {
    const a = i * nr + j, b = (i + 1) * nr + j, c = i * nr + j + 1, e = (i + 1) * nr + j + 1;
    if (w.side > 0) { index[m++] = a; index[m++] = b; index[m++] = c; index[m++] = c; index[m++] = b; index[m++] = e; }
    else { index[m++] = a; index[m++] = c; index[m++] = b; index[m++] = c; index[m++] = e; index[m++] = b; }
  }
  return { position, normal, grid, strata, sky, groove, index };
}

/** Whole coarse wall in the same layout as a dense patch (factor 1). */
export function coarseWall(w: WallGeometry): DensePatch {
  return denseWall(w, 0, w.columns - 1, 1, 1);
}

/** Dense floor patch, bilinear (the sand is gentle), with grid coordinates for the bake. */
export function denseFloor(f: FloorGeometry, cols: number, rows: number, colStart: number, colEnd: number, fz: number, fx: number): DensePatch {
  const c0 = Math.max(0, colStart), c1 = Math.min(cols - 1, colEnd);
  const nc = (c1 - c0) * fz + 1, nr = (rows - 1) * fx + 1, n = nc * nr;
  const position = new Float32Array(n * 3), normal = new Float32Array(n * 3), grid = new Float32Array(n * 2);
  const zeros = new Float32Array(n);
  for (let i = 0; i < nc; i++) {
    const u = c0 + i / fz;
    for (let j = 0; j < nr; j++) {
      const v = j / fx, k = i * nr + j;
      for (let ch = 0; ch < 3; ch++) position[k * 3 + ch] = sampleGrid(f.position, cols, rows, 3, ch, u, v);
      grid[k * 2] = u; grid[k * 2 + 1] = v;
      normal[k * 3 + 1] = 1;
    }
  }
  const sky = new Float32Array(n);
  for (let i = 0; i < nc; i++) for (let j = 0; j < nr; j++) sky[i * nr + j] = sampleGrid(f.sky, cols, rows, 1, 0, c0 + i / fz, j / fx);
  const index = new Uint32Array((nc - 1) * (nr - 1) * 6);
  let m = 0;
  for (let i = 0; i < nc - 1; i++) for (let j = 0; j < nr - 1; j++) {
    const a = i * nr + j, b = (i + 1) * nr + j, c = i * nr + j + 1, e = (i + 1) * nr + j + 1;
    index[m++] = a; index[m++] = b; index[m++] = c; index[m++] = c; index[m++] = b; index[m++] = e;
  }
  return { position, normal, grid, strata: zeros, sky, groove: zeros, index };
}

/**
 * Hang a skirt off the first and last column of a column-major patch, pushed
 * `depth` metres behind the surface, so the seam against a coarser neighbour
 * never opens a pinhole onto the bright sky.
 */
export function addSkirts(p: DensePatch, rows: number, depth: number): DensePatch {
  const n = p.position.length / 3, cols = n / rows;
  const edge = [0, cols - 1];
  const extra = rows * 2;
  const grow = <T extends Float32Array>(a: T, stride: number) => {
    const out = new Float32Array((n + extra) * stride);
    out.set(a);
    return out;
  };
  const position = grow(p.position, 3), normal = grow(p.normal, 3), grid = grow(p.grid, 2);
  const strata = grow(p.strata, 1), sky = grow(p.sky, 1), groove = grow(p.groove, 1);
  edge.forEach((c, e) => {
    for (let j = 0; j < rows; j++) {
      const s = c * rows + j, d = n + e * rows + j;
      for (let ch = 0; ch < 3; ch++) {
        position[d * 3 + ch] = p.position[s * 3 + ch] - p.normal[s * 3 + ch] * depth;
        normal[d * 3 + ch] = p.normal[s * 3 + ch];
      }
      grid[d * 2] = p.grid[s * 2]; grid[d * 2 + 1] = p.grid[s * 2 + 1];
      strata[d] = p.strata[s]; sky[d] = p.sky[s]; groove[d] = p.groove[s];
    }
  });
  const index = new Uint32Array(p.index.length + 2 * (rows - 1) * 12);
  index.set(p.index);
  let m = p.index.length;
  edge.forEach((c, e) => {
    for (let j = 0; j < rows - 1; j++) {
      const a = c * rows + j, b = a + 1, a2 = n + e * rows + j, b2 = a2 + 1;
      // Both windings: the skirt only has to block light, not shade correctly.
      index[m++] = a; index[m++] = a2; index[m++] = b; index[m++] = b; index[m++] = a2; index[m++] = b2;
      index[m++] = a; index[m++] = b; index[m++] = a2; index[m++] = b; index[m++] = b2; index[m++] = a2;
    }
  });
  return { position, normal, grid, strata, sky, groove, index };
}
