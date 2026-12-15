// Procedural slot canyon. Pure TypeScript with no Three.js dependency, so it
// runs in tests and in a worker alike. World axes: +x east, +y up, +z south.
import { clamp, fbm2, lerp, mulberry32, noise2, smoothstep } from './noise';

export type Side = -1 | 1; // -1 = west wall, +1 = east wall

export interface CanyonOptions {
  seed?: number;
  /** Length along z in metres. */
  length?: number;
  /** Rim height above the floor datum in metres. */
  height?: number;
}

export interface WallGeometry {
  side: Side;
  columns: number;
  rows: number;
  position: Float32Array;
  uv: Float32Array;
  /** Bedding coordinate in metres (follows the cross-bedded strata). */
  strata: Float32Array;
  /** Cosine-weighted sky view factor seen from the vertex, 0..1. */
  sky: Float32Array;
  /** Erosion groove trough amount, 0..1 (1 = deepest part of a flute). */
  groove: Float32Array;
  index: Uint32Array;
  /** Rows that lie on the wall proper (the rest are the lip and rim rock). */
  wallRows: number;
  /** Height of the first row; rows are evenly spaced up to the rim. */
  bottom: number;
}

export interface FloorGeometry {
  position: Float32Array;
  uv: Float32Array;
  sky: Float32Array;
  index: Uint32Array;
}

export interface Resolution {
  /** Wall columns per metre along the canyon. */
  alongPerMetre: number;
  /** Wall rows per metre of height. */
  upPerMetre: number;
}

export const DEFAULT_OPTIONS: Required<CanyonOptions> = { seed: 20261214, length: 130, height: 30 };

// Half-width profile against normalised height t: a sandy V at the floor, a
// broad belly where flash floods scoured, and a thin crack at the rim.
// Antelope-like proportions: 30 m tall, 1-3 m wide.
const PROFILE_T = [-0.05, 0, 0.08, 0.3, 0.55, 0.78, 0.9, 0.97, 1.0];
const PROFILE_W = [0.55, 0.6, 0.85, 1.2, 1.05, 0.78, 0.52, 0.36, 0.33];

function profile(t: number): number {
  if (t <= PROFILE_T[0]) return PROFILE_W[0];
  for (let i = 1; i < PROFILE_T.length; i++) {
    if (t <= PROFILE_T[i]) {
      const k = (t - PROFILE_T[i - 1]) / (PROFILE_T[i] - PROFILE_T[i - 1]);
      const s = k * k * (3 - 2 * k);
      return lerp(PROFILE_W[i - 1], PROFILE_W[i], s);
    }
  }
  return PROFILE_W[PROFILE_W.length - 1];
}

export class Canyon {
  readonly seed: number;
  readonly length: number;
  readonly height: number;
  /** Walkable range of the camera path along z. */
  readonly walkStart: number;
  readonly walkEnd: number;
  /** Where the dry slot gives way to the narrows with a stream on its floor. */
  readonly wetStart: number;
  /** Surface of the stream in the narrows (one level, so it can mirror). */
  readonly waterY: number;
  private readonly s: number[];
  private readonly phase: number[];
  private readonly amp: number[];
  private readonly windows: number[];

  constructor(options: CanyonOptions = {}) {
    // Missing or undefined options fall back to the defaults.
    const o = { ...DEFAULT_OPTIONS };
    for (const [k, v] of Object.entries(options)) if (v !== undefined) (o as Record<string, number>)[k] = v;
    this.seed = o.seed >>> 0;
    this.length = o.length;
    this.height = o.height;
    this.walkStart = 8;
    this.walkEnd = this.length - 9;
    this.wetStart = this.length - 44;
    const rand = mulberry32(this.seed);
    this.s = Array.from({ length: 12 }, () => Math.floor(rand() * 1e6));
    this.phase = Array.from({ length: 8 }, () => rand() * Math.PI * 2);
    this.amp = [2.6 + rand() * 1.4, 0.9 + rand() * 0.8, 34 + rand() * 18, 13 + rand() * 7];
    this.windows = [0.17, 0.38, 0.57, 0.8].map(f => this.length * f + (rand() - 0.5) * 6);
    // Below the lowest point of the dry floor leading in, so the stream starts cleanly.
    let low = Infinity;
    for (let z = this.wetStart - 20; z <= this.wetStart + 10; z += 0.5) low = Math.min(low, this.dryFloorY(z));
    this.waterY = low - 0.24;
  }

