import { describe, expect, it } from 'vitest';
import { damp, easeInOutCubic } from './camera';

describe('camera easing', () => {
  it('eases in and out symmetrically between 0 and 1', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 6);
    expect(easeInOutCubic(0.1)).toBeLessThan(0.1);
    expect(easeInOutCubic(0.9)).toBeGreaterThan(0.9);
    expect(easeInOutCubic(0.25) + easeInOutCubic(0.75)).toBeCloseTo(1, 6);
  });
  it('damps the same amount regardless of frame rate', () => {
    let a = 0, b = 0;
    for (let i = 0; i < 60; i++) a = damp(a, 10, 5, 1 / 60);
    for (let i = 0; i < 30; i++) b = damp(b, 10, 5, 1 / 30);
    expect(a).toBeCloseTo(b, 6);
    expect(a).toBeLessThan(10);
    expect(a).toBeGreaterThan(9.9);
  });
});
