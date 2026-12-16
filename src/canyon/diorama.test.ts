import { describe, expect, it } from 'vitest';
import { QUALITY_RES, SlotDiorama } from './diorama';

describe('SlotDiorama procedural geometry', () => {
  it('is deterministic for the same seed', () => {
    const a = new SlotDiorama({ seed: 12345 });
    const b = new SlotDiorama({ seed: 12345 });
    const wa = a.buildWall(-1, QUALITY_RES.low);
    const wb = b.buildWall(-1, QUALITY_RES.low);
    expect(wa.position).toEqual(wb.position);
    expect(wa.ao).toEqual(wb.ao);
  });

  it('keeps west and east walls separated across the entire chamber', () => {
    const d = new SlotDiorama();
    for (let z = 1; z <= d.length - 1; z += 0.5) {
      for (let y = 0; y <= d.height; y += 1.0) {
        const w = d.wallSample(-1, z, y).x;
        const e = d.wallSample(1, z, y).x;
        expect(e - w).toBeGreaterThan(0.5);
      }
    }
  });

  it('creates a dry sandy cathedral in front and a turquoise cave stream in the grotto', () => {
    const d = new SlotDiorama();
    const dryY = d.floorY(d.centerX(d.beamZ), d.beamZ);
    expect(dryY).toBeGreaterThan(d.waterY + 0.1);

    const streamY = d.floorY(d.centerX(19.5) - 0.3, 19.5);
    expect(streamY).toBeLessThan(d.waterY - 0.25);

    const rightBarY = d.floorY(d.centerX(19.5) + d.floorHalfWidth(19.5) * 0.78, 19.5);
    expect(rightBarY).toBeGreaterThan(streamY + 0.25);
  });

  it('produces valid unit normals and bounded AO/sky values', () => {
    const d = new SlotDiorama();
    const wall = d.buildWall(1, QUALITY_RES.low);
    for (let i = 0; i < wall.normal.length; i += 3) {
      const len = Math.hypot(wall.normal[i], wall.normal[i + 1], wall.normal[i + 2]);
      expect(len).toBeGreaterThan(0.98);
      expect(len).toBeLessThan(1.02);
    }
    for (let i = 0; i < wall.ao.length; i++) {
      expect(wall.ao[i]).toBeGreaterThanOrEqual(0.2);
      expect(wall.ao[i]).toBeLessThanOrEqual(1.0);
      expect(wall.sky[i]).toBeGreaterThanOrEqual(0.0);
      expect(wall.sky[i]).toBeLessThanOrEqual(1.0);
    }
  });

  it('banks sand gently upward around boulder sediment mounds', () => {
    const d = new SlotDiorama();
    const base = d.buildFloor(QUALITY_RES.low);
    const mz = 19.0;
    const mx = d.centerX(mz) + 0.6;
    const banked = d.buildFloor(QUALITY_RES.low, [{ x: mx, z: mz, rx: 0.55, rz: 0.55, height: 0.06 }]);

    let maxDelta = 0;
    let farChanged = false;
    for (let i = 0; i < base.position.length; i += 3) {
      const dy = banked.position[i + 1] - base.position[i + 1];
      if (dy > maxDelta) maxDelta = dy;
      const dist = Math.hypot(base.position[i] - mx, base.position[i + 2] - mz);
      if (dist > 3.0 && Math.abs(dy) > 1e-6) farChanged = true;
    }
    expect(maxDelta).toBeGreaterThan(0.025);
    expect(maxDelta).toBeLessThanOrEqual(0.07);
    expect(farChanged).toBe(false);
  });
});