  /** Meandering centre line of the floor. */
  centerX(z: number): number {
    const [a1, a2, w1, w2] = this.amp;
    const meander = a1 * Math.sin((z / w1) * Math.PI * 2 + this.phase[0]) + a2 * Math.sin((z / w2) * Math.PI * 2 + this.phase[1]);
    // The slot turns hard at its far end, so the narrows bend out of sight.
    const turn = smoothstep(this.length - 16, this.length, z);
    return meander + 5.5 * turn * turn;
  }

  private dryFloorY(z: number): number {
    return 0.45 * fbm2(z * 0.028, 0.37, this.s[0], 3) + 0.006 * z;
  }

  /** 0 in the dry slot, 1 in the narrows where a stream runs over the floor. */
  wet(z: number): number {
    return smoothstep(this.wetStart, this.wetStart + 10, z);
  }

  /** Sand floor height under the centre line (the bank, in the narrows). */
  floorY(z: number): number {
    return lerp(this.dryFloorY(z), this.waterY + 0.14, this.wet(z));
  }

  /**
   * Floor height across the slot, u = 0 at the west wall and 1 at the east
   * wall. In the narrows a meandering channel holds the stream and a bank of
   * sand and cobbles runs along the inside of each bend.
   */
  floorAt(z: number, u: number): number {
    const edge = Math.abs(u - 0.5) * 2;
    const bank = 0.42 * Math.pow(edge, 3.2) + 0.05 * fbm2(z * 0.7, u * 4, this.s[10], 2);
    const dry = this.floorY(z) + bank - 0.12;
    const w = this.wet(z);
    if (w <= 0) return dry;
    const uc = this.channelU(z);
    const half = 0.4 + 0.08 * fbm2(z * 0.09, 1.7, this.s[10] + 3, 2);
    const k = clamp(Math.abs(u - uc) / half, 0, 1);
    const depth = (0.32 + 0.22 * (0.5 + 0.5 * fbm2(z * 0.06, 4.1, this.s[10] + 5, 2))) * (1 - k * k) * (1 - k * k);
    const sandBank = this.waterY + 0.04 + 0.16 * smoothstep(0.85, 1.6, Math.abs(u - uc) / half) + 0.04 * fbm2(z * 0.5, u * 6, this.s[10] + 9, 2);
    const wetFloor = Math.min(sandBank, this.waterY + 0.03 - depth + 0.08 * (1 - k)) + 0.22 * Math.pow(edge, 3);
    return lerp(dry, wetFloor, w);
  }

  /** x extent of the floor mesh (u = 0 and u = 1) at z. */
  floorBounds(z: number): { left: number; right: number } {
    // Reach under the foot of both walls, recesses included, so no gap opens
    // between sand and rock.
    const fy = this.floorY(z);
    let left = Infinity, right = -Infinity;
    for (let y = fy - 0.2; y <= fy + 0.9; y += 0.1) {
      const b = this.bounds(z, y);
      left = Math.min(left, b.left); right = Math.max(right, b.right);
    }
    return { left: left - 0.3, right: right + 0.3 };
  }

  /** Centre of the stream channel across the floor (0..1). */
  channelU(z: number): number {
    return 0.5 + 0.17 * Math.sin(z * 0.11 + this.phase[6]) + 0.05 * fbm2(z * 0.05, 8.3, this.s[11], 2);
  }

