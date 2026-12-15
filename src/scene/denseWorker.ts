// Builds dense wall and floor patches off the main thread.
import { addSkirts, denseFloor, denseWall, type DensePatch } from '../canyon/dense';
import type { FloorGeometry, WallGeometry } from '../canyon/generator';

export interface InitMessage { type: 'init'; walls: WallGeometry[]; floor: FloorGeometry; floorCols: number; floorRows: number }
export interface BuildMessage { type: 'build'; id: number; surface: 0 | 1 | 2; c0: number; c1: number; fa: number; fb: number }
export interface BuiltMessage { id: number; patch: DensePatch }

let walls: WallGeometry[] = [];
let floor: FloorGeometry | null = null;
let floorCols = 0, floorRows = 0;

export function buildPatch(msg: BuildMessage, w: WallGeometry[], f: FloorGeometry, fc: number, fr: number): DensePatch {
  if (msg.surface < 2) {
    const wall = w[msg.surface];
    return addSkirts(denseWall(wall, msg.c0, msg.c1, msg.fa, msg.fb), (wall.rows - 1) * msg.fb + 1, 0.2);
  }
  return addSkirts(denseFloor(f, fc, fr, msg.c0, msg.c1, msg.fa, msg.fb), (fr - 1) * msg.fb + 1, 0.2);
}

self.onmessage = (e: MessageEvent<InitMessage | BuildMessage>) => {
  const msg = e.data;
  if (msg.type === 'init') { walls = msg.walls; floor = msg.floor; floorCols = msg.floorCols; floorRows = msg.floorRows; return; }
  const patch = buildPatch(msg, walls, floor!, floorCols, floorRows);
  const transfer = [patch.position, patch.normal, patch.grid, patch.strata, patch.sky, patch.groove, patch.index].map(a => a.buffer);
  (self as unknown as Worker).postMessage({ id: msg.id, patch } satisfies BuiltMessage, transfer);
};
