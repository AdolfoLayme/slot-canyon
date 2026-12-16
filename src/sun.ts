// Physical sun elevation, color temperature, sky colors, and Antelope bounce light
// driven by a continuous time-of-day parameter t in [0, 1] (08:00 -> 17:30).
import { clamp, lerp, smoothstep } from './canyon/noise';

export interface SunState {
  hour: number;
  label: string;
  clock: string;
  dir: [number, number, number];
  sunColor: [number, number, number];
  sunStrength: number;
  skyZenith: [number, number, number];
  skyHorizon: [number, number, number];
  bounceColor: [number, number, number];
  shadowTint: [number, number, number];
  beamStrength: number;
}

export function evaluateSun(tRaw: number): SunState {
  const t = clamp(tRaw, 0, 1);
  const hour = lerp(8.2, 17.4, t);
  const hh = Math.floor(hour);
  const mm = Math.floor((hour - hh) * 60);
  const clock = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;

  // Sun sweeps across the narrow sky crack: highest & straightest around t = 0.48 (~12:35)
  const noonDist = Math.abs(t - 0.48) / 0.48;
  const noonness = clamp(1 - noonDist, 0, 1);
  const elevDeg = lerp(34, 81, Math.pow(noonness, 0.72));
  const elev = (elevDeg * Math.PI) / 180;
  // Slight east-to-west angle across the slot so beams visibly sweep across the sand & ledges
  const azim = lerp(-0.55, 0.58, t);
  const cosE = Math.cos(elev);
  const dx = Math.sin(azim) * cosE * 0.75;
  const dy = Math.sin(elev);
  const dz = -Math.cos(azim) * cosE * 0.55;
  const len = Math.hypot(dx, dy, dz) || 1;
  const dir: [number, number, number] = [dx / len, dy / len, dz / len];

  // Warmth rises in morning/late afternoon; crisp golden-white at midday
  const warm = 1 - smoothstep(0.15, 0.85, noonness);
  const sunColor: [number, number, number] = [
    1.0,
    lerp(0.91, 0.72, warm),
    lerp(0.78, 0.48, warm),
  ];
  const sunStrength = lerp(2.2, 3.5, noonness);

  // Clean Arizona desert blue sky at noon -> softer amber-cobalt at golden hours
  const skyZenith: [number, number, number] = [
    lerp(0.16, 0.28, warm),
    lerp(0.42, 0.38, warm),
    lerp(0.86, 0.68, warm),
  ];
  const skyHorizon: [number, number, number] = [
    lerp(0.66, 0.92, warm),
    lerp(0.82, 0.68, warm),
    lerp(0.95, 0.56, warm),
  ];

  // Antelope sandstone radiosity bounce: vivid golden-orange at midday, deeper copper-ember at dusk
  const bounceColor: [number, number, number] = [
    lerp(0.98, 0.82, warm),
    lerp(0.42, 0.25, warm),
    lerp(0.14, 0.09, warm),
  ];
  const shadowTint: [number, number, number] = [
    lerp(0.16, 0.14, warm),
    lerp(0.10, 0.08, warm),
    lerp(0.19, 0.18, warm),
  ];

  // Midday sunbeam peaks cleanly between ~10:30 and ~14:30 when rays clear the narrow rim notch
  const beamStrength = clamp(smoothstep(0.18, 0.68, noonness) * 0.88 + 0.12, 0.12, 1.0);

  const label =
    t < 0.26 ? 'Mañana' : t < 0.66 ? 'Mediodía' : 'Atardecer';

  return {
    hour,
    label,
    clock,
    dir,
    sunColor,
    sunStrength,
    skyZenith,
    skyHorizon,
    bounceColor,
    shadowTint,
    beamStrength,
  };
}