  /** Places where the slot runs nearly plumb under a wider crack: beam windows. */
  beamWindow(z: number, y = this.height * 0.6): number {
    // The noon sun leans south, so a straight shaft drifts along +z as it climbs.
    const lean = Math.tan((14 * Math.PI) / 180);
    let w = 0;
    for (const c of this.windows) w = Math.max(w, Math.exp(-(((z - lean * y - c) / 3.2) ** 2)));
    return w;
  }

  /** Lateral lean of the slot with height: this twist is what makes overhangs. */
  shift(z: number, y: number): number {
    const t = clamp(y / this.height, -0.05, 1);
    const drift = (0.3 + 0.8 * t) * fbm2(z * 0.03 + 3.1, t * 1.35, this.s[1], 3) * 1.6;
    const helix = 0.3 * t * Math.sin(z * 0.19 + t * 4.4 + this.phase[2]);
    // Flood-carved lobes: the slot snakes sideways as it rises, so each wall
    // bulges over the other in turn. This is what reads as overlapping waves.
    const env = smoothstep(0.03, 0.2, t) * (1 - smoothstep(0.9, 1, t));
    const warp = fbm2(z * 0.045, y * 0.06, this.s[2], 2) * 2.6;
    const lobes = 1.05 * env * Math.sin(y * 0.78 + z * 0.16 + this.phase[3] + warp)
      + 0.4 * env * Math.sin(y * 1.9 - z * 0.23 + warp * 1.7);
    const win = this.beamWindow(z, y);
    // Inside a window the slot stays plumb above the floor spot the beam lands on.
    const plumb = this.centerX(z - Math.tan((14 * Math.PI) / 180) * Math.max(y, 0)) - this.centerX(z);
    return (drift + helix + lobes) * (1 - 0.88 * win) + plumb * win;
  }

  /** Half-width of the slot before small-scale erosion grooves. */
  halfWidth(z: number, y: number): number {
    const t = clamp(y / this.height, -0.05, 1);
    let w = profile(t) * (0.74 + 0.52 * (0.5 + 0.5 * fbm2(z * 0.045, t * 1.6, this.s[3], 3)));
    // Scoured alcoves at mid height.
    const pocket = Math.max(0, fbm2(z * 0.085, y * 0.1, this.s[4], 3) - 0.1) * 1.3;
    w += pocket * Math.exp(-(((t - 0.42) / 0.3) ** 2));
    // The crack pinches and opens along the canyon.
    const crack = 0.6 + 1.0 * (0.5 + 0.5 * noise2(z * 0.11, 2.3, this.s[5]));
    w = lerp(w, w * crack, smoothstep(0.78, 0.97, t));
    w += 0.35 * this.beamWindow(z, y) * smoothstep(0.6, 0.95, t);
    // The narrows: a wider floor for the stream and a crack that lets in more sky.
    const wz = this.wet(z);
    w += wz * (1.5 * (1 - smoothstep(0.05, 0.45, t)) + 0.35 * smoothstep(0.75, 0.97, t));
    // The far end pinches shut behind the last bend.
    w *= 1 - 0.55 * smoothstep(this.length - 5, this.length, z);
    return Math.max(w, this.minWidth(t));
  }

  private minWidth(t: number): number {
    return t < 0.08 ? 0.5 : lerp(0.5, 0.17, smoothstep(0.08, 0.95, t));
  }

