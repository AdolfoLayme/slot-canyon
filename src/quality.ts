export type Quality = 'low' | 'medium' | 'high';

export interface QualitySettings {
  /** Upper bound on device pixel ratio. */
  maxPixelRatio: number;
  /** Render scale for the volumetric light pass. */
  volumeScale: number;
  /** Raymarch steps per pixel. */
  volumeSteps: number;
  /** Sun shadow map size across / along the canyon. */
  shadow: [number, number];
  dust: number;
  /** Falling grains drawn inside the sunbeams. */
  beamSand: number;
  bloom: boolean;
  /** Wall tessellation. */
  wall: { alongPerMetre: number; upPerMetre: number };
}

export const QUALITY: Record<Quality, QualitySettings> = {
  low: { maxPixelRatio: 1, volumeScale: 0.33, volumeSteps: 18, shadow: [512, 2048], dust: 2500, beamSand: 6000, bloom: false, wall: { alongPerMetre: 2, upPerMetre: 3 } },
  medium: { maxPixelRatio: 1.5, volumeScale: 0.5, volumeSteps: 36, shadow: [1024, 4096], dust: 6000, beamSand: 14000, bloom: true, wall: { alongPerMetre: 3, upPerMetre: 5 } },
  high: { maxPixelRatio: 2, volumeScale: 0.5, volumeSteps: 64, shadow: [2048, 8192], dust: 12000, beamSand: 24000, bloom: true, wall: { alongPerMetre: 4, upPerMetre: 7 } },
};

export function pixelRatioFor(quality: Quality, devicePixelRatio: number): number {
  return Math.min(Math.max(devicePixelRatio || 1, 0.5), QUALITY[quality].maxPixelRatio);
}

export function defaultQuality(width: number, devicePixelRatio: number, coarsePointer: boolean): Quality {
  if (coarsePointer || width < 700) return 'low';
  if (devicePixelRatio > 1.5 && width < 1100) return 'low';
  return 'medium';
}
