/**
 * Real places: a square of real country, as elevation models give it. A map file under `public/maps`
 * holds the playable square at the game's own grain (a height every 8 m) and the country 16 km round
 * it more coarsely (a height every 80 m), in tenths of a metre. North is up the map: x runs east,
 * z south. Such a mountain has a number of its own, above every number a generated mountain can
 * have, and is called by name. Its square can be larger than a generated mountain's: the cells stay
 * 8 m and the grid grows (5.76 km: 721 points a side, 8.64 km: 1,081, 11.52 km: 1,441).
 *
 * The map files are made by `tools/maps` from open elevation data; `SOURCES` says whose.
 */
export type RealRegion = 'alps' | 'america' | 'japan';
export const REAL_REGIONS: { id: RealRegion; name: string }[] = [
  { id: 'alps', name: 'The Alps' },
  { id: 'america', name: 'North America' },
  { id: 'japan', name: 'Japan' },
];

/** Whose measurements a map is made of: to be shown with the game wherever it is given to others.
 * `public/credits.txt` says the same at length, with what each source asks for; keep the two in step. */
export const SOURCES = {
  bz: 'Autonomous Province of Bolzano, South Tyrol: digital terrain model 2.5 m (CC0)',
  tinitaly:
    'TINITALY 1.1, Istituto Nazionale di Geofisica e Vulcanologia: Tarquini S., Isola I., Favalli M., Battistini A., Dotta G. (2023), doi.org/10.13127/tinitaly/1.1 (CC BY 4.0)',
  arso: 'Slovenian Environment Agency (Agencija RS za okolje, ARSO): laser scanning of Slovenia, digital terrain model 1 m (CC BY 4.0)',
  usgs: 'U.S. Geological Survey: 3D Elevation Program (public domain)',
  gsi: 'Geospatial Information Authority of Japan (国土地理院): created by editing GSI Tiles (elevation tiles)',
  copernicus:
    'Copernicus DEM GLO-30, produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved',
} as const;
export type SourceId = keyof typeof SOURCES;

export interface RealMap {
  id: string;
  /** the number this mountain goes by */
  seed: number;
  name: string;
  region: RealRegion;
  /** the range and the country, as the menu says it */
  where: string;
  about: string;
  /** the middle of the square, degrees north and east */
  at: { lat: number; lon: number };
  /** the side of the playable square, km: 5.76, 8.64 or 11.52 */
  km: number;
  /** where the village stands, m from the middle of the square; the evenest ground close by is taken */
  village: { x: number; z: number };
  /** the way from the village toward the ground the first lift climbs; null: read from the ground */
  uphill: { x: number; z: number } | null;
  /** where the forest ends, m above the sea; the three tones of the rock */
  treeline: number;
  rockTones: [string, string, string];
  /** the altitude above which some snow lies all year */
  firn: number;
  /**
   * How the place's weather differs from the game's usual village (-6.5 degrees in mid-January,
   * 18.5 in mid-July): degrees warmer in mid-winter and in mid-summer, and how many times as much
   * falls. From published climate tables for the real village (monthly means, rounded to half a degree).
   */
  climate: { winter: number; summer: number; snow: number };
  /** the dice of its weather, where the place's own number throws a first winter that no starter resort gets through */
  weather?: number;
  /** how much of the square is green or blue as it lies (under 25 %), in per cent: measured with `groundByGrade` */
  easy: number;
  /** whose measurements: the playable square first, the country round it last */
  sources: SourceId[];
}

export interface RealGround {
  /** points along a side of the playable square (8 m apart) */
  n: number;
  /** its heights, one per grid point, row by row from the north */
  inner: Float32Array;
  /** the country round it: points per side, metres between them, heights row by row from the north */
  outerN: number;
  outerCell: number;
  outer: Float32Array;
}

