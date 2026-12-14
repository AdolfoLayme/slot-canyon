import { describe, expect, it } from 'vitest';
import { defaultQuality, pixelRatioFor, QUALITY } from './quality';

describe('quality presets', () => {
  it('scale every cost up from low to high', () => {
    const order = [QUALITY.low, QUALITY.medium, QUALITY.high];
    for (let i = 1; i < order.length; i++) {
      expect(order[i].volumeSteps).toBeGreaterThan(order[i - 1].volumeSteps);
      expect(order[i].dust).toBeGreaterThan(order[i - 1].dust);
      expect(order[i].beamSand).toBeGreaterThan(order[i - 1].beamSand);
      expect(order[i].shadow[1]).toBeGreaterThan(order[i - 1].shadow[1]);
      expect(order[i].maxPixelRatio).toBeGreaterThanOrEqual(order[i - 1].maxPixelRatio);
    }
  });
  it('caps the pixel ratio per preset', () => {
    expect(pixelRatioFor('low', 3)).toBe(1);
    expect(pixelRatioFor('high', 3)).toBe(2);
    expect(pixelRatioFor('medium', 1)).toBe(1);
  });
  it('starts phones on low', () => {
    expect(defaultQuality(390, 3, true)).toBe('low');
    expect(defaultQuality(1440, 1, false)).toBe('medium');
  });
});
