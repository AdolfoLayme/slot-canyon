import { describe, expect, it } from 'vitest';
import { bakeBlend } from './bake';
import { decodeLog, encodeLog, BAKE_HOURS } from './bakeFormat';
import { lightAt, skyRadiance, strataAlbedo } from './model';
import meta from '../assets/bake/bake.json';
import { Canyon } from '../canyon/generator';

describe('light bake', () => {
  it('round-trips irradiance within a tenth of a stop', () => {
    for (const v of [0.001, 0.05, 0.7, 3, 20]) {
      expect(Math.abs(Math.log2(decodeLog(encodeLog(v)) / v))).toBeLessThan(0.05);
    }
  });
  it('blends between the two baked hours around the current one', () => {
    const b = bakeBlend(12.2);
    expect(BAKE_HOURS[b.k0]).toBeLessThanOrEqual(12.2);
    expect(BAKE_HOURS[b.k1]).toBeGreaterThanOrEqual(12.2);
    expect(b.t).toBeGreaterThan(0);
    expect(bakeBlend(3)).toEqual({ k0: 0, k1: 0, t: 0 });
  });
  it('was baked for the default canyon', () => {
    const c = new Canyon();
    expect(meta.seed).toBe(c.seed);
    expect(meta.length).toBe(c.length);
    expect(meta.hours).toEqual(BAKE_HOURS);
  });
  it('uses a brighter, bluer sky at noon than at dusk', () => {
    const up: [number, number, number] = [0, 1, 0];
    const noon = skyRadiance(up, lightAt(12)), dusk = skyRadiance(up, lightAt(18.5));
    expect(noon[2]).toBeGreaterThan(dusk[2]);
    expect(noon[2]).toBeGreaterThan(noon[0]);
  });
  it('keeps sandstone albedo physically plausible and warm', () => {
    for (let s = 0; s < 20; s += 0.37) {
      const a = strataAlbedo(s);
      expect(Math.max(...a)).toBeLessThan(0.85);
      expect(a[0]).toBeGreaterThan(a[2]);
    }
  });
});