export const REAL_MAPS: RealMap[] = [
  {
    id: 'kanin',
    seed: 900002,
    name: 'Kanin and Sella Nevea',
    region: 'alps',
    where: 'Julian Alps, Slovenia and Italy',
    about:
      'Bovec lies at 440 m in the Soča valley; the karst plateau under the Kanin ridge is 1,800 m above it, and Sella Nevea waits in the forest on the Italian side. Two countries, one mountain between them. The valley is mild: in a poor winter it stays green while metres of snow lie above.',
    at: { lat: 46.361, lon: 13.495 },
    km: 8.64,
    village: { x: 3450, z: 3350 },
    uphill: null,
    treeline: 1700,
    rockTones: ['#8e8c88', '#cfcbc2', '#e2ddd0'],
    firn: 2350,
    // (Bovec's January is about 0 degrees, 6 warmer than the usual village. With that the valley lift
    // is green in most winters, as it is in life, where the resort begins with the gondola; until
    // this place begins so too, the valley is kept a degree and a half colder than it is)
    climate: { winter: 4.5, summer: 0, snow: 2 },
    easy: 14,
    sources: ['arso', 'tinitaly', 'copernicus'],
  },
  {
    id: 'colfosco',
    seed: 900001,
    name: 'Colfosco',
    region: 'alps',
    where: 'Dolomites, Italy',
    about: 'A high village in the Dolomites, between the north walls of the Sella and the tower of the Sassongher, with the Gardena pass at the head of its valley. In the game the slopes above the first runs slide after a big snowfall: an Avalanche post is the first thing to build.',
    at: { lat: 46.553, lon: 11.845 },
    km: 5.76,
    village: { x: 770, z: -30 },
    uphill: null,
    treeline: 2050,
    rockTones: ['#8b8680', '#cfc7b8', '#dcc6a2'],
    firn: 2800,
    climate: { winter: 0.5, summer: -4.5, snow: 1 },
    // (the place's own number throws a warm front on the seventh day of the first winter and no snow after it;
    // these dice keep the first winter free of thaws and of big snowfalls, which bring the slopes above the first runs down)
    weather: 923001,
    easy: 21,
    sources: ['bz', 'copernicus'],
  },
  {
    id: 'sellaronda',
    seed: 900003,
    name: 'Sella Ronda',
    region: 'alps',
    where: 'Dolomites, Italy',
    about: 'The Sella massif whole, with the four passes round it and the four valleys below: Gardena, Badia, Fassa and Livinallongo. The village is Selva; the round of the Sella waits to be built.',
    at: { lat: 46.5165, lon: 11.8175 },
    km: 11.52,
    village: { x: -4600, z: -4600 },
    uphill: null,
    treeline: 2100,
    rockTones: ['#8b8680', '#cfc7b8', '#dcc6a2'],
    firn: 2800,
    climate: { winter: 1, summer: -4, snow: 1 },
    // (the place's own number throws a warm front on the fourth day of the first winter and föhn on the sixteenth)
    weather: 918003,
    easy: 21,
    sources: ['bz', 'tinitaly', 'copernicus'],
  },
  {
    id: 'jackson',
    seed: 900004,
    name: 'Jackson Hole',
    region: 'america',
    where: 'Teton Range, Wyoming',
    about: 'Teton Village at the foot of Rendezvous Mountain, which stands 1,260 m straight above the floor of Jackson Hole: steep, rocky and long. Even the first way home is a red.',
    at: { lat: 43.598, lon: -110.86 },
    km: 8.64,
    village: { x: 2100, z: 1100 },
    uphill: null,
    treeline: 3000,
    rockTones: ['#6f6a66', '#9a938c', '#b7ada0'],
    firn: 3700,
    climate: { winter: -3, summer: -3.5, snow: 1.4 },
    easy: 33,
    sources: ['usgs'],
  },
  {
    id: 'alta',
    seed: 900005,
    name: 'Alta and Snowbird',
    region: 'america',
    where: 'Wasatch Range, Utah',
    about: 'The head of Little Cottonwood Canyon: Alta at 2,600 m, Snowbird below it, Mount Baldy and Hidden Peak between them.',
    at: { lat: 40.578, lon: -111.635 },
    km: 8.64,
    village: { x: 130, z: -1265 },
    uphill: null,
    treeline: 3150,
    rockTones: ['#77736f', '#aaa59e', '#c9c2b6'],
    firn: 3700,
    climate: { winter: 1.5, summer: -2, snow: 2.2 },
    easy: 17,
    sources: ['usgs'],
  },
  {
    id: 'telluride',
    seed: 900006,
    name: 'Telluride',
    region: 'america',
    where: 'San Juan Mountains, Colorado',
    about: 'A mining town in a box canyon at 2,670 m and a village on the shelf 230 m above it, where the resort begins; the ski mountain climbs south from there, with peaks over 4,000 m behind.',
    at: { lat: 37.915, lon: -107.82 },
    km: 8.64,
    village: { x: -2940, z: -1940 },
    uphill: null,
    treeline: 3550,
    rockTones: ['#6e5f58', '#9a8274', '#b89a80'],
    firn: 4200,
    climate: { winter: -1.5, summer: -5.5, snow: 1.2 },
    easy: 29,
    sources: ['usgs'],
  },
  {
    id: 'niseko',
    seed: 900007,
    name: 'Niseko',
    region: 'japan',
    where: 'Hokkaido',
    about: 'Niseko Annupuri, a low volcano of 1,308 m, skied on every side; Mount Yotei stands across the valley.',
    at: { lat: 42.87, lon: 140.67 },
    km: 8.64,
    village: { x: 2770, z: 890 },
    uphill: null,
    treeline: 1000,
    rockTones: ['#5c5a58', '#807a74', '#9c948a'],
    firn: 3000,
    climate: { winter: 1, summer: 2, snow: 2.2 },
    easy: 58,
    sources: ['gsi'],
  },
  {
    id: 'hakuba',
    seed: 900008,
    name: 'Hakuba Happo-One',
    region: 'japan',
    where: 'Hida Mountains, Nagano',
    about: 'The Happo ridge in the Japanese Alps, from the village at 760 m toward Karamatsu-dake at 2,696 m.',
    at: { lat: 36.7, lon: 137.8 },
    km: 8.64,
    village: { x: 3000, z: -100 },
    uphill: null,
    treeline: 1750,
    rockTones: ['#6c6966', '#98928a', '#b4aca0'],
    firn: 2750,
    climate: { winter: 3.5, summer: 4, snow: 1.8 },
    easy: 17,
    sources: ['gsi'],
  },
];

