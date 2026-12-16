// Compact sculpted slot canyon diorama: 28 m chamber transitioning from a narrow
// Antelope-style sunlit sandstone slot into a turquoise cave stream grotto.
// Pure TypeScript (no Three.js dependency) so unit tests run directly in Node.
import { clamp, fbm2, lerp, mulberry32, noise2, ridged2, smoothstep, terrace } from './noise';

export type Side = -1 | 1; // -1 = west wall, +1 = east wall

export interface DioramaOptions {
  seed?: number;
  length?: number;
  height?: number;
}

export interface WallMeshData {
  side: Side;
  columns: number;
  rows: number;
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  /** Cross-bedded sedimentary coordinate in metres. */
  strata: Float32Array;
  /** Analytic visibility to the sky crack overhead, 0..1. */
  sky: Float32Array;
  /** Local concavity / crevice ambient occlusion, 0..1 (lower = deeper crevice). */
  ao: Float32Array;
  /** Exposed fin / ridge factor, 0..1 (1 = crisp protruding fin). */
  fin: Float32Array;
  index: Uint32Array;
}

export interface SedimentMound {
  x: number;
  z: number;
  rx: number;
  rz: number;
  height: number;
}

export interface FloorMeshData {
  columns: number;
  rows: number;
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  sky: Float32Array;
  ao: Float32Array;
  /** 0 = dry sand, 1 = submerged/wet stream channel. */
  wet: Float32Array;
  index: Uint32Array;
}

export interface DioramaResolution {
  along: number;
  up: number;
  across: number;
}

export const DEFAULT_DIORAMA: Required<DioramaOptions> = {
  seed: 20261215,
  length: 30,
  height: 15,
};

export const QUALITY_RES: Record<'low' | 'medium' | 'high', DioramaResolution> = {
  low: { along: 160, up: 84, across: 28 },
  medium: { along: 240, up: 124, across: 40 },
  high: { along: 320, up: 160, across: 52 },
};

export class SlotDiorama {
  readonly seed: number;
  readonly length: number;
  readonly height: number;
  /** Z where the dry Antelope cathedral slopes into the wet sandbar & turquoise stream. */
  readonly streamStart = 12.6;
  /** Water surface elevation in world metres. */
  readonly waterY = 0.0;
  /** Center Z of the hero sunbeam cathedral notch. */
  readonly beamZ = 7.4;
  /** Safe navigable z-range for camera motion. */
  readonly walkStart = 3.2;
  readonly walkEnd = 24.4;
  private readonly seeds: number[];

  constructor(options: DioramaOptions = {}) {
    this.seed = (options.seed ?? DEFAULT_DIORAMA.seed) >>> 0;
    this.length = options.length ?? DEFAULT_DIORAMA.length;
    this.height = options.height ?? DEFAULT_DIORAMA.height;
    const rand = mulberry32(this.seed);
    this.seeds = Array.from({ length: 12 }, () => Math.floor(rand() * 1e6));
  }

  /** Sinuous S-curve centerline of the canyon floor. */
  centerX(z: number): number {
    // Tight Antelope S-bend through the dry cathedral, then a gentle curving gorge
    // through the turquoise grotto so both cliffs & sky frame the winding river.
    const dryCurve = 1.85 * Math.sin(z * 0.28 - 0.25) + 0.48 * Math.sin(z * 0.56 + 0.9);
    const grottoCurve = 0.72 * Math.sin((z - 14.0) * 0.24) + 1.35 * Math.pow(smoothstep(this.length - 6.0, this.length, z), 2);
    const entryBend = -1.2 * Math.pow(smoothstep(3.5, 0, z), 2);
    return lerp(dryCurve, grottoCurve, this.streamZone(z)) + entryBend;
  }

  /** 0 in dry Antelope chamber, 1 in the turquoise cave stream grotto. */
  streamZone(z: number): number {
    return smoothstep(this.streamStart - 1.2, this.streamStart + 3.2, z);
  }

