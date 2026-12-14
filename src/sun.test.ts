import { describe, expect, it } from 'vitest';
import { formatHour, hourFromSlider, sunAt } from './sun';

const deg = (r: number) => (r * 180) / Math.PI;

describe('sun model', () => {
  it('peaks high in the south at solar noon', () => {
    const noon = sunAt(12);
    expect(deg(noon.elevation)).toBeGreaterThan(70);
    expect(deg(noon.elevation)).toBeLessThan(80);
    expect(Math.abs(deg(noon.azimuth) - 180)).toBeLessThan(1);
    expect(noon.direction[2]).toBeGreaterThan(0); // south is +z
  });
  it('rises in the east and sets in the west', () => {
    const am = sunAt(7.5), pm = sunAt(16.5);
    expect(am.direction[0]).toBeGreaterThan(0.5);
    expect(pm.direction[0]).toBeLessThan(-0.5);
    expect(am.elevation).toBeGreaterThan(0);
    expect(Math.abs(am.elevation - pm.elevation)).toBeLessThan(0.01);
  });
  it('reddens and dims towards the horizon', () => {
    const noon = sunAt(12), dusk = sunAt(18.7);
    const warm = (c: number[]) => c[2] / c[0];
    expect(warm(dusk.color)).toBeLessThan(warm(noon.color) * 0.7);
    expect(dusk.intensity).toBeLessThan(noon.intensity);
    expect(Math.hypot(...noon.direction)).toBeCloseTo(1, 6);
  });
  it('maps the slider from morning to dusk and formats times', () => {
    expect(hourFromSlider(0)).toBeLessThan(7);
    expect(hourFromSlider(1)).toBeGreaterThan(18.5);
    expect(formatHour(12.5)).toBe('12:30');
    expect(formatHour(6.999)).toBe('7:00');
  });
});
