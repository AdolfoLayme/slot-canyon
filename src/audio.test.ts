import { describe, expect, it } from 'vitest';
import { CanyonAudio } from './audio';

describe('CanyonAudio', () => {
  it('starts silent before any user click', () => {
    const a = new CanyonAudio();
    expect(a.isPlaying).toBe(false);
    a.dispose();
  });
});
