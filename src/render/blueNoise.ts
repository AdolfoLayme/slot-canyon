// Void-and-cluster blue noise (Ulichney 1993), generated once at start-up.
// Used to jitter ray-march start points so the noise left after temporal
// accumulation has no low-frequency blotches.

export function blueNoiseRanks(size = 64, sigma = 1.5, seed = 7): Uint16Array {
  const n = size * size;
  // Toroidal Gaussian kernel.
  const kernel = new Float32Array(n);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = Math.min(x, size - x), dy = Math.min(y, size - y);
    kernel[y * size + x] = Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
  }
  const energy = new Float32Array(n);
  const on = new Uint8Array(n);
  const splat = (i: number, s: number) => {
    const px = i % size, py = (i / size) | 0;
    for (let y = 0; y < size; y++) {
      const ry = ((y - py + size) % size) * size, row = y * size;
      for (let x = 0; x < size; x++) energy[row + x] += s * kernel[ry + ((x - px + size) % size)];
    }
  };
  let s = seed >>> 0;
  const rand = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const tightest = () => { let b = -1, v = -Infinity; for (let i = 0; i < n; i++) if (on[i] && energy[i] > v) { v = energy[i]; b = i; } return b; };
  const voidest = () => { let b = -1, v = Infinity; for (let i = 0; i < n; i++) if (!on[i] && energy[i] < v) { v = energy[i]; b = i; } return b; };

  // Initial pattern: 10 % random points, relaxed until the tightest cluster is the largest void.
  const initial = Math.floor(n * 0.1);
  let placed = 0;
  while (placed < initial) { const i = Math.floor(rand() * n); if (!on[i]) { on[i] = 1; splat(i, 1); placed++; } }
  for (let guard = 0; guard < n; guard++) {
    const c = tightest(); on[c] = 0; splat(c, -1);
    const v = voidest();
    if (v === c) { on[c] = 1; splat(c, 1); break; }
    on[v] = 1; splat(v, 1);
  }
  const ranks = new Uint16Array(n);
  const proto = on.slice(), protoEnergy = energy.slice();
  // Phase 1: peel clusters off the initial pattern.
  for (let r = initial - 1; r >= 0; r--) { const c = tightest(); on[c] = 0; splat(c, -1); ranks[c] = r; }
  on.set(proto); energy.set(protoEnergy);
  // Phases 2 and 3: fill the largest voids.
  for (let r = initial; r < n; r++) { const v = voidest(); on[v] = 1; splat(v, 1); ranks[v] = r; }
  return ranks;
}