  /**
   * Flood-scooped relief: concave scallops that meet in sharp, curving ridges,
   * the knife edges that give Antelope-type slots their look. Returns how far
   * (metres) the rock stands out into the slot.
   */
  scallop(side: Side, z: number, y: number): number {
    const t = clamp(y / this.height, 0, 1);
    const env = smoothstep(0.012, 0.08, t) * (1 - smoothstep(0.86, 0.97, t));
    if (env <= 0) return 0;
    // Some stretches are deeply sculpted, others sweep smoother between ridges.
    const zone = smoothstep(-0.35, 0.35, fbm2(z * 0.03, 5.3 + side * 0.4, this.s[11], 2));
    // The ridges swirl: they climb and dip along the canyon and curl around the lobes.
    const sweep = 3.2 * fbm2(z * 0.04, y * 0.025, this.s[2] + 11, 2) + 1.6 * Math.sin(z * 0.15 + this.phase[5])
      + 0.7 * Math.sin(z * 0.37 + y * 0.18 + side) + 0.9 * this.shift(z, y);
    const period = 3.4 + 1.2 * fbm2(z * 0.02, 2.2, this.s[9], 2);
    const p1 = lipProfile((y + sweep + side * 0.4) / period);
    const u2 = (y + 0.9 * fbm2(z * 0.12, y * 0.1, this.s[9] + 4, 2) + 0.6 * Math.sin(z * 0.33 + this.phase[7]) - side * 0.3) / 0.95;
    const p2 = lipProfile(u2);
    const a1 = 0.35 + 0.95 * zone, a2 = 0.05 + 0.12 * zone;
    const out = env * (a1 * (p1 - 0.42) + a2 * (p2 - 0.42));
    // Lips jut less at head height, so there is always room to walk.
    return out > 0 ? out * (0.55 + 0.45 * smoothstep(this.floorY(z) + 1.2, this.floorY(z) + 2.8, y)) : out;
  }

  /** Bedding coordinate: height warped by cross-bedding and soft folds. */
  strata(z: number, y: number): number {
    const sets = 0.9 * fbm2(z * 0.022, y * 0.03, this.s[6], 3);
    const dip = 0.35 * Math.sin(z * 0.061 + this.phase[4]) * smoothstep(-2, 10, y);
    return y + sets * 2.2 + dip;
  }

  /** Erosion flute depth (metres) and trough amount (0..1) for one wall. */
  groove(side: Side, z: number, y: number, str = this.strata(z, y)): { depth: number; trough: number } {
    const seed = side < 0 ? this.s[7] : this.s[8];
    const warp = 1.4 * fbm2(z * 0.06, y * 0.07, seed, 2);
    const main = 0.5 + 0.5 * Math.sin((str / 0.82) * Math.PI * 2 + warp);
    const fine = 0.5 + 0.5 * Math.sin((str / 0.29) * Math.PI * 2 + warp * 2.1);
    // Flutes come in patches: most of the wall is smooth, flowing rock.
    const patch = 0.5 + 0.5 * fbm2(z * 0.045, y * 0.04, seed + 7, 2);
    const amount = 0.01 + 0.07 * smoothstep(0.5, 0.85, patch);
    const trough = main * main;
    // Only the main flutes go into geometry; the fine ones are shaded, not modelled,
    // so the mesh never undersamples them into moire.
    const depth = amount * Math.pow(main, 1.6);
    return { depth, trough: clamp(trough * 0.8 + fine * 0.2, 0, 1) };
  }

  /** x position of a wall surface at (z, y), grooves included. */
  wallX(side: Side, z: number, y: number): number {
    const t = clamp(y / this.height, -0.05, 1);
    const hw = Math.max(this.halfWidth(z, y) - this.scallop(side, z, y), this.minWidth(t));
    return this.centerX(z) + this.shift(z, y) + side * (hw + this.groove(side, z, y).depth);
  }

  bounds(z: number, y: number): { left: number; right: number } {
    return { left: this.wallX(-1, z, y), right: this.wallX(1, z, y) };
  }

  /**
   * Inward lean of a wall in rise-over-run. Positive values mean the wall
   * overhangs the slot (it moves towards the opposite wall as it rises).
   */
  lean(side: Side, z: number, y: number, dy = 0.25): number {
    const a = this.wallX(side, z, y - dy), b = this.wallX(side, z, y + dy);
    return (-side * (b - a)) / (2 * dy);
  }

