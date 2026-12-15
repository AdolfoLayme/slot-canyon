// Builds dense wall and floor patches off the main thread.
import { addSkirts, denseFloor, denseWall, type DensePatch, type ExactWall } from '../canyon/dense';
import { Canyon, type CanyonOptions, type FloorGeometry, type WallGeometry } from '../canyon/generator';

export interface InitMessage { type: 'init'; walls: WallGeometry[]; floor: FloorGeometry; floorCols: number; floorRows: number; canyon: CanyonOptions }
export interface BuildMessage { type: 'build'; id: number; surface: 0 | 1 | 2; c0: number; c1: number; fa: number; fb: number }
export interface BuiltMessage { id: number; patch: DensePatch }

let walls: WallGeometry[] = [];
let floor: FloorGeometry | null = null;
let floorCols = 0, floorRows = 0;
let exact: ExactWall | undefined;

export function exactWall(c: Canyon): ExactWall {
  return { x: (side, z, y) => c.wallX(side, z, y), length: c.length, height: c.height };
}

export function buildPatch(msg: BuildMessage, w: WallGeometry[], f: FloorGeometry, fc: number, fr: number, ex: ExactWall | undefined = exact): DensePatch {
  if (msg.surface < 2) {
    const wall = w[msg.surface];
    return addSkirts(denseWall(wall, msg.c0, msg.c1, msg.fa, msg.fb, ex), (wall.rows - 1) * msg.fb + 1, 0.2);
  }
  return addSkirts(denseFloor(f, fc, fr, msg.c0, msg.c1, msg.fa, msg.fb), (fr - 1) * msg.fb + 1, 0.2);
}

self.onmessage = (e: MessageEvent<InitMessage | BuildMessage>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    walls = msg.walls; floor = msg.floor; floorCols = msg.floorCols; floorRows = msg.floorRows;
    exact = exactWall(new Canyon(msg.canyon));
    return;
  }
  const patch = buildPatch(msg, walls, floor!, floorCols, floorRows);
  const transfer = [patch.position, patch.normal, patch.grid, patch.strata, patch.sky, patch.groove, patch.index].map(a => a.buffer);
  (self as unknown as Worker).postMessage({ id: msg.id, patch } satisfies BuiltMessage, transfer);
};
