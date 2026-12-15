import { describe, expect, it } from 'vitest';
import { Canyon } from './generator';
import { coarseWall, denseWall } from './dense';

describe('dense wall patches', () => {
  const canyon = new Canyon({ seed: 3, length: 30 });
  const [left] = canyon.buildWalls({ alongPerMetre: 2, upPerMetre: 2 });

  it('passes exactly through the coarse vertices', () => {
    const coarse = coarseWall(left);
    const dense = denseWall(left, 0, left.columns - 1, 4, 3);
    const nr = (left.rows - 1) * 3 + 1;
    for (const [c, r] of [[0, 0], [5, 10], [left.columns - 1, left.rows - 1]]) {
      const d = (c * 4 * nr + r * 3) * 3, k = (c * left.rows + r) * 3;
      expect(dense.position[d]).toBeCloseTo(coarse.position[k], 4);
      expect(dense.position[d + 1]).toBeCloseTo(coarse.position[k + 1], 4);
    }
  });

  it('multiplies triangles by the subdivision factors', () => {
    const dense = denseWall(left, 0, 10, 6, 5);
    expect(dense.index.length / 3).toBe(10 * 6 * (left.rows - 1) * 5 * 2);
    expect(dense.normal.every(Number.isFinite)).toBe(true);
  });

  it('keeps wall normals facing into the slot', () => {
    const dense = denseWall(left, 4, 8, 2, 2);
    let inward = 0, total = 0;
    for (let k = 0; k < dense.normal.length / 3; k++) {
      const y = dense.position[k * 3 + 1];
      if (y < 1 || y > canyon.height - 1) continue;
      total++;
      if (dense.normal[k * 3] > -0.2) inward++;
    }
    expect(inward / total).toBeGreaterThan(0.9);
  });
});

describe('patch skirts', () => {
  const canyon = new Canyon({ seed: 3, length: 30 });
  const [left] = canyon.buildWalls({ alongPerMetre: 2, upPerMetre: 2 });
  it('adds two hidden edge strips behind the surface', async () => {
    const { addSkirts } = await import('./dense');
    const p = denseWall(left, 2, 6, 2, 2);
    const rows = (left.rows - 1) * 2 + 1;
    const s = addSkirts(p, rows, 0.15);
    expect(s.position.length).toBe(p.position.length + rows * 2 * 3);
    expect(s.index.length).toBe(p.index.length + (rows - 1) * 24);
    const k = p.position.length / 3;
    const dx = s.position[k * 3] - p.position[0], dy = s.position[k * 3 + 1] - p.position[1], dz = s.position[k * 3 + 2] - p.position[2];
    expect(Math.hypot(dx, dy, dz)).toBeCloseTo(0.15, 4);
  });
});