export const realBySeed = (seed: number): RealMap | null => REAL_MAPS.find((m) => m.seed === Math.floor(seed)) ?? null;
export const realById = (id: string | null): RealMap | null => (id ? REAL_MAPS.find((m) => m.id === id) ?? null : null);
/** Points along a side of a map's playable square. */
export const realGrid = (map: RealMap): number => Math.round((map.km * 1000) / 8) + 1;
/** Whose measurements a map is made of, in one line. */
export const realCredit = (map: RealMap): string => 'Ground: ' + map.sources.map((s) => SOURCES[s]).join('. ') + '.';
/** A place's climate in a sentence: the village in mid-winter and mid-summer, and how much falls. */
export const realClimate = (map: RealMap): string => {
  const deg = (v: number) => `${v < 0 ? '\u2212' : ''}${Math.abs(v) % 1 ? Math.abs(v).toFixed(1) : Math.abs(v)}\u00b0`;
  const c = map.climate;
  const snow = c.snow === 1 ? 'the usual snowfall' : c.snow === 2 ? 'twice the usual snowfall' : `${c.snow} times the usual snowfall`;
  return `The village is about ${deg(-6.5 + c.winter)} in January and ${deg(18.5 + c.summer)} in July, with ${snow}.`;
};
/** How steep a place is as a whole, in a word, from the share of its ground that is green or blue as it lies. */
export const realLie = (map: RealMap): string => (map.easy >= 45 ? 'gentle' : map.easy >= 25 ? 'mixed' : 'steep');

const read = new Map<number, RealGround>();

/**
 * The ground of a map file. The file: the letters ALPM, then four numbers of two bytes (the
 * file's kind, 2; points along a side of the square; points along a side of the country round it;
 * metres between those), then the heights, packed: each as its difference from what its
 * neighbours to the west and north foretell, the low bytes of all of them and then the high
 * bytes, deflated.
 */
export async function parseReal(buf: ArrayBuffer): Promise<RealGround> {
  const head = new DataView(buf);
  if (buf.byteLength < 12 || head.getUint32(0, false) !== 0x414c504d || head.getUint16(4, true) !== 2) throw new Error('Not a map file of this game');
  const n = head.getUint16(6, true);
  const outerN = head.getUint16(8, true);
  const outerCell = head.getUint16(10, true);
  const count = n * n + outerN * outerN;
  const bytes = new Uint8Array(await new Response(new Blob([buf.slice(12)]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  if (bytes.length !== count * 2) throw new Error('The map file is cut short');
  const unpack = (from: number, side: number): Float32Array => {
    const out = new Float32Array(side * side);
    const row = new Int32Array(side);
    const above = new Int32Array(side);
    for (let j = 0; j < side; j++) {
      for (let i = 0; i < side; i++) {
        const k = from + j * side + i;
        const zig = bytes[k] | (bytes[count + k] << 8);
        const diff = (zig >>> 1) ^ -(zig & 1);
        const told = (i ? row[i - 1] : 0) + (j ? above[i] : 0) - (i && j ? above[i - 1] : 0);
        row[i] = (told + diff) & 0xffff;
        out[j * side + i] = row[i] / 10;
      }
      above.set(row);
    }
    return out;
  };
  return { n, inner: unpack(0, n), outerN, outerCell, outer: unpack(n * n, outerN) };
}

/** Read a mountain's map file, so that the generator can lay it out. `base` is the address the game is served from. */
export async function loadReal(map: RealMap, base: string): Promise<void> {
  if (read.has(map.seed)) return;
  const res = await fetch(`${base}maps/${map.id}.bin`);
  if (!res.ok) throw new Error(`The map of ${map.name} could not be read (${res.status})`);
  read.set(map.seed, await parseReal(await res.arrayBuffer()));
}
/** (for scripts that read the file themselves) */
export function setRealGround(seed: number, ground: RealGround): void {
  read.set(seed, ground);
}
export const realGround = (seed: number): RealGround | null => read.get(seed) ?? null;

/** Height of the country round a map, from its coarse model; beyond its edge, the height at the edge. */
export function coarseAt(g: RealGround, x: number, z: number): number {
  const half = ((g.outerN - 1) * g.outerCell) / 2;
  const fx = Math.min(g.outerN - 1.001, Math.max(0, (x + half) / g.outerCell));
  const fz = Math.min(g.outerN - 1.001, Math.max(0, (z + half) / g.outerCell));
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const tx = fx - i;
  const tz = fz - j;
  const k = j * g.outerN + i;
  return (g.outer[k] * (1 - tx) + g.outer[k + 1] * tx) * (1 - tz) + (g.outer[k + g.outerN] * (1 - tx) + g.outer[k + g.outerN + 1] * tx) * tz;
}
