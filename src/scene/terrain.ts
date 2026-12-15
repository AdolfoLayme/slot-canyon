import * as THREE from 'three';
import type { Canyon, FloorGeometry, WallGeometry } from '../canyon/generator';
import type { DensePatch } from '../canyon/dense';
import { BAKE_RES, FLOOR_RES } from '../light/bakeFormat';
import { buildPatch, exactWall, type BuildMessage, type BuiltMessage } from './denseWorker';
import type { ExactWall } from '../canyon/dense';
import DenseWorker from './denseWorker?worker&inline';

export const SUN_LAYER = 1;

/** Subdivision of the chunks around the camera. */
export interface TerrainDetail {
  /** Wall subdivision along / up, relative to the baked grid (4 x 5 per metre). */
  wall: [number, number];
  /** Floor subdivision along / across. */
  floor: [number, number];
  /** How many 8 m chunks on each side of the camera get the dense mesh. */
  radius: number;
}

const WALL_CHUNK = 32; // coarse columns per chunk: 8 m at 4 per metre
const FLOOR_CHUNK = 24; // 8 m at 3 per metre

function patchGeometry(p: DensePatch): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(p.normal, 3));
  g.setAttribute('aGrid', new THREE.BufferAttribute(p.grid, 2));
  g.setAttribute('aStrata', new THREE.BufferAttribute(p.strata, 1));
  g.setAttribute('aSky', new THREE.BufferAttribute(p.sky, 1));
  g.setAttribute('aGroove', new THREE.BufferAttribute(p.groove, 1));
  g.setIndex(new THREE.BufferAttribute(p.index, 1));
  g.computeBoundingSphere();
  if (g.boundingSphere) g.boundingSphere.radius += 0.2;
  return g;
}

interface Chunk {
  surface: 0 | 1 | 2;
  c0: number;
  c1: number;
  center: number;
  coarse: THREE.Mesh;
  dense: THREE.Mesh | null;
  denseKey: string;
  pending: boolean;
}

/**
 * Canyon surfaces cut into 8 m chunks. Every chunk has a coarse mesh on the
 * baked grid; the chunks near the camera are swapped for dense Catmull-Rom
 * patches built in a worker, which the GPU then displaces with scanned relief.
 */
export class Terrain {
  readonly group = new THREE.Group();
  readonly walls: WallGeometry[];
  readonly floor: FloorGeometry;
  private readonly floorCols: number;
  private readonly floorRows: number;
  private readonly chunks: Chunk[] = [];
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly waiting = new Map<number, { chunk: Chunk; key: string }>();
  private detail: TerrainDetail = { wall: [1, 1], floor: [1, 1], radius: 0 };
  private camZ = 0;
  private readonly exact: ExactWall;

