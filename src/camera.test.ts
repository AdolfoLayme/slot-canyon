import { describe, expect, it } from 'vitest';
import { SlotDiorama } from './canyon/diorama';
import { buildPresets } from './camera';

describe('camera presets', () => {
  it('places every preset cleanly inside the canyon walls and above floor/water', () => {
    const d = new SlotDiorama();
    const presets = buildPresets(d);
    expect(presets).toHaveLength(4);
    for (const p of presets) {
      const [x, y, z] = p.pos;
      const west = d.wallSample(-1, z, y).x;
      const east = d.wallSample(1, z, y).x;
      expect(x).toBeGreaterThan(west + 0.2);
      expect(x).toBeLessThan(east - 0.2);
      expect(y).toBeGreaterThan(Math.max(d.floorY(x, z), d.waterY) + 0.25);
    }
  });
});