  /**
   * Half-width of the floor corridor at z.
   * Dry Antelope section stays intimate (1.05..1.55 m half-width);
   * the turquoise grotto widens organically (1.85..2.65 m half-width) while staying enclosed.
   */
  floorHalfWidth(z: number): number {
    const wet = this.streamZone(z);
    const dryW = 1.18 + 0.28 * Math.sin(z * 0.43 + 0.6) + 0.16 * noise2(z * 0.18, 0.7, this.seeds[0]);
    const grottoW = 2.05 + 0.42 * Math.sin((z - 14) * 0.35) + 0.22 * noise2(z * 0.2, 2.1, this.seeds[1]);
    // Slight alcove widening right where the sunbeam splashes on the sand floor.
    const beamAlcove = 0.32 * Math.exp(-Math.pow((z - this.beamZ) / 2.2, 2));
    // Pinch gently at the far bend so the canyon feels naturally enclosed.
    const endPinch = 1 - 0.26 * smoothstep(this.length - 4.2, this.length, z);
    return clamp((lerp(dryW, grottoW, wet) + beamAlcove) * endPinch, 0.85, 3.2);
  }

  /**
   * Horizontal offset of the upper sky crack relative to the floor centerline,
   * creating dramatic overhanging canyon lean (classic Antelope looking-up twist).
   */
  leanX(z: number, tHeight: number): number {
    const dryLean = (1.15 * Math.sin(z * 0.28 + 1.1) + 0.45 * Math.cos(z * 0.55)) * Math.sin(tHeight * Math.PI * 0.85);
    const grottoLean = 0.55 * Math.sin(z * 0.21 - 0.5) * Math.sin(tHeight * Math.PI * 0.7);
    return lerp(dryLean, grottoLean, this.streamZone(z));
  }

  /**
   * Sculpted wall X coordinate for a given side (-1 west, +1 east), height y, and z.
   * Returns both the world X and sculptural attributes for shading & AO.
   */
  wallSample(side: Side, z: number, y: number): {
    x: number;
    strata: number;
    fin: number;
    carve: number;
  } {
    const t = clamp(y / this.height, 0, 1);
    const wet = this.streamZone(z);
    const baseHW = this.floorHalfWidth(z);

    // Vertical cross-section profile:
    // - Flood-scoured belly around y = 1.5..6 m
    // - Dramatic inward overhang narrowing toward the upper rim sky crack
    const belly = 1.0 + 0.34 * Math.sin(Math.pow(t, 0.78) * Math.PI);
    // Narrow sky crack at top: tight Antelope slit in dry slot, dramatic tall canyon opening over grotto stream
    const rimRatio = lerp(0.24, 0.56, wet);
    // Sky notch directly above the hero sunbeam (z ≈ beamZ)
    const beamNotch = 0.28 * Math.exp(-Math.pow((z - this.beamZ) / 1.45, 2)) * smoothstep(0.55, 0.98, t);
    // Tall sky opening along the grotto stream so bright blue sky & reflections shine between the cliffs
    const grottoSky = 0.22 * smoothstep(15.0, 22.0, z) * smoothstep(0.45, 0.98, t);

    const verticalProfile = lerp(belly, rimRatio, Math.pow(t, 1.38)) + beamNotch + grottoSky;
    let hw = baseHW * verticalProfile;

    // Cross-bedded Navajo sandstone strata coordinate (flows diagonally along z with gentle warp)
    const warp = fbm2(z * 0.14, y * 0.11 + side * 3.1, this.seeds[2], 3);
    const strata = y + 1.35 * warp + 0.26 * side * Math.sin(z * 0.29 + y * 0.12);

    // 1) Antelope concave flood-carved wave bowls terminating in SHARP protruding fins!
    //    `cusp` is 0 in smooth hollowed bowls and peaks sharply at 1 along protruding horizontal/diagonal fins.
    const wavePhase1 = y * 0.74 + z * 0.21 * side + warp * 1.65 + (side > 0 ? 1.15 : 0.0);
    const wavePhase2 = y * 1.48 - z * 0.34 * side + warp * 2.1 + (side > 0 ? 0.4 : 2.3);
    const cusp1 = 1.0 - Math.pow(Math.abs(Math.sin(wavePhase1)), 0.65);
    const cusp2 = 1.0 - Math.pow(Math.abs(Math.sin(wavePhase2)), 0.72);
    const finSharp = clamp(cusp1 * 0.68 + cusp2 * 0.32, 0, 1);

    // Negative displacement pushes wall INWARD into canyon (protruding fin / overhang),
    // positive displacement carves a concave bowl OUTWARD into the cliff.
    const bowlAmp = lerp(0.76, 0.54, wet) * smoothstep(0.01, 0.12, t) * (1 - 0.3 * smoothstep(0.88, 1.0, t));
    const finInward = (0.44 - finSharp) * bowlAmp;

    // 2) Terraced sedimentary bedding ledges (physical horizontal steps in rock)
    const terr = (terrace(strata * 0.36, 6, 0.22) - strata * 0.36) * 0.65;
    const ledgeAmp = lerp(0.28, 0.36, wet);

    // 3) Vertical canyon flutes & fractured alcoves (stronger in the wet cave grotto like Zion/Narrows)
    const fluteR = ridged2(z * 0.48 + side * 7.3, y * 0.14 + warp * 0.6, this.seeds[3], 4);
    const crackR = ridged2(z * 1.05 - side * 4.1, y * 0.62, this.seeds[4], 3);
    const fracture = (0.52 - fluteR) * lerp(0.22, 0.58, wet) + (0.48 - crackR) * 0.16;

    // 4) High-frequency wind-carved sandstone ribs along bedding
    const fineRib = (0.5 - Math.abs(Math.sin(strata * 4.2 + warp * 1.8))) * 0.055;

    // Combine carve offset (keep opposite walls from ever colliding!)
    const carve = finInward + terr * ledgeAmp + fracture + fineRib;
    hw = Math.max(0.36 + 0.16 * (1 - t), hw + carve);

    const cx = this.centerX(z) + this.leanX(z, t);
    const x = cx + side * hw;
    return { x, strata, fin: finSharp, carve };
  }