  /** Eye-level path through the canyon, as [x, y, z] triples every `step` metres. */
  path(step = 1, eye = 1.6): number[][] {
    const raw: number[][] = [];
    for (let z = this.walkStart; z <= this.walkEnd + 1e-6; z += step) {
      const w = this.wet(z);
      let y = this.floorY(z) + eye;
      const b = this.bounds(z, y);
      let x = (b.left + b.right) / 2;
      if (w > 0) {
        // In the narrows, keep to the bank beside the stream (wading where it swaps sides).
        const uc = this.channelU(z);
        const u = clamp(uc < 0.5 ? uc + 0.4 : uc - 0.4, 0.22, 0.78);
        const fb = this.floorBounds(z);
        x = lerp(x, lerp(fb.left, fb.right, u), w);
        y = lerp(y, Math.max(this.floorAt(z, u), this.waterY) + eye, w);
      }
      raw.push([x, y, z]);
    }
    // Light smoothing so the walk does not jitter with every groove.
    return raw.map((p, i) => {
      let sx = 0, sy = 0, n = 0;
      for (let k = -3; k <= 3; k++) {
        const q = raw[clamp(i + k, 0, raw.length - 1)];
        sx += q[0]; sy += q[1];
        n++;
      }
      const y = lerp(p[1], sy / n, this.wet(p[2]));
      const b = this.bounds(p[2], y);
      return [clamp(sx / n, b.left + 0.35, b.right - 0.35), y, p[2]];
    });
  }

  /**
   * Can sunlight travelling along -sunDir reach this point? Marches towards
   * the sun and fails as soon as the ray leaves the slot below the rim.
   */
  sunReaches(x: number, y: number, z: number, sunDir: [number, number, number]): boolean {
    const [dx, dy, dz] = sunDir;
    if (dy <= 0.02) return false;
    const step = 0.2;
    let px = x, py = y, pz = z;
    while (py < this.height + 0.05) {
      px += dx * step; py += dy * step; pz += dz * step;
      if (pz < 0 || pz > this.length) return false;
      const b = this.bounds(pz, Math.min(py, this.height));
      if (px <= b.left || px >= b.right) return false;
    }
    return true;
  }

  /** Floor locations (z ranges) where a sunbeam lands for a given sun direction. */
  beamSpots(sunDir: [number, number, number], step = 0.5): { z: number; x: number; start: number; end: number }[] {
    const spots: { z: number; x: number; start: number; end: number }[] = [];
    let open: { start: number; xs: number[] } | null = null;
    for (let z = this.walkStart; z <= this.walkEnd; z += step) {
      const y = this.floorY(z) + 0.1;
      const b = this.bounds(z, y + 0.5);
      let hitX: number | null = null;
      for (let k = 1; k < 8; k++) {
        const x = lerp(b.left, b.right, k / 8);
        if (this.sunReaches(x, y, z, sunDir)) { hitX = x; break; }
      }
      if (hitX !== null) {
        if (!open) open = { start: z, xs: [] };
        open.xs.push(hitX);
      } else if (open) {
        spots.push({ start: open.start, end: z - step, z: (open.start + z - step) / 2, x: open.xs[Math.floor(open.xs.length / 2)] });
        open = null;
      }
    }
    if (open) spots.push({ start: open.start, end: this.walkEnd, z: (open.start + this.walkEnd) / 2, x: open.xs[Math.floor(open.xs.length / 2)] });
    return spots;
  }

