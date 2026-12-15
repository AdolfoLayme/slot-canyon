// Layout shared by the offline bake and the runtime loader.

/** Times of day baked; the renderer blends the two around the current hour. */
export const BAKE_HOURS = [6.6, 7.6, 8.8, 10.2, 11.6, 12.8, 14.0, 15.4, 16.8, 17.8, 18.6];
/** Coarse wall grid the bake and the far geometry share (columns and rows per metre). */
export const BAKE_RES = { alongPerMetre: 4, upPerMetre: 5 };
export const FLOOR_RES = { alongPerMetre: 3, across: 22 };
export const BAKE_RAYS = 256;
export const BOUNCES = 24;

// Irradiance is stored as log2 in 8 bits: 2^-14 .. 2^6, about 0.08 stop per step.
const LO = -14, HI = 6;
export function encodeLog(v: number): number {
  const l = Math.log2(Math.max(v, 2 ** LO));
  return Math.round(Math.min(1, Math.max(0, (l - LO) / (HI - LO))) * 255);
}
export function decodeLog(b: number): number {
  return b <= 0 ? 0 : 2 ** (LO + (b / 255) * (HI - LO));
}
export const DECODE_GLSL = /* glsl */ `
vec3 decodeBake(vec3 b) { return exp2(${LO.toFixed(1)} + b * ${(HI - LO).toFixed(1)}) * step(0.002, b); }
`;