  /**
   * Floor height y at any (x, z).
   * - Dry chamber (z < 12.6): gently undulating pale sand floor with banked dunes along wall edges
   * - Transition (z ≈ 12.6..15.5): slopes smoothly into the turquoise cave stream
   * - Stream grotto (z > 15.5): submerged carved riverbed on the left/center (-0.18..-0.78 m)
   *   and a shallow sand + river-cobble bar hugging the right bank (+0.04..+0.26 m) for natural composition!
   */
  floorY(x: number, z: number): number {
    const cx = this.centerX(z);
    const hw = this.floorHalfWidth(z);
    const u = clamp((x - cx) / Math.max(hw, 0.5), -1.3, 1.3); // -1 west wall, +1 east wall
    const wet = this.streamZone(z);

    // Dry floor: gentle longitudinal undulation + slight sandy rise against the canyon walls
    const dryBase =
      0.24 +
      0.14 * Math.sin(z * 0.38 + 0.4) +
      0.08 * fbm2(x * 0.5, z * 0.35, this.seeds[5], 3) +
      0.22 * u * u;
    // Slight sunlit sand mound right under the hero sunbeam
    const beamMound = 0.09 * Math.exp(-Math.pow((z - this.beamZ) / 2.4, 2) - u * u * 1.2);

    // Wet grotto riverbed: deeper main channel slightly left of center, raised cobble/sandbar on right bank!
    const channelCenter = -0.22 + 0.18 * Math.sin((z - 15) * 0.42);
    const distFromChannel = Math.abs(u - channelCenter);
    // Main stream trough (-0.68 m deep in center, rising onto wet sandbar +0.18 m on the right edge)
    const channelDepth = -0.68 * Math.exp(-Math.pow(distFromChannel / 0.62, 2));
    const rightBar = 0.34 * smoothstep(0.18, 0.92, u) * (1 - 0.45 * smoothstep(23.5, 27.5, z));
    const leftEdge = 0.36 * smoothstep(0.68, 1.1, -u);
    const bedRough = 0.07 * fbm2(x * 0.9, z * 0.85, this.seeds[6], 3);
    const wetBase = -0.06 + channelDepth + rightBar + leftEdge + bedRough;

    // Fine wind ripples on dry sand, gentle current ripples underwater
    const ripple =
      lerp(0.014, 0.008, wet) *
      Math.sin(z * 14.5 + x * 2.8 + 1.8 * noise2(x * 0.9, z * 0.9, this.seeds[7]));

    return lerp(dryBase + beamMound, wetBase, wet) + ripple;
  }

