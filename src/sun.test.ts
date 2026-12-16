import { describe, expect, it } from 'vitest';
import { evaluateSun } from './sun';

describe('evaluateSun', () => {
  it('reaches highest elevation and strongest beam near midday', () => {
    const morning = evaluateSun(0.1);
    const noon = evaluateSun(0.48);
    const dusk = evaluateSun(0.92);
    expect(noon.dir[1]).toBeGreaterThan(morning.dir[1]);
    expect(noon.dir[1]).toBeGreaterThan(dusk.dir[1]);
    expect(noon.beamStrength).toBeGreaterThan(morning.beamStrength);
    expect(noon.beamStrength).toBeGreaterThan(dusk.beamStrength);
  });

  it('produces unit direction vectors across the day', () => {
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const s = evaluateSun(t);
      const len = Math.hypot(...s.dir);
      expect(len).toBeCloseTo(1, 4);
    }
  });
});
