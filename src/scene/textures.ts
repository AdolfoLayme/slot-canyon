import * as THREE from 'three';

export type SetName = 'wallA' | 'wallB' | 'sand';
export interface PbrSet { diff: THREE.Texture; nor: THREE.Texture; arm: THREE.Texture; disp: THREE.Texture; scanned: boolean }

// Scanned CC0 maps live in src/assets/textures as <set>_<diff|nor|arm>.jpg
// (see README for sources). They are inlined into the single-file build.
const files = import.meta.glob('../assets/textures/*.jpg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

function urlFor(set: SetName, map: 'diff' | 'nor' | 'arm' | 'disp'): string | undefined {
  const key = Object.keys(files).find(k => k.endsWith(`/${set}_${map}.jpg`));
  return key ? files[key] : undefined;
}

function prepare(t: THREE.Texture, color: boolean, anisotropy: number): THREE.Texture {
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = anisotropy;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  return t;
}

/** Tileable gradient-free value noise on a periodic lattice. */
function periodicNoise(x: number, y: number, period: number, seed: number): number {
  const h = (ix: number, iy: number) => {
    let n = (((ix % period) + period) % period) * 374761393 + (((iy % period) + period) % period) * 668265263 + seed * 2147483647;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = h(ix, iy) + (h(ix + 1, iy) - h(ix, iy)) * u;
  const b = h(ix, iy + 1) + (h(ix + 1, iy + 1) - h(ix, iy + 1)) * u;
  return a + (b - a) * v;
}

/** Fallback used only when a scanned set is missing: noise-built sandstone/sand. */
function proceduralSet(set: SetName, anisotropy: number): PbrSet {
  const size = 512;
  const h = new Float32Array(size * size), tint = new Float32Array(size * size);
  const seed = set === 'sand' ? 91 : set === 'wallA' ? 17 : 53;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    let broad = 0, amp = 0.5;
    for (const p of [4, 8, 16]) { broad += (periodicNoise(u * p, v * p, p, seed + p) - 0.5) * amp; amp *= 0.5; }
    const grain = periodicNoise(u * 256, v * 256, 256, seed + 1) - 0.5;
    const grain2 = periodicNoise(u * 128, v * 128, 128, seed + 2) - 0.5;
    if (set === 'sand') {
      h[y * size + x] = broad * 0.4 + grain * 0.5 + grain2 * 0.3;
    } else {
      // Sanded sandstone: soft undulation, a fine grain, faint bedding lamination.
      const lam = Math.sin((v * 24 + broad * 1.5) * Math.PI * 2) * 0.06;
      h[y * size + x] = broad * 0.9 + grain * 0.18 + grain2 * 0.14 + lam;
    }
    tint[y * size + x] = broad + grain2 * 0.4;
  }
  const diff = new Uint8Array(size * size * 4), nor = new Uint8Array(size * size * 4), arm = new Uint8Array(size * size * 4);
  const base = set === 'sand' ? [208, 156, 116] : set === 'wallA' ? [214, 152, 112] : [200, 120, 82];
  const strength = set === 'sand' ? 5 : 3;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x;
    const l = 0.9 + tint[i] * 0.45;
    diff[i * 4] = Math.min(255, base[0] * l); diff[i * 4 + 1] = Math.min(255, base[1] * (l * 0.98)); diff[i * 4 + 2] = Math.min(255, base[2] * (l * 0.96)); diff[i * 4 + 3] = 255;
    const dx = h[y * size + ((x + 1) % size)] - h[y * size + ((x - 1 + size) % size)];
    const dy = h[((y + 1) % size) * size + x] - h[((y - 1 + size) % size) * size + x];
    const nx = -dx * strength, ny = -dy * strength, inv = 1 / Math.hypot(nx, ny, 1);
    nor[i * 4] = (nx * inv * 0.5 + 0.5) * 255; nor[i * 4 + 1] = (ny * inv * 0.5 + 0.5) * 255; nor[i * 4 + 2] = (inv * 0.5 + 0.5) * 255; nor[i * 4 + 3] = 255;
    arm[i * 4] = 255 * Math.min(1, 0.9 + h[i] * 0.25); arm[i * 4 + 1] = 255 * (0.86 - tint[i] * 0.1); arm[i * 4 + 2] = 0; arm[i * 4 + 3] = 255;
  }
  const mk = (d: Uint8Array, color: boolean) => { const t = new THREE.DataTexture(d, size, size); t.needsUpdate = true; return prepare(t, color, anisotropy); };
  return { diff: mk(diff, true), nor: mk(nor, false), arm: mk(arm, false), disp: flatDisp(anisotropy), scanned: false };
}

function flatDisp(anisotropy: number): THREE.Texture {
  const t = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
  t.needsUpdate = true;
  return prepare(t, false, anisotropy);
}

export function loadSet(set: SetName, anisotropy: number, manager: THREE.LoadingManager): PbrSet {
  const d = urlFor(set, 'diff'), n = urlFor(set, 'nor'), a = urlFor(set, 'arm');
  if (!d || !n || !a) return proceduralSet(set, anisotropy);
  const loader = new THREE.TextureLoader(manager);
  const disp = urlFor(set, 'disp');
  return {
    diff: prepare(loader.load(d), true, anisotropy),
    nor: prepare(loader.load(n), false, anisotropy),
    arm: prepare(loader.load(a), false, anisotropy),
    disp: disp ? prepare(loader.load(disp), false, 1) : flatDisp(1),
    scanned: true,
  };
}
