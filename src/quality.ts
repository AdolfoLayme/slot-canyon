// Quality tiers balancing visual density and smooth 60 fps across devices.
export type QualityTier = 'low' | 'medium' | 'high';

export interface QualityConfig {
  tier: QualityTier;
  maxDpr: number;
  density: number;
  shadowSize: number;
  bloom: boolean;
  reflections: boolean;
}

export const QUALITY_CONFIGS: Record<QualityTier, QualityConfig> = {
  low: {
    tier: 'low',
    maxDpr: 1.25,
    density: 0.55,
    shadowSize: 1024,
    bloom: false,
    reflections: false,
  },
  medium: {
    tier: 'medium',
    maxDpr: 1.75,
    density: 0.85,
    shadowSize: 2048,
    bloom: true,
    reflections: true,
  },
  high: {
    tier: 'high',
    maxDpr: 2.0,
    density: 1.15,
    shadowSize: 2048,
    bloom: true,
    reflections: true,
  },
};

export function defaultQuality(isMobile: boolean): QualityTier {
  return isMobile ? 'low' : 'medium';
}
