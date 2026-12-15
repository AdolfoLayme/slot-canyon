// Shared light model: the same numbers drive the offline bake and the live renderer.
import { sunAt, type SunState } from '../sun';

export type RGB = [number, number, number];

/** Direct sun irradiance at full strength, in the renderer's relative units. */
export const SUN_IRRADIANCE = 7.5;

export interface LightState {
  sun: SunState;
  /** Direct sunlight irradiance on a surface facing the sun. */
  sunIrr: RGB;
  skyZenith: RGB;
  skyHorizon: RGB;
  /** 0 at night, 1 in full daylight. */
  day: number;
}

const mixRGB = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const smooth = (e0: number, e1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

export function lightAt(hour: number): LightState {
  const sun = sunAt(hour);
  const day = smooth(-0.02, 0.4, Math.sin(sun.elevation));
  const k = SUN_IRRADIANCE * sun.intensity;
  const sunIrr: RGB = [sun.color[0] * k, sun.color[1] * k, sun.color[2] * k];
  // Clear desert sky: deep blue at the zenith, paler and warmer near the horizon.
  const gain = 0.12 + 0.55 * day;
  const zenith = mixRGB([0.11, 0.13, 0.3], [0.16, 0.34, 0.95], day).map(v => v * gain) as RGB;
  const horizon = mixRGB([1.0, 0.52, 0.3], [0.7, 0.82, 1.0], day).map(v => v * gain) as RGB;
  return { sun, sunIrr, skyZenith: zenith, skyHorizon: horizon, day };
}

/** Sky radiance seen along a unit direction (sun disc excluded; it is the direct term). */
export function skyRadiance(d: RGB, L: LightState): RGB {
  const h = Math.min(1, Math.max(0, d[1]));
  const t = Math.pow(h, 0.42);
  const base = mixRGB(L.skyHorizon, L.skyZenith, t);
  const s = L.sun.direction;
  const mu = Math.max(0, d[0] * s[0] + d[1] * s[1] + d[2] * s[2]);
  const glow = (0.03 * Math.pow(mu, 6) + 0.12 * Math.pow(mu, 80)) * L.sun.intensity;
  return [base[0] + L.sun.color[0] * glow, base[1] + L.sun.color[1] * glow, base[2] + L.sun.color[2] * glow];
}

export const SKY_GLSL = /* glsl */ `
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uSunTint;     // sun colour, unscaled
uniform float uSunStrength; // sun intensity 0..1
vec3 skyRadiance(vec3 d, vec3 sunDir) {
  float h = clamp(d.y, 0.0, 1.0);
  vec3 c = mix(uSkyHorizon, uSkyZenith, pow(h, 0.42));
  float mu = max(dot(d, sunDir), 0.0);
  c += uSunTint * (0.03 * pow(mu, 6.0) + 0.12 * pow(mu, 80.0)) * uSunStrength;
  return c;
}
`;

// Navajo sandstone bedding colours (linear albedo), cycled along the strata coordinate.
// Pinks, salmon, ochre and a few dark purple-red seams, as seen in Upper Antelope.
const BANDS: { at: number; c: RGB }[] = [
  { at: 0.0, c: [0.517, 0.313, 0.242] },
  { at: 0.16, c: [0.600, 0.398, 0.307] },
  { at: 0.3, c: [0.680, 0.530, 0.410] },
  { at: 0.4, c: [0.620, 0.412, 0.319] },
  { at: 0.52, c: [0.476, 0.264, 0.204] },
  { at: 0.64, c: [0.565, 0.368, 0.285] },
  { at: 0.74, c: [0.342, 0.179, 0.139] },
  { at: 0.82, c: [0.542, 0.343, 0.266] },
  { at: 0.92, c: [0.652, 0.469, 0.362] },
  { at: 1.0, c: [0.517, 0.313, 0.242] },
];
export const STRATA_PERIOD = 6.5;

export function strataAlbedo(s: number): RGB {
  const f = ((s / STRATA_PERIOD) % 1 + 1) % 1;
  for (let i = 1; i < BANDS.length; i++) {
    if (f <= BANDS[i].at) {
      const a = BANDS[i - 1], b = BANDS[i];
      const k = (f - a.at) / (b.at - a.at);
      return mixRGB(a.c, b.c, k * k * (3 - 2 * k));
    }
  }
  return BANDS[0].c;
}

export const STRATA_GLSL = /* glsl */ `
vec3 strataAlbedo(float s) {
  float f = fract(s / ${STRATA_PERIOD.toFixed(3)});
  vec3 c = vec3(${BANDS[0].c.join(', ')});
${BANDS.slice(1).map((b, i) => `  c = mix(c, vec3(${b.c.join(', ')}), smoothstep(${BANDS[i].at.toFixed(3)}, ${b.at.toFixed(3)}, f));`).join('\n')}
  return c;
}
`;

/** Albedo of the sand floor (linear). */
export const SAND_ALBEDO: RGB = [0.55, 0.38, 0.26];

export type { SunState };