  /** Water depth at (x, z); positive when submerged below waterY. */
  waterDepth(x: number, z: number): number {
    return Math.max(0, this.waterY - this.floorY(x, z));
  }

  /** Floor elevation including physical sediment banking around boulder mounds. */
  floorYWithMounds(x: number, z: number, mounds: readonly SedimentMound[]): number {
    let y = this.floorY(x, z);
    if (mounds.length === 0) return y;
    let lift = 0;
    for (let m = 0; m < mounds.length; m++) {
      const md = mounds[m];
      const dx = (x - md.x) / Math.max(md.rx, 0.05);
      const dzRaw = z - md.z;
      const dz = dzRaw / Math.max(md.rz * (dzRaw > 0 ? 1.28 : 1.0), 0.05);
      const d2 = dx * dx + dz * dz;
      if (d2 > 4.8) continue;
      const d = Math.sqrt(d2);
      const fillet = Math.exp(-Math.pow((d - 0.85) / 0.62, 2)) * 0.75 + (1 - smoothstep(0.0, 1.35, d)) * 0.5;
      lift = Math.max(lift, md.height * fillet);
    }
    return y + lift;
  }

  /** Analytic sky opening visibility from (x, y, z) looking upward through the rim crack. */
  skyFactor(x: number, y: number, z: number): number {
    const rimWest = this.wallSample(-1, z, this.height).x;
    const rimEast = this.wallSample(1, z, this.height).x;
    const h = Math.max(this.height - y, 0.35);
    const angL = Math.atan((rimWest - x) / h);
    const angR = Math.atan((rimEast - x) / h);
    const span = Math.max(0, angR - angL);
    // Also check overhang narrowing slightly above the point (y + 3m)
    const midY = Math.min(this.height, y + 3.2);
    const midW = this.wallSample(-1, z, midY).x;
    const midE = this.wallSample(1, z, midY).x;
    const midSpan = Math.max(0, Math.atan((midE - x) / Math.max(midY - y, 0.35)) - Math.atan((midW - x) / Math.max(midY - y, 0.35)));
    const eff = Math.min(span, midSpan * 1.15);
    return clamp(eff / 0.85, 0.03, 1.0);
  }

  /** Build high-density sculpted wall mesh for west (-1) or east (+1) side. */
  buildWall(side: Side, res: DioramaResolution): WallMeshData {
    const cols = res.along;
    const rows = res.up;
    const lipRows = 8; // extra rows rolling over the top rim to block stray sun rays
    const totalRows = rows + lipRows;
    const count = (cols + 1) * (totalRows + 1);

    const position = new Float32Array(count * 3);
    const normal = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    const strata = new Float32Array(count);
    const sky = new Float32Array(count);
    const ao = new Float32Array(count);
    const fin = new Float32Array(count);
    const carveArr = new Float32Array(count);

    const yBottom = -1.15;
    for (let j = 0; j <= totalRows; j++) {
      const isLip = j > rows;
      const tj = Math.min(j / rows, 1);
      // Concentrate vertical vertex density in the lower/middle hero zone (y = -1..9 m)
      const yBase = yBottom + (this.height - yBottom) * Math.pow(tj, 1.12);
      const lipFrac = isLip ? (j - rows) / lipRows : 0;

      for (let i = 0; i <= cols; i++) {
        const ti = i / cols;
        const z = ti * this.length;
        const idx = j * (cols + 1) + i;

        const samp = this.wallSample(side, z, Math.max(0, yBase));
        // Rim rolls outward 6 m across the mesa top to seal the canyon ceiling cleanly
        const lipOut = isLip ? side * (0.25 + 6.5 * lipFrac * lipFrac) : 0;
        const lipUp = isLip ? 0.45 * Math.sin(lipFrac * Math.PI * 0.7) : 0;
        const x = samp.x + lipOut;
        const y = yBase + lipUp;

        position[idx * 3] = x;
        position[idx * 3 + 1] = y;
        position[idx * 3 + 2] = z;
        uv[idx * 2] = z * 0.25;
        uv[idx * 2 + 1] = y * 0.25;
        strata[idx] = samp.strata;
        fin[idx] = isLip ? 0 : samp.fin;
        carveArr[idx] = samp.carve;
        sky[idx] = isLip ? 1.0 : this.skyFactor(x, y, z);
      }
    }

    // Build indices (consistent inward-facing winding for both west and east walls)
    const index = new Uint32Array(cols * totalRows * 6);
    let ptr = 0;
    for (let j = 0; j < totalRows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = j * (cols + 1) + i;
        const b = a + 1;
        const c = a + cols + 1;
        const d = c + 1;
        if (side < 0) {
          index[ptr++] = a; index[ptr++] = c; index[ptr++] = b;
          index[ptr++] = b; index[ptr++] = c; index[ptr++] = d;
        } else {
          index[ptr++] = a; index[ptr++] = b; index[ptr++] = c;
          index[ptr++] = b; index[ptr++] = d; index[ptr++] = c;
        }
      }
    }

