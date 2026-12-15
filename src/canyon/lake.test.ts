import { describe, expect, it } from 'vitest';
import { Canyon } from './generator';
import { Lake, gridNormals, sampleGrid, skyVisibility, sunVisibility } from './lake';

const canyon = new Canyon();
const lake = new Lake(canyon);
const grid = lake.buildGrid(1.2);

describe('lake', () => {
  it('meets the canyon floor at the mouth', () => {
    const z = canyon.length;
    expect(Math.abs(lake.heightAt(lake.mouthX, z) - canyon.floorY(z))).toBeLessThan(0.15);
  });

  it('has a dry beach that runs down into the water', () => {
    const L = canyon.length;
    expect(lake.heightAt(lake.mouthX, L + 4)).toBeGreaterThan(lake.waterY);
    expect(lake.heightAt(lake.mouthX, lake.shoreZ + 6)).toBeLessThan(lake.waterY);
    // Deep water far out.
    expect(lake.heightAt(lake.mouthX, lake.shoreZ + 150)).toBeLessThan(lake.waterY - 15);
  });

  it('frames the mouth with cliffs as tall as the canyon', () => {
    const z = canyon.length + 2;
    expect(lake.heightAt(lake.mouthX - 25, z)).toBeGreaterThan(canyon.height - 2);
    expect(lake.heightAt(lake.mouthX + 25, z)).toBeGreaterThan(canyon.height - 2);
  });

  it('is enclosed by high ground far from the mouth', () => {
    expect(lake.heightAt(lake.mouthX - 300, canyon.length + 200)).toBeGreaterThan(lake.waterY + 20);
    expect(lake.heightAt(lake.mouthX, canyon.length + 420)).toBeGreaterThan(lake.waterY + 20);
  });

  it('walks out of the slot onto the beach without leaving the ground', () => {
    const pts = lake.walk(canyon.walkEnd + 1);
    expect(pts.length).toBeGreaterThan(15);
    const last = pts[pts.length - 1];
    expect(last[2]).toBeGreaterThan(canyon.length + 5);
    expect(lake.heightAt(last[0], last[2])).toBeGreaterThan(lake.waterY);
    for (let i = 1; i < pts.length; i++) expect(Math.abs(pts[i][1] - pts[i - 1][1])).toBeLessThan(0.5);
  });

  it('builds a grid that is fine near the mouth and samples back its heights', () => {
    const { xs, zs } = grid;
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
    for (let i = 1; i < zs.length; i++) expect(zs[i]).toBeGreaterThan(zs[i - 1]);
    const i = Math.floor(xs.length / 2), j = 5;
    expect(sampleGrid(grid, xs[i], zs[j])).toBeCloseTo(grid.heights[j * xs.length + i], 4);
    expect(sampleGrid(grid, lake.maxX + 10, zs[j])).toBe(-Infinity);
  });

  it('shades the beach in sun at noon and the cove floor in shade at dawn', () => {
    const n = gridNormals(grid);
    const noon = sunVisibility(lake, grid, n, [0, 0.96, 0.27]);
    const dawn = sunVisibility(lake, grid, n, [0.98, 0.08, 0.15]);
    const k = grid.xs.findIndex(x => x >= lake.mouthX) + grid.zs.findIndex(z => z >= canyon.length + 6) * grid.xs.length;
    expect(noon[k]).toBe(1);
    expect(dawn[k]).toBe(0);
    const sky = skyVisibility(lake, grid);
    expect(sky[k]).toBeGreaterThan(0.2);
    expect(sky[k]).toBeLessThan(1);
  });
});