  constructor(canyon: Canyon, wallMaterials: [THREE.Material, THREE.Material], floorMaterial: THREE.Material) {
    this.exact = exactWall(canyon);
    this.walls = canyon.buildWalls(BAKE_RES);
    this.floor = canyon.buildFloor(FLOOR_RES.alongPerMetre, FLOOR_RES.across);
    this.floorCols = Math.round(canyon.length * FLOOR_RES.alongPerMetre) + 1;
    this.floorRows = FLOOR_RES.across + 1;

    // Whole walls, seen only by the sun's camera, cast the canyon's shadow. They
    // are finer than the baked grid so the sharp lips drawn up close stay inside them.
    const casters = canyon.buildWalls({ alongPerMetre: 5, upPerMetre: 10 }, false);
    for (const [side, w] of casters.entries()) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(w.position, 3));
      g.setIndex(new THREE.BufferAttribute(w.index, 1));
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, wallMaterials[side]);
      m.layers.set(SUN_LAYER);
      m.frustumCulled = false;
      this.group.add(m);
    }

    const coarse = (surface: 0 | 1 | 2, c0: number, c1: number): DensePatch =>
      buildPatch({ type: 'build', id: 0, surface, c0, c1, fa: 1, fb: 1 }, this.walls, this.floor, this.floorCols, this.floorRows);
    this.walls.forEach((w, side) => {
      for (let c0 = 0; c0 < w.columns - 1; c0 += WALL_CHUNK) {
        const c1 = Math.min(c0 + WALL_CHUNK, w.columns - 1);
        this.addChunk(side as 0 | 1, c0, c1, coarse(side as 0 | 1, c0, c1), wallMaterials[side], (c0 + c1) / 2 / BAKE_RES.alongPerMetre);
      }
    });
    for (let c0 = 0; c0 < this.floorCols - 1; c0 += FLOOR_CHUNK) {
      const c1 = Math.min(c0 + FLOOR_CHUNK, this.floorCols - 1);
      this.addChunk(2, c0, c1, coarse(2, c0, c1), floorMaterial, (c0 + c1) / 2 / FLOOR_RES.alongPerMetre);
    }

    try {
      this.worker = new DenseWorker();
      this.worker.onmessage = (e: MessageEvent<BuiltMessage>) => this.receive(e.data);
      this.worker.onerror = () => { this.worker = null; };
      this.worker.postMessage({ type: 'init', walls: this.walls, floor: this.floor, floorCols: this.floorCols, floorRows: this.floorRows, canyon: { seed: canyon.seed, length: canyon.length, height: canyon.height } });
    } catch {
      this.worker = null;
    }
  }

  private addChunk(surface: 0 | 1 | 2, c0: number, c1: number, p: DensePatch, material: THREE.Material, center: number) {
    const coarse = new THREE.Mesh(patchGeometry(p), material);
    this.group.add(coarse);
    this.chunks.push({ surface, c0, c1, center, coarse, dense: null, denseKey: '', pending: false });
  }

  setDetail(detail: TerrainDetail) {
    this.detail = detail;
    this.update(this.camZ);
  }

  private keyFor(c: Chunk): string {
    const [a, b] = c.surface < 2 ? this.detail.wall : this.detail.floor;
    return a === 1 && b === 1 ? '' : `${a}x${b}`;
  }

  private wanted(c: Chunk): boolean {
    return Math.abs(c.center - this.camZ) < (this.detail.radius + 0.5) * 8;
  }

  /** Call every frame with the camera's position along the canyon. */
  update(camZ: number) {
    this.camZ = camZ;
    let request: Chunk | null = null;
    for (const c of this.chunks) {
      const key = this.keyFor(c);
      const want = this.wanted(c) && key !== '';
      if (!want && c.dense) {
        // Keep one chunk of slack so walking back and forth does not rebuild.
        if (Math.abs(c.center - camZ) > (this.detail.radius + 1.5) * 8 || c.denseKey !== key) this.dropDense(c);
      }
      if (want && c.denseKey !== key && !c.pending) {
        if (!request || Math.abs(c.center - camZ) < Math.abs(request.center - camZ)) request = c;
      }
      const showDense = !!c.dense && c.denseKey === key && this.wanted(c);
      if (c.dense) c.dense.visible = showDense;
      c.coarse.visible = !showDense;
    }
    if (request && this.waiting.size < 2) this.requestDense(request);
  }

  private requestDense(c: Chunk) {
    const key = this.keyFor(c);
    const [fa, fb] = c.surface < 2 ? this.detail.wall : this.detail.floor;
    const msg: BuildMessage = { type: 'build', id: this.nextId++, surface: c.surface, c0: c.c0, c1: c.c1, fa, fb };
    c.pending = true;
    if (this.worker) {
      this.waiting.set(msg.id, { chunk: c, key });
      this.worker.postMessage(msg);
    } else {
      this.waiting.set(msg.id, { chunk: c, key });
      this.receive({ id: msg.id, patch: buildPatch(msg, this.walls, this.floor, this.floorCols, this.floorRows, this.exact) });
    }
  }

  private receive({ id, patch }: BuiltMessage) {
    const job = this.waiting.get(id);
    this.waiting.delete(id);
    if (!job) return;
    const c = job.chunk;
    c.pending = false;
    if (job.key !== this.keyFor(c)) return;
    this.dropDense(c);
    c.dense = new THREE.Mesh(patchGeometry(patch), c.coarse.material);
    c.denseKey = job.key;
    c.dense.visible = false;
    this.group.add(c.dense);
    this.update(this.camZ);
  }

  private dropDense(c: Chunk) {
    if (!c.dense) return;
    this.group.remove(c.dense);
    c.dense.geometry.dispose();
    c.dense = null;
    c.denseKey = '';
  }

  /** The surface meshes the camera currently sees, dense or coarse. */
  visibleMeshes(): THREE.Mesh[] {
    return this.chunks.map(c => {
      const m = c.dense?.visible ? c.dense : c.coarse;
      m.userData.surface = c.surface;
      return m;
    });
  }

  /** True once every chunk the camera wants dense has arrived. */
  get settled(): boolean {
    return this.chunks.every(c => !(this.wanted(c) && this.keyFor(c) !== '') || c.denseKey === this.keyFor(c));
  }

  /** Triangles currently drawn (camera view, before frustum culling). */
  get triangles(): { total: number; near: number } {
    let total = 0, near = 0;
    for (const c of this.chunks) {
      const m = c.dense?.visible ? c.dense : c.coarse;
      const t = (m.geometry.index?.count ?? 0) / 3;
      total += t;
      if (Math.abs(c.center - this.camZ) < 16) near += t;
    }
    return { total, near };
  }
}