  /**
   * Both walls as height-field sheets, each continuing over a rounded lip into
   * a strip of rim rock so the slot is closed to sunlight except at the crack.
   */
  buildWalls(res: Resolution = { alongPerMetre: 4, upPerMetre: 6 }, withSky = true): [WallGeometry, WallGeometry] {
    const bottom = -0.9;
    const cols = Math.max(8, Math.round(this.length * res.alongPerMetre)) + 1;
    const wallRows = Math.max(8, Math.round((this.height - bottom) * res.upPerMetre)) + 1;
    const lipRows = 8, capRows = 6;
    const lipRadius = 1.1, capWidth = 9;
    const rows = wallRows + lipRows + capRows;
    const out: WallGeometry[] = [];
    const ys = new Float64Array(wallRows);
    for (let j = 0; j < wallRows; j++) ys[j] = lerp(bottom, this.height, j / (wallRows - 1));
    const colL = new Float64Array(wallRows), colR = new Float64Array(wallRows);
    const strCol = new Float64Array(wallRows), troughL = new Float64Array(wallRows), troughR = new Float64Array(wallRows);

    const sides: Side[] = [-1, 1];
    const data = sides.map(side => ({
      side,
      position: new Float32Array(cols * rows * 3),
      uv: new Float32Array(cols * rows * 2),
      strata: new Float32Array(cols * rows),
      sky: new Float32Array(cols * rows),
      groove: new Float32Array(cols * rows),
    }));

    for (let i = 0; i < cols; i++) {
      const z = (i / (cols - 1)) * this.length;
      const cx = this.centerX(z);
      for (let j = 0; j < wallRows; j++) {
        const y = ys[j];
        const sh = this.shift(z, y), hw = this.halfWidth(z, y), str = this.strata(z, y);
        const gl = this.groove(-1, z, y, str), gr = this.groove(1, z, y, str);
        const mw = this.minWidth(clamp(y / this.height, -0.05, 1));
        colL[j] = cx + sh - (Math.max(hw - this.scallop(-1, z, y), mw) + gl.depth);
        colR[j] = cx + sh + (Math.max(hw - this.scallop(1, z, y), mw) + gr.depth);
        strCol[j] = str; troughL[j] = gl.trough; troughR[j] = gr.trough;
      }
      for (const d of data) {
        const side = d.side;
        const col = side < 0 ? colL : colR;
        let arc = 0;
        for (let j = 0; j < rows; j++) {
          const v = i * rows + j;
          let x: number, y: number, str: number, sky: number, trough: number;
          if (j < wallRows) {
            x = col[j]; y = ys[j];
            str = strCol[j];
            trough = side < 0 ? troughL[j] : troughR[j];
            sky = withSky ? skyView(x, y, j, ys, colL, colR, wallRows) : 1;
            if (j > 0) arc += Math.hypot(x - col[j - 1], y - ys[j - 1]);
          } else if (j < wallRows + lipRows) {
            const a = ((j - wallRows + 1) / lipRows) * (Math.PI / 2);
            const top = col[wallRows - 1];
            x = top + side * lipRadius * (1 - Math.cos(a));
            y = this.height + lipRadius * Math.sin(a);
            str = strCol[wallRows - 1] + lipRadius * Math.sin(a);
            trough = 0; sky = 1;
            arc += (lipRadius * Math.PI) / 2 / lipRows;
          } else {
            const k = (j - wallRows - lipRows + 1) / capRows;
            const top = col[wallRows - 1] + side * lipRadius;
            x = top + side * capWidth * k;
            y = this.height + lipRadius + 0.6 * k * fbm2(z * 0.08, k * 3, this.s[9], 2);
            str = strCol[wallRows - 1] + lipRadius;
            trough = 0; sky = 1;
            arc += capWidth / capRows;
          }
          d.position[v * 3] = x; d.position[v * 3 + 1] = y; d.position[v * 3 + 2] = z;
          d.uv[v * 2] = z; d.uv[v * 2 + 1] = arc + bottom;
          d.strata[v] = str; d.sky[v] = sky; d.groove[v] = trough;
        }
      }
    }

    for (const d of data) {
      const index = new Uint32Array((cols - 1) * (rows - 1) * 6);
      let n = 0;
      for (let i = 0; i < cols - 1; i++) {
        for (let j = 0; j < rows - 1; j++) {
          const a = i * rows + j, b = (i + 1) * rows + j, c = i * rows + j + 1, e = (i + 1) * rows + j + 1;
          // Winding chosen so normals face into the slot (and up on the rim).
          if (d.side > 0) { index[n++] = a; index[n++] = b; index[n++] = c; index[n++] = c; index[n++] = b; index[n++] = e; }
          else { index[n++] = a; index[n++] = c; index[n++] = b; index[n++] = c; index[n++] = e; index[n++] = b; }
        }
      }
      out.push({ ...d, columns: cols, rows, index, wallRows, bottom });
    }
    return out as [WallGeometry, WallGeometry];
  }

