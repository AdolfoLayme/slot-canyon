import { describe, expect, it } from 'vitest';
import { Canyon, skyView } from './generator';
import { fbm2, mulberry32, noise2 } from './noise';

const RES = { alongPerMetre: 1.5, upPerMetre: 2 };

function checksum(a: Float32Array): number {
  let h = 0;
  for (let i = 0; i < a.length; i++) h = (Math.imul(h, 31) + Math.round(a[i] * 1000)) | 0;
  return h;
}

describe('noise', () => {
  it('is deterministic for a seed and changes with it', () => {
    const a = mulberry32(5), b = mulberry32(5), c = mulberry32(6);
    const sa = [a(), a(), a()];
    expect(sa).toEqual([b(), b(), b()]);
    expect(sa).not.toEqual([c(), c(), c()]);
    expect(noise2(3.3, 1.7, 9)).toBe(noise2(3.3, 1.7, 9));
    expect(noise2(3.3, 1.7, 9)).not.toBe(noise2(3.3, 1.7, 10));
  });
  it('stays in a bounded range', () => {
    for (let i = 0; i < 2000; i++) {
      const v = fbm2(i * 0.173, i * 0.311, 4);
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
    }
  });
});

describe('canyon generator', () => {
  const canyon = new Canyon({ seed: 42 });
  const walls = canyon.buildWalls(RES);

  it('rebuilds identical geometry from the same seed', () => {
    const again = new Canyon({ seed: 42 }).buildWalls(RES);
    expect(checksum(again[0].position)).toBe(checksum(walls[0].position));
    expect(checksum(again[1].sky)).toBe(checksum(walls[1].sky));
  });

  it('produces a different canyon for a different seed', () => {
    const other = new Canyon({ seed: 43 }).buildWalls(RES);
    expect(checksum(other[0].position)).not.toBe(checksum(walls[0].position));
  });

  it('never lets the two walls touch, and keeps the floor walkable', () => {
    for (let z = 0; z <= canyon.length; z += 0.5) {
      for (let y = -0.5; y <= canyon.height; y += 0.25) {
        const b = canyon.bounds(z, y);
        expect(b.right - b.left).toBeGreaterThan(0.34);
        if (y > canyon.floorY(z) && y < canyon.floorY(z) + 2.1) expect(b.right - b.left).toBeGreaterThan(0.95);
      }
    }
  });

  it('is a slot: a narrow crack above a wider belly', () => {
    let crack = 0, belly = 0, n = 0;
    for (let z = 0; z < canyon.length - 6; z += 1) {
      const top = canyon.bounds(z, canyon.height), mid = canyon.bounds(z, canyon.height * 0.4);
      crack += top.right - top.left; belly += mid.right - mid.left; n++;
      expect(top.right - top.left).toBeLessThan(2.6);
    }
    expect(crack / n).toBeLessThan((belly / n) * 0.6);
    expect(canyon.height / (belly / n)).toBeGreaterThan(5);
  });

  it('carves scallops that meet in sharp ridges', () => {
    // A ridge is a crest where the slope across the wall flips abruptly.
    let ridges = 0;
    for (let z = 4; z < canyon.length - 4; z += 2) {
      for (let y = 2; y < canyon.height - 4; y += 0.05) {
        const a = canyon.scallop(-1, z, y - 0.05), b = canyon.scallop(-1, z, y), c = canyon.scallop(-1, z, y + 0.05);
        if (b > a && b > c && (b - a) / 0.05 > 0.35 && (b - c) / 0.05 > 0.35) ridges++;
      }
    }
    expect(ridges).toBeGreaterThan(60);
  });

  it('opens into narrows with a stream channel near the end', () => {
    const z = canyon.wetStart + 24;
    const floor = canyon.bounds(z, canyon.floorY(z) + 0.6);
    expect(floor.right - floor.left).toBeGreaterThan(2.4);
    let under = 0, over = 0;
    for (let u = 0.05; u < 0.95; u += 0.02) (canyon.floorAt(z, u) < canyon.waterY ? under++ : over++);
    expect(under).toBeGreaterThan(4);
    expect(over).toBeGreaterThan(4);
    expect(canyon.wet(canyon.wetStart - 1)).toBe(0);
    // The dry slot floor stays above the water.
    for (let zz = canyon.wetStart - 20; zz < canyon.wetStart; zz += 1) for (let u = 0; u <= 1; u += 0.1) expect(canyon.floorAt(zz, u)).toBeGreaterThan(canyon.waterY);
  });

  it('carves overhangs, but not everywhere', () => {
    let over = 0, steep = 0, n = 0;
    for (let z = 2; z < canyon.length - 2; z += 1) {
      for (let y = 1; y < canyon.height - 1; y += 0.5) {
        for (const side of [-1, 1] as const) {
          const lean = canyon.lean(side, z, y);
          if (lean > Math.tan((15 * Math.PI) / 180)) over++;
          if (lean > Math.tan((35 * Math.PI) / 180)) steep++;
          n++;
        }
      }
    }
    expect(over / n).toBeGreaterThan(0.08);
    expect(over / n).toBeLessThan(0.6);
    expect(steep).toBeGreaterThan(0);
  });

  it('cuts erosion grooves that follow the strata, in patches', () => {
    // Where flutes are cut, depth repeats on a bedding period of about 0.8 m;
    // most of the wall stays smooth.
    const ranges: number[] = [];
    let fluted = 0;
    for (let z = 5; z < 95; z += 1) {
      const depths: number[] = [];
      for (let y = 4; y < 14; y += 0.05) depths.push(canyon.groove(1, z, y).depth);
      const max = Math.max(...depths), min = Math.min(...depths);
      ranges.push(max - min);
      if (max - min > 0.03) {
        let crossings = 0;
        const mean = (max + min) / 2;
        for (let i = 1; i < depths.length; i++) if ((depths[i - 1] - mean) * (depths[i] - mean) < 0) crossings++;
        if (crossings > 10) fluted++;
      }
    }
    expect(fluted).toBeGreaterThan(3);
    ranges.sort((a, b) => a - b);
    expect(ranges[Math.floor(ranges.length / 2)]).toBeLessThan(0.06);
  });

  it('emits consistent, finite wall buffers that close over the rim', () => {
    for (const w of walls) {
      expect(w.position.length).toBe(w.columns * w.rows * 3);
      expect(w.index.length).toBe((w.columns - 1) * (w.rows - 1) * 6);
      expect(w.position.every(Number.isFinite)).toBe(true);
      expect(Math.max(...w.index)).toBeLessThan(w.columns * w.rows);
      // Last row is rim rock outside the slot.
      const last = (w.columns >> 1) * w.rows + w.rows - 1;
      const x = w.position[last * 3], z = w.position[last * 3 + 2];
      const rim = canyon.bounds(z, canyon.height);
      if (w.side < 0) expect(x).toBeLessThan(rim.left - 5);
      else expect(x).toBeGreaterThan(rim.right + 5);
    }
  });

  it('sees more sky higher up the walls', () => {
    const w = walls[0];
    let low = 0, high = 0;
    for (let i = 0; i < w.columns; i++) {
      low += w.sky[i * w.rows + 4];
      high += w.sky[i * w.rows + Math.round(w.rows * 0.7)];
    }
    expect(high).toBeGreaterThan(low * 3);
  });

  it('computes a full sky dome for an open point', () => {
    const ys = [0, 1, 2], l = [-100, -100, -100], r = [100, 100, 100];
    expect(skyView(0, 0, 0, ys, l, r, 3)).toBeGreaterThan(0.98);
    expect(skyView(0, 0, 0, ys, [-0.1, -0.1, -0.1], [0.1, 0.1, 0.1], 3)).toBeLessThan(0.1);
  });

  it('lets a high sun reach the floor through the crack, and a low one not', () => {
    const noon: [number, number, number] = [0, Math.sin(1.33), Math.cos(1.33)];
    const low: [number, number, number] = [0.94, Math.sin(0.2), 0.1];
    expect(canyon.beamSpots(noon, 1).length).toBeGreaterThan(0);
    expect(canyon.beamSpots(low, 1).length).toBe(0);
  });

  it('builds a walk path that stays between the walls', () => {
    const path = canyon.path(2);
    expect(path.length).toBeGreaterThan(40);
    for (const [x, y, z] of path) {
      const b = canyon.bounds(z, y);
      expect(x).toBeGreaterThan(b.left + 0.3);
      expect(x).toBeLessThan(b.right - 0.3);
    }
  });
});

describe('options', () => {
  it('treats an undefined seed as the default canyon', () => {
    expect(new Canyon({ seed: undefined }).seed).toBe(new Canyon().seed);
  });
});
