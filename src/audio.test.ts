import { describe, expect, it } from 'vitest';
import { CanyonAudio, slotImpulse } from './audio';

function fakeContext(sampleRate = 8000) {
  return {
    sampleRate,
    createBuffer(channels: number, length: number, rate: number) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { numberOfChannels: channels, length, sampleRate: rate, getChannelData: (c: number) => data[c] };
    },
  } as unknown as AudioContext;
}

describe('ambient audio', () => {
  it('creates no audio context until a deliberate start', () => {
    const audio = new CanyonAudio();
    audio.setWind(0.9);
    expect(audio.started).toBe(false);
    expect(audio.running).toBe(false);
  });
  it('builds a decaying stereo echo with early slap-backs', () => {
    const ir = slotImpulse(fakeContext(), 2);
    const left = ir.getChannelData(0), right = ir.getChannelData(1);
    const energy = (a: Float32Array, from: number, to: number) => { let e = 0; for (let i = from; i < to; i++) e += a[i] * a[i]; return e; };
    const n = left.length;
    expect(energy(left, 0, n / 4)).toBeGreaterThan(energy(left, (3 * n) / 4, n) * 20);
    expect(left[Math.floor(0.045 * 8000)]).not.toBe(right[Math.floor(0.045 * 8000)]);
  });
});
