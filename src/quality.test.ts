import { describe, expect, it } from 'vitest';
import { defaultQuality, QUALITY_CONFIGS } from './quality';

describe('quality tiers', () => {
  it('orders density monotonically from low to high', () => {
    expect(QUALITY_CONFIGS.low.density).toBeLessThan(QUALITY_CONFIGS.medium.density);
    expect(QUALITY_CONFIGS.medium.density).toBeLessThan(QUALITY_CONFIGS.high.density);
  });

  it('selects low on mobile and medium on desktop by default', () => {
    expect(defaultQuality(true)).toBe('low');
    expect(defaultQuality(false)).toBe('medium');
  });
});
