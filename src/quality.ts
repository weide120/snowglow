export type QualityName = 'low' | 'medium' | 'high';

export interface Quality {
  name: QualityName;
  /** cap on device pixel ratio */
  pixelRatio: number;
  shadowMap: number;
  ao: boolean;
  bloom: boolean;
  msaa: boolean;
  /** distance at which trees switch to the detailed model */
  treeDetail: number;
  /** distance beyond which trees drop to the simplest model */
  treeFar: number;
  /** people drawn as full figures out to this distance, and at most this many per pose */
  guestDetail: number;
  guests: number;
  /** grass tufts per side of each grass ring */
  grass: number;
  /** sun-shaft samples per pixel, 0 = off */
  shafts: number;
  /** steps a ray takes through the mountains to find what the lake mirrors, 0 = the lake mirrors the sky only */
  mirror: number;
}

export const QUALITY: Record<QualityName, Quality> = {
  low: { name: 'low', pixelRatio: 1, shadowMap: 1024, ao: false, bloom: true, msaa: false, treeDetail: 220, treeFar: 700, guestDetail: 420, guests: 900, grass: 150, shafts: 0, mirror: 0 },
  medium: { name: 'medium', pixelRatio: 1.5, shadowMap: 2048, ao: false, bloom: true, msaa: true, treeDetail: 380, treeFar: 1000, guestDetail: 650, guests: 1600, grass: 250, shafts: 24, mirror: 26 },
  high: { name: 'high', pixelRatio: 2, shadowMap: 4096, ao: true, bloom: true, msaa: true, treeDetail: 520, treeFar: 1400, guestDetail: 900, guests: 2400, grass: 360, shafts: 32, mirror: 36 },
};

/** Phones and tablets start lower; the player can change it from the panel. */
export function defaultQuality(): QualityName {
  const coarse = matchMedia('(pointer: coarse)').matches;
  const small = Math.min(screen.width, screen.height) < 820;
  if (coarse && small) return 'low';
  if (coarse) return 'medium';
  return 'high';
}
