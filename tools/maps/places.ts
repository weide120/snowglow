import { REAL_MAPS, RealMap, SourceId } from '../../src/gen/real';
import { Grid, utm } from './dem';

// What each real place is put together from: its parts, finest first. A point of the map takes the
// first part that has a height for it, so a fine model of one country can lie over a coarser one of
// the next, and a wide coarse one carries the country round the square.
export interface Part {
  source: SourceId;
  /** the file, under the folder of elevation files */
  file: string;
  /** m between its heights, and how far it reaches from the middle of the square, m */
  res: number;
  half: number;
  /** (the Japanese tiles) the zoom they are taken at; (Copernicus) the tile's name */
  zoom?: number;
  tile?: string;
  /** (a coverage service) the window asked for, where it is not the square round the middle: east from, to; north from, to (m on zone 32) */
  window?: [number, number, number, number];
}
export interface Recipe {
  map: RealMap;
  /** the grid the map is drawn on, where it is not one of the place's own (true to scale, north up at its middle) */
  grid?: Grid;
  parts: Part[];
}

const cop = (tile: string): Part => ({ source: 'copernicus', file: `cop/${tile}.tif`, res: 30, half: 1e9, tile });
/** A place in the United States: the national model round the square at 4 m, and at 40 m for the country round it. */
const usa = (id: string): Part[] => [
  { source: 'usgs', file: `${id}/usgs_4m.tif`, res: 4, half: 4500 },
  { source: 'usgs', file: `${id}/usgs_40m.tif`, res: 40, half: 16600 },
];
/** A place in Japan: the national 10 m model as tiles at zoom 14 (some 7 m a point), and at zoom 12 for the country round it. */
const japan = (id: string): Part[] => [
  { source: 'gsi', file: `${id}/gsi_z14.f32`, res: 7.5, half: 4500, zoom: 14 },
  { source: 'gsi', file: `${id}/gsi_z12.f32`, res: 30, half: 16700, zoom: 12 },
];

const PARTS: Record<string, { grid?: Grid; parts: Part[] }> = {
  // (the first real place: drawn on the grid its model is on, zone 32, as it was when it was tried)
  colfosco: {
    grid: utm(32),
    parts: [
      { source: 'bz', file: 'colfosco/bz_2.5m.tif', res: 2.5, half: 3000 },
      { source: 'bz', file: 'colfosco/bz_10m.tif', res: 10, half: 6500 },
      cop('N46_00_E011_00'),
      cop('N46_00_E012_00'),
    ],
  },
  kanin: {
    parts: [
      { source: 'arso', file: 'kanin/arso_4m.f32', res: 4, half: 4320 },
      { source: 'tinitaly', file: 'kanin/tinitaly_10m.tif', res: 10, half: 4700 },
      cop('N46_00_E013_00'),
    ],
  },
  sellaronda: {
    parts: [
      // (the South Tyrol service drops the line on a window of 13 km at 5 m: asked in four quarters)
      { source: 'bz', file: 'sellaronda/bz_5m_nw.tif', res: 5, half: 5950, window: [709636, 716122, 5155294, 5161780] },
      { source: 'bz', file: 'sellaronda/bz_5m_ne.tif', res: 5, half: 5950, window: [716122, 722608, 5155294, 5161780] },
      { source: 'bz', file: 'sellaronda/bz_5m_sw.tif', res: 5, half: 5950, window: [709636, 716122, 5148808, 5155294] },
      { source: 'bz', file: 'sellaronda/bz_5m_se.tif', res: 5, half: 5950, window: [716122, 722608, 5148808, 5155294] },
      { source: 'tinitaly', file: 'sellaronda/tinitaly_10m.tif', res: 10, half: 6100 },
      cop('N46_00_E011_00'),
      cop('N46_00_E012_00'),
    ],
  },
  jackson: { parts: usa('jackson') },
  alta: { parts: usa('alta') },
  telluride: { parts: usa('telluride') },
  niseko: { parts: japan('niseko') },
  hakuba: { parts: japan('hakuba') },
};

export function recipe(id: string): Recipe {
  const map = REAL_MAPS.find((m) => m.id === id);
  const p = PARTS[id];
  if (!map || !p) throw new Error(`no such place: ${id} (there are: ${REAL_MAPS.map((m) => m.id).join(', ')})`);
  return { map, ...p };
}