    // Compute smooth area-weighted vertex normals
    computeNormals(position, index, normal);

    // Compute local crevice AO from height curvature + floor proximity + sky factor
    const stride = cols + 1;
    for (let j = 0; j <= totalRows; j++) {
      for (let i = 0; i <= cols; i++) {
        const idx = j * stride + i;
        const c0 = carveArr[idx];
        const cl = carveArr[j * stride + Math.max(0, i - 2)];
        const cr = carveArr[j * stride + Math.min(cols, i + 2)];
        const cd = carveArr[Math.max(0, j - 2) * stride + i];
        const cu = carveArr[Math.min(totalRows, j + 2) * stride + i];
        const avg = (cl + cr + cd + cu) * 0.25;
        // Positive diff = vertex sits deeper inside a carved concave hollow than neighbors
        const cavity = clamp((c0 - avg) * 4.5, -0.35, 0.65);
        const y = position[idx * 3 + 1];
        const floorCrease = smoothstep(-0.3, 0.9, y);
        const rawAo = clamp(0.88 - cavity * 0.72 + fin[idx] * 0.12, 0.24, 1.0);
        ao[idx] = rawAo * lerp(0.58, 1.0, floorCrease);
      }
    }

    return { side, columns: cols, rows: totalRows, position, normal, uv, strata, sky, ao, fin, index };
  }

  /** Build high-density floor mesh spanning dry sand, cobble sandbar, and submerged stream bed. */
  buildFloor(res: DioramaResolution, mounds: readonly SedimentMound[] = []): FloorMeshData {
    const cols = res.along;
    const rows = res.across;
    const count = (cols + 1) * (rows + 1);

    const position = new Float32Array(count * 3);
    const normal = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    const sky = new Float32Array(count);
    const ao = new Float32Array(count);
    const wet = new Float32Array(count);

    for (let i = 0; i <= cols; i++) {
      const z = (i / cols) * this.length;
      const cx = this.centerX(z);
      // Extend floor 0.85 m past the narrowest wall base so it tucks cleanly under both cliffs
      const span = this.floorHalfWidth(z) + 1.15;
      const wz = this.streamZone(z);

      for (let j = 0; j <= rows; j++) {
        const v = (j / rows) * 2 - 1; // -1 west .. +1 east
        const x = cx + v * span;
        const y = this.floorYWithMounds(x, z, mounds);

        const idx = i * (rows + 1) + j;

        position[idx * 3] = x;
        position[idx * 3 + 1] = y;
        position[idx * 3 + 2] = z;
        uv[idx * 2] = x * 0.6;
        uv[idx * 2 + 1] = z * 0.6;
        sky[idx] = this.skyFactor(x, y, z);
        // Darken crease right where sand meets the overhanging canyon wall bases
        const wallDist = 1.0 - Math.abs(v);
        ao[idx] = lerp(0.42, 1.0, smoothstep(0.0, 0.34, wallDist));
        wet[idx] = clamp(wz * smoothstep(0.36, -0.04, y - this.waterY), 0, 1);
      }
    }

    const index = new Uint32Array(cols * rows * 6);
    let ptr = 0;
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        const a = i * (rows + 1) + j;
        const b = a + 1;
        const c = a + rows + 1;
        const d = c + 1;
        // (+Z) x (+X) = +Y upward-facing normals
        index[ptr++] = a; index[ptr++] = c; index[ptr++] = b;
        index[ptr++] = b; index[ptr++] = c; index[ptr++] = d;
      }
    }

    computeNormals(position, index, normal);
    return { columns: cols, rows, position, normal, uv, sky, ao, wet, index };
  }

  /** Build curved end-cap rock walls at z=0 and z=length so the grotto feels sealed at both ends. */
  buildEndWall(atFar: boolean): { position: Float32Array; normal: Float32Array; uv: Float32Array; strata: Float32Array; sky: Float32Array; ao: Float32Array; fin: Float32Array; index: Uint32Array } {
    const z0 = atFar ? this.length - 0.3 : 0.3;
    const cx = this.centerX(z0);
    const cols = 36;
    const rows = 44;
    const count = (cols + 1) * (rows + 1);
    const position = new Float32Array(count * 3);
    const normal = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    const strata = new Float32Array(count);
    const sky = new Float32Array(count);
    const ao = new Float32Array(count);
    const fin = new Float32Array(count);

    for (let j = 0; j <= rows; j++) {
      const ty = j / rows;
      const y = -1.2 + (this.height + 1.4) * ty;
      const halfSpan = this.floorHalfWidth(z0) + 3.2;
      for (let i = 0; i <= cols; i++) {
        const tx = (i / cols) * 2 - 1;
        const x = cx + tx * halfSpan;
        const warp = fbm2(x * 0.25, y * 0.16, this.seeds[8] + (atFar ? 19 : 0), 3);
        const ridge = ridged2(x * 0.5, y * 0.22, this.seeds[9], 3);
        const curve = (atFar ? 1 : -1) * (1.2 * (1 - tx * tx) + (0.5 - ridge) * 0.65);
        const z = z0 + curve;
        const idx = j * (cols + 1) + i;
        position[idx * 3] = x;
        position[idx * 3 + 1] = y;
        position[idx * 3 + 2] = z;
        uv[idx * 2] = x * 0.25;
        uv[idx * 2 + 1] = y * 0.25;
        strata[idx] = y + 1.1 * warp;
        sky[idx] = clamp(0.12 + 0.72 * Math.pow(ty, 1.4), 0.08, 0.9);
        ao[idx] = lerp(0.55, 0.95, ty);
        fin[idx] = clamp(ridge, 0, 1);
      }
    }

    const index = new Uint32Array(cols * rows * 6);
    let ptr = 0;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = j * (cols + 1) + i;
        const b = a + 1;
        const c = a + cols + 1;
        const d = c + 1;
        if (atFar) {
          index[ptr++] = a; index[ptr++] = c; index[ptr++] = b;
          index[ptr++] = b; index[ptr++] = c; index[ptr++] = d;
        } else {
          index[ptr++] = a; index[ptr++] = b; index[ptr++] = c;
          index[ptr++] = b; index[ptr++] = d; index[ptr++] = c;
        }
      }
    }
    computeNormals(position, index, normal);
    return { position, normal, uv, strata, sky, ao, fin, index };
  }
}

function computeNormals(pos: Float32Array, idx: Uint32Array, out: Float32Array): void {
  out.fill(0);
  for (let t = 0; t < idx.length; t += 3) {
    const ia = idx[t] * 3;
    const ib = idx[t + 1] * 3;
    const ic = idx[t + 2] * 3;
    const abx = pos[ib] - pos[ia];
    const aby = pos[ib + 1] - pos[ia + 1];
    const abz = pos[ib + 2] - pos[ia + 2];
    const acx = pos[ic] - pos[ia];
    const acy = pos[ic + 1] - pos[ia + 1];
    const acz = pos[ic + 2] - pos[ia + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    out[ia] += nx; out[ia + 1] += ny; out[ia + 2] += nz;
    out[ib] += nx; out[ib + 1] += ny; out[ib + 2] += nz;
    out[ic] += nx; out[ic + 1] += ny; out[ic + 2] += nz;
  }
  for (let i = 0; i < out.length; i += 3) {
    const len = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1;
    out[i] /= len;
    out[i + 1] /= len;
    out[i + 2] /= len;
  }
}
