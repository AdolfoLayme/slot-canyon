import { describe, expect, it } from 'vitest';
import { blueNoiseRanks } from './blueNoise';

describe('blue noise', () => {
  const size = 32;
  const ranks = blueNoiseRanks(size);
  it('is a permutation of every rank', () => {
    expect(new Set(ranks).size).toBe(size * size);
    expect(Math.max(...ranks)).toBe(size * size - 1);
  });
  it('spreads the first tenth of points apart', () => {
    const pts: [number, number][] = [];
    ranks.forEach((r, i) => { if (r < size * size * 0.1) pts.push([i % size, Math.floor(i / size)]); });
    let minD = Infinity;
    for (let a = 0; a < pts.length; a++) for (let b = a + 1; b < pts.length; b++) {
      const dx = Math.min(Math.abs(pts[a][0] - pts[b][0]), size - Math.abs(pts[a][0] - pts[b][0]));
      const dy = Math.min(Math.abs(pts[a][1] - pts[b][1]), size - Math.abs(pts[a][1] - pts[b][1]));
      minD = Math.min(minD, Math.hypot(dx, dy));
    }
    // White noise would put some points next to each other.
    expect(minD).toBeGreaterThanOrEqual(2);
  });
});
