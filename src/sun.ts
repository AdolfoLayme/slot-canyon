// Sun position and colour for northern Arizona around the summer solstice,
// the season when beams reach the slot floor.

export const LATITUDE = 36.86; // degrees north
export const DECLINATION = 21.5; // mid June / late July

export interface SunState {
  hour: number; // local solar time
  elevation: number; // radians above horizon
  azimuth: number; // radians clockwise from north
  /** Unit vector pointing towards the sun (+x east, +y up, +z south). */
  direction: [number, number, number];
  /** Linear RGB of direct sunlight after the atmosphere, peak ~1. */
  color: [number, number, number];
  /** Direct illuminance scale, 0 at the horizon. */
  intensity: number;
}

const DEG = Math.PI / 180;

/** Slider value 0..1 → local solar hour from early morning to dusk. */
export function hourFromSlider(t: number): number {
  return 6.6 + Math.min(1, Math.max(0, t)) * (18.6 - 6.6);
}

export function sunAt(hour: number, latitude = LATITUDE, declination = DECLINATION): SunState {
  const lat = latitude * DEG, dec = declination * DEG;
  const h = (hour - 12) * 15 * DEG; // hour angle
  const sinEl = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(h);
  const elevation = Math.asin(sinEl);
  const cosAz = (Math.sin(dec) - Math.sin(elevation) * Math.sin(lat)) / (Math.cos(elevation) * Math.cos(lat));
  let azimuth = Math.acos(Math.max(-1, Math.min(1, cosAz)));
  if (h > 0) azimuth = Math.PI * 2 - azimuth;
  const ce = Math.cos(elevation);
  const direction: [number, number, number] = [Math.sin(azimuth) * ce, Math.sin(elevation), -Math.cos(azimuth) * ce];
  // Kasten–Young air mass and a simple Rayleigh + aerosol optical depth.
  const elDeg = Math.max(elevation / DEG, -1);
  const airMass = 1 / (Math.sin(Math.max(elevation, -0.01) + 1e-4) + 0.50572 * Math.pow(elDeg + 6.07995, -1.6364));
  const tau = [0.08, 0.12, 0.24]; // red, green, blue extinction at zenith (dry, dusty desert air)
  const color = tau.map(k => Math.exp(-k * airMass)) as [number, number, number];
  const peak = Math.max(...color);
  const norm = color.map(c => c / peak) as [number, number, number];
  const intensity = Math.max(0, Math.min(1, elevation / (4 * DEG))) * peak;
  return { hour, elevation, azimuth, direction, color: norm, intensity };
}

export function formatHour(hour: number): string {
  const h = Math.floor(hour), m = Math.round((hour - h) * 60);
  const hh = m === 60 ? h + 1 : h, mm = m === 60 ? 0 : m;
  return `${hh}:${String(mm).padStart(2, '0')}`;
}

export function phaseName(hour: number): string {
  if (hour < 9.5) return 'Morning';
  if (hour < 14.5) return 'Midday';
  if (hour < 17) return 'Afternoon';
  return 'Dusk';
}