  /** Sand floor spanning wall to wall, banked up where it meets the rock. */
  buildFloor(alongPerMetre = 3, across = 24): FloorGeometry {
    const cols = Math.round(this.length * alongPerMetre) + 1;
    const rows = across + 1;
    const position = new Float32Array(cols * rows * 3);
    const uv = new Float32Array(cols * rows * 2);
    const sky = new Float32Array(cols * rows);
    const ys = new Float64Array(40), colL = new Float64Array(40), colR = new Float64Array(40);
    for (let i = 0; i < cols; i++) {
      const z = (i / (cols - 1)) * this.length;
      const fy = this.floorY(z);
      const { left, right } = this.floorBounds(z);
      for (let j = 0; j < 40; j++) {
        ys[j] = lerp(fy, this.height, j / 39);
        const bb = this.bounds(z, ys[j]);
        colL[j] = bb.left; colR[j] = bb.right;
      }
      for (let k = 0; k < rows; k++) {
        const u = k / (rows - 1);
        const x = lerp(left, right, u);
        const v = i * rows + k;
        position[v * 3] = x;
        position[v * 3 + 1] = this.floorAt(z, u);
        position[v * 3 + 2] = z;
        uv[v * 2] = x; uv[v * 2 + 1] = z;
        sky[v] = skyView(clamp(x, colL[0] + 0.01, colR[0] - 0.01), fy, 0, ys, colL, colR, 40);
      }
    }
    const index = new Uint32Array((cols - 1) * (rows - 1) * 6);
    let n = 0;
    for (let i = 0; i < cols - 1; i++) {
      for (let k = 0; k < rows - 1; k++) {
        const a = i * rows + k, b = (i + 1) * rows + k, c = i * rows + k + 1, e = (i + 1) * rows + k + 1;
        index[n++] = a; index[n++] = b; index[n++] = c; index[n++] = c; index[n++] = b; index[n++] = e;
      }
    }
    return { position, uv, sky, index };
  }

  /** Samples of both walls on a grid, used by the GPU to keep dust inside the slot. */
  boundsTable(zCount: number, yCount: number, yMax = this.height): Float32Array {
    const out = new Float32Array(zCount * yCount * 4);
    for (let j = 0; j < yCount; j++) {
      const y = (j / (yCount - 1)) * yMax;
      for (let i = 0; i < zCount; i++) {
        const z = (i / (zCount - 1)) * this.length;
        const b = this.bounds(z, y);
        const o = (j * zCount + i) * 4;
        out[o] = b.left; out[o + 1] = b.right; out[o + 2] = this.floorY(z); out[o + 3] = 1;
      }
    }
    return out;
  }
}

/**
 * Cosine-weighted sky view factor of a point inside one cross-section, from
 * the angular window between the most obstructing points of either wall above.
 */
export function skyView(x: number, y: number, fromRow: number, ys: ArrayLike<number>, colL: ArrayLike<number>, colR: ArrayLike<number>, rows: number): number {
  let a = 0, b = Math.PI; // a: lowest unobstructed angle from +x, b: highest
  for (let j = fromRow + 1; j < rows; j++) {
    const dy = ys[j] - y;
    if (dy <= 1e-4) continue;
    const ar = Math.atan2(dy, colR[j] - x);
    const al = Math.atan2(dy, colL[j] - x);
    if (ar > a) a = ar;
    if (al < b) b = al;
  }
  if (b <= a) return 0;
  return clamp((Math.cos(a) - Math.cos(b)) / 2, 0, 1);
}

/**
 * One flood-carved scoop per unit: from a sharp lip (1) the rock recedes upward
 * in a long concave sweep (facing the light from the crack), then juts out
 * again in a short, steep undercut to the next lip.
 */
export function lipProfile(u: number): number {
  const f = u - Math.floor(u);
  const cut = 0.8;
  if (f < cut) return Math.pow(1 - f / cut, 1.7);
  const k = (f - cut) / (1 - cut);
  return Math.pow(k * k * (3 - 2 * k), 0.8);
}
