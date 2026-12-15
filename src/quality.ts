import type { TerrainDetail } from './scene/terrain';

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
  /** Grains in the sand streams, their landing puffs and the wind-blown floor sand. */
  sand: number;
  bloom: boolean;
  /** Share of the scattered gravel that is drawn. */
  gravel: number;
  /** Dense mesh around the camera. */
  terrain: TerrainDetail;
}

export const QUALITY: Record<Quality, QualitySettings> = {
  low: { maxPixelRatio: 1, volumeScale: 0.33, volumeSteps: 24, shadow: [1024, 3072], dust: 50000, sand: 20000, bloom: false, gravel: 0.35, terrain: { wall: [1, 2], floor: [2, 2], radius: 1 } },
  medium: { maxPixelRatio: 1.5, volumeScale: 0.5, volumeSteps: 40, shadow: [1024, 4096], dust: 100000, sand: 40000, bloom: true, gravel: 0.7, terrain: { wall: [3, 3], floor: [4, 3], radius: 1 } },
  high: { maxPixelRatio: 2, volumeScale: 0.5, volumeSteps: 64, shadow: [2048, 8192], dust: 200000, sand: 60000, bloom: true, gravel: 1, terrain: { wall: [5, 5], floor: [6, 4], radius: 2 } },
};

export function pixelRatioFor(quality: Quality, devicePixelRatio: number): number {
  return Math.min(Math.max(devicePixelRatio || 1, 0.5), QUALITY[quality].maxPixelRatio);
}

export function defaultQuality(width: number, devicePixelRatio: number, coarsePointer: boolean): Quality {
  if (coarsePointer || width < 700) return 'low';
  if (devicePixelRatio > 1.5 && width < 1100) return 'low';
  return 'medium';
}
