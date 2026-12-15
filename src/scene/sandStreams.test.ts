import { describe, expect, it } from 'vitest';
import { Canyon } from '../canyon/generator';
import { chooseSources, fallen, fallTime, MAX_STREAMS, TERMINAL } from './sandStreams';

describe('falling sand', () => {
  it('approaches terminal velocity and inverts cleanly', () => {
    const v = (fallen(10.01) - fallen(10)) / 0.01;
    expect(v).toBeCloseTo(TERMINAL, 2);
    for (const h of [0.5, 5, 28]) expect(fallen(fallTime(h))).toBeCloseTo(h, 4);
  });
  it('takes about eleven seconds to fall from the rim', () => {
    const t = fallTime(29);
    expect(t).toBeGreaterThan(10);
    expect(t).toBeLessThan(13);
  });
});

describe('stream sources', () => {
  const canyon = new Canyon();
  it('pours through the beams first, inside the slot', () => {
    const beams = [{ z: 50, x: 0 }];
    const s = chooseSources(canyon, beams, 40, MAX_STREAMS);
    expect(s).toHaveLength(MAX_STREAMS);
    expect(Math.abs(s[0].z - 50)).toBeLessThan(1);
    for (const src of s) {
      const b = canyon.bounds(src.z, src.y);
      expect(src.x).toBeGreaterThanOrEqual(b.left);
      expect(src.x).toBeLessThanOrEqual(b.right);
      expect(src.y).toBeGreaterThan(src.floor);
    }
  });
  it('follows the stream count', () => {
    expect(chooseSources(canyon, [], 40, 3)).toHaveLength(3);
    expect(chooseSources(canyon, [], 40, 0)).toHaveLength(0);
  });
});
