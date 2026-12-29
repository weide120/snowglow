import { mulberry32 } from '../core/rng';
import { AUTUMN_DAYS, AUTUMN_FIRST, Clock, WINTER_DAYS, YEAR_DAYS, realDay, yearPart } from './clock';

/**
 * The weather. Each day has a character (a regime) drawn from the one before, so fine spells and
 * fronts last a few days as they do in the Alps; cloud, wind and temperature glide from one day's
 * noon to the next, and snow or rain falls in a window of hours. How it comes and goes depends on
 * what it is: a snow front draws its cloud over for hours, begins as flurries and leaves slowly; a
 * storm sends its wind half a day ahead and is on the mountain within the hour; a summer
 * thunderstorm towers through a calm afternoon, breaks in minutes and is gone an hour later; föhn
 * arrives warm at once and blows until the front behind it breaks it. From that follow the things the
 * resort feels: wind on the lifts, cold on the chairs, and a snowpack kept per 100 m of altitude,
 * which grows where it snows and wastes where it rains or thaws.
 */

export type Regime = 'clear' | 'fair' | 'cloudy' | 'snow' | 'storm' | 'foehn' | 'fog';

export interface DayWeather {
  day: number;
  regime: Regime;
  /** cloud cover at noon, 0..1 */
  cloud: number;
  /** how hard it snows or rains inside the window, 0..1 */
  precip: number;
  /** hours of the day between which it falls (`to` may run past midnight) */
  from: number;
  to: number;
  /** gusts on open mid-mountain ground, km/h */
  wind: number;
  /** the day's mean temperature in the village, °C */
  temp: number;
  /** how far the afternoon rises above, and the night falls below, that mean */
  swing: number;
  /** part of a named spell of weather */
  spell?: SpellKind;
  /** the kind of day the dice gave, where one of an autumn's certain fronts took the day over: the days after it follow from this one */
  drawn?: Regime;
}

/**
 * Spells: a few days of weather with a name, set down in every winter before it begins, so that
 * the thaw, the big snowfall and the bitter cold come in the middle of the season and not only
 * as it ends. Which and when differ from winter to winter.
 */
export type SpellKind = 'foehn' | 'warm' | 'dump' | 'cold' | 'inversion';
export const SPELL_NAMES: Record<SpellKind, string> = { foehn: 'Föhn storm', warm: 'Warm front', dump: 'Big snowfall', cold: 'Cold snap', inversion: 'Inversion' };
/** What the forecasters say when one is on the way. */
export const SPELL_WORDS: Record<SpellKind, string> = {
  foehn: 'A föhn storm is on the way: a warm gale that stops the high lifts and eats the snow low down, then rain that turns to snow as the front behind it comes through',
  warm: 'A warm front is on the way: rain well up the mountain on top of the snow, and a wet, heavy pack after it',
  dump: 'A big snowfall is on the way: two or three days of heavy snow and wind, with high avalanche danger, and a cold clear day behind it',
  cold: 'A cold snap is on the way: clear, still and bitter. Hard on anyone riding an open chair; the best nights there are for making snow',
  inversion: 'An inversion is settling in: fog and frost in the valley, sun and milder air above it',
};
export interface Spell {
  kind: SpellKind;
  /** first day of the season it covers, from 1, and how many days */
  from: number;
  days: number;
}
const SPELL_DAYS: Record<SpellKind, number> = { foehn: 2, warm: 2, dump: 4, cold: 3, inversion: 2 };

/** A winter's own bent: what the season is like as a whole, known before it begins. */
export type WinterKind = 'ordinary' | 'snowy' | 'mild' | 'cold' | 'stormy';
export const WINTER_WORDS: Record<WinterKind, string> = {
  ordinary: 'an ordinary winter',
  snowy: 'a snowy winter: more fronts and bigger falls than usual',
  mild: 'a mild winter: rain low down more often than usual, and thaws',
  cold: 'a cold winter: the snow keeps, the chairs are bitter',
  stormy: 'a stormy winter: more days when the wind stops the high lifts',
};

/**
 * The year's own run of temperature in the village, °C, through the day of the real year: one
 * curve for winter and summer alike, so that the winter warms into spring and the summer starts
 * from where spring left off. Coldest late in January, warmest late in July.
 */
const CLIMATE: [number, number][] = [
  [15, -6.5],
  [60, -4.2],
  [105, 1.0],
  [135, 7.0],
  [165, 12.0],
  [205, 18.5],
  [240, 16.0],
  [270, 10.5],
  [305, 3.5],
  [340, -3.0],
];
export function climate(realDoy: number): number {
  const n = CLIMATE.length;
  const d = ((realDoy % 365) + 365) % 365;
  // the stretch of the curve the day lies on, the year closing on itself
  let i = n - 1;
  for (let k = 0; k < n; k++) if (d >= CLIMATE[k][0]) i = k;
  const at = (k: number): [number, number] => {
    const p = CLIMATE[((k % n) + n) % n];
    return [p[0] + Math.floor(k / n) * 365, p[1]];
  };
  const base = d < CLIMATE[0][0] ? -1 : i;
  const [x1, y1] = at(base);
  const [x2, y2] = at(base + 1);
  const y0 = at(base - 1)[1];
  const y3 = at(base + 2)[1];
  const t = (d - x1) / (x2 - x1);
  // a Catmull-Rom spline through the points
  return 0.5 * (2 * y1 + (-y0 + y2) * t + (2 * y0 - 5 * y1 + 4 * y2 - y3) * t * t + (-y0 + 3 * y1 - 3 * y2 + y3) * t * t * t);
}

/** What a day of the outlook says in plain figures. */
export interface Outlook {
  day: number;
  regime: Regime;
  icon: 'sun' | 'part' | 'cloud' | 'snow' | 'rain' | 'storm' | 'wind' | 'fog';
  /** village, afternoon and night */
  high: number;
  low: number;
  wind: number;
  /** fresh snow expected at mid-mountain, cm */
  snow: number;
  /** rain reaches at least this high, m; 0 for none */
  rainTo: number;
  cloud: number;
  /** the day belongs to winter */
  winter: boolean;
  /** part of a named spell of weather, and whether it is that spell's first day */
  spell?: SpellKind;
  spellStarts?: boolean;
}

export interface WeatherSave {
  depth: number[];
  fresh: number[];
  quality: number;
  year: number;
  winter: boolean;
  /** autumn: how much of the coming winter's base has fallen so far at each altitude (older saves have none: what the calendar had released counts as fallen) */
  laid?: number[];
}

/**
 * One of an autumn's certain fronts: the day of the autumn it comes on (0 is the first), the hours
 * it falls between (`to` may run past midnight), how hard, and how far above the village its
 * rain turns to snow, m.
 */
export interface AutumnFront {
  day: number;
  from: number;
  to: number;
  precip: number;
  line: number;
}

const BAND = 100;
const BAND0 = 800;
const BANDS = 26;
/** °C per metre climbed */
export const LAPSE = 0.0065;
/** cm of snow an hour at full intensity in the valley; more falls higher up */
const SNOW_RATE = 2.4;
/** Autumn: cm an hour, at full intensity in the valley, at which a snowfall lays what the coming winter's base owes by then. */
const AUTUMN_PACE = 5;
/** Autumn: the share of a snowfall's own measure that lies where the winter's base owes nothing more. */
const AUTUMN_OWN = 0.35;

type Row = [Regime, number][];
const NEXT_WINTER: Record<Regime, Row> = {
  clear: [['clear', 0.46], ['fair', 0.32], ['cloudy', 0.14], ['fog', 0.08]],
  fair: [['clear', 0.28], ['fair', 0.3], ['cloudy', 0.27], ['snow', 0.12], ['foehn', 0.03]],
  cloudy: [['fair', 0.25], ['cloudy', 0.22], ['snow', 0.42], ['storm', 0.07], ['foehn', 0.04]],
  snow: [['snow', 0.28], ['storm', 0.08], ['cloudy', 0.2], ['fair', 0.2], ['clear', 0.24]],
  storm: [['snow', 0.4], ['cloudy', 0.22], ['clear', 0.26], ['fair', 0.12]],
  foehn: [['foehn', 0.22], ['cloudy', 0.33], ['snow', 0.3], ['fair', 0.15]],
  fog: [['fog', 0.3], ['clear', 0.4], ['fair', 0.3]],
};
/**
 * Where each kind of day sits in the mountain's own run of gust speeds, as a range of percentiles.
 * The planning figures on a lift's card ("stopped about 2 days a winter") are read off the same
 * curve, so what the card promises is what the weather delivers.
 */
const WIND_SHARE: Record<Regime, [number, number]> = {
  clear: [0.02, 0.5],
  fair: [0.15, 0.7],
  cloudy: [0.3, 0.88],
  snow: [0.45, 0.93],
  storm: [0.955, 0.998],
  foehn: [0.93, 0.99],
  fog: [0, 0.1],
};
const NEXT_SUMMER: Record<Regime, Row> = {
  clear: [['clear', 0.5], ['fair', 0.35], ['cloudy', 0.1], ['storm', 0.05]],
  fair: [['clear', 0.3], ['fair', 0.35], ['cloudy', 0.2], ['storm', 0.15]],
  cloudy: [['fair', 0.3], ['cloudy', 0.25], ['snow', 0.3], ['storm', 0.15]],
  snow: [['snow', 0.25], ['cloudy', 0.25], ['fair', 0.3], ['clear', 0.2]],
  storm: [['fair', 0.4], ['cloudy', 0.25], ['clear', 0.25], ['snow', 0.1]],
  foehn: [['fair', 0.5], ['cloudy', 0.5]],
  fog: [['clear', 0.5], ['fair', 0.5]],
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => t * t * (3 - 2 * t);
const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
/** One of the winter's twenty days: its kind and its named spells belong to those. */
const winterDay = (d: number) => (d - 1) % YEAR_DAYS < WINTER_DAYS;
/** The cold half of the year, from late October to the end of April: fronts with steady snow and winter storms, not thunderstorms. */
const coldDay = (d: number) => {
  const r = realDay(d);
  return r >= 295 || r < 121;
};
/**
 * A day of spring or autumn stands for two weeks of the year where a winter's day stands for one:
 * that much more melts on it, and that much more falls.
 */
export const standFactor = (d: number) => {
  const p = yearPart(d);
  return p === 'spring' || p === 'autumn' ? 2.2 : 1;
};
/** The high sun from May to September takes snow faster than the warmth of the air alone: so much more melts. */
const highSun = (d: number) => {
  const p = yearPart(d);
  return p === 'winter' ? 0 : p === 'spring' ? 1.2 : p === 'summer' ? 2 : 0.2;
};
/** The snow that never goes lies above this altitude, m, unless the place says otherwise. */
const FIRN = 2380;

/**
 * How a day's snow or rain comes and goes, in hours: the cloud closing in ahead of it (`lead`) and
 * opening after it (`tail`), and how long the fall itself takes to set in (`up`) and to stop (`down`).
 */
interface Pace {
  lead: number;
  tail: number;
  up: number;
  down: number;
}
const paceOf = (w: DayWeather): Pace => {
  // a front with steady snow: high cloud thickens for hours, flurries first, a slow end
  if (w.regime === 'snow') return { lead: 5, tail: 4, up: 2, down: 2.5 };
  // a winter storm is quicker about it; a summer thunderstorm builds, breaks at once and is soon over
  if (w.regime === 'storm') return coldDay(w.day) ? { lead: 3, tail: 3, up: 1.2, down: 1.8 } : { lead: 2.5, tail: 1.2, up: 0.35, down: 0.9 };
  // showers on a grey day
  return { lead: 1.5, tail: 1.5, up: 0.6, down: 0.8 };
};

export class Weather {
  /** snow lying at each altitude band, cm */
  readonly depth = new Float32Array(BANDS);
  /** of that, what fell in the last day or so */
  readonly fresh = new Float32Array(BANDS);
  /** how generous this winter's base was: 1 is ordinary */
  quality = 0.95;
  /** set true to freeze the sky where it is (for look-development) */
  frozen = false;

  // the sky right now
  cloud = 0.3;
  /** 0..1 */
  precip = 0;
  /** km/h */
  wind = 12;
  /** °C in the village */
  temp = -3;
  /** valley fog, 0..1 */
  fog = 0;

  private readonly clock: Clock;
  private readonly seed: number;
  private readonly valley: number;
  /** the mountain's gust speeds follow a Weibull curve with this scale (km/h) and shape */
  private readonly gustScale: number;
  private readonly gustShape: number;
  private days: DayWeather[] = [];
  private rnd: () => number;
  private year = 1;
  /** the day of the calendar the snowpack was last brought up to */
  private seenDay = 1;
  /** autumn: how much of the coming winter's base has been laid at each altitude, and for which winter */
  private laid = new Float32Array(BANDS);
  private laidFor = 0;

  /** the altitude the lowest band of the snowpack stands for */
  private readonly band0: number;
  /** the altitude above which some snow lies all year */
  private readonly firnLine: number;
  /** a real place's own climate: degrees warmer than the usual village in mid-winter and in mid-summer, and how many times as much falls */
  private readonly warmWinter: number;
  private readonly warmSummer: number;
  private readonly fall: number;
  private readonly placed: boolean;

  /**
   * `place` is given for a real place, whose altitudes are its own: the snowpack's bands then begin
   * just under its valley (a generated mountain's begin at 800 m, which holds them all), the
   * snow that never goes lies where the place says, and the place may have a climate of its own
   * (`winter`, `summer`: degrees warmer than the usual village at those times of year; `snow`: how
   * many times as much falls).
   */
  constructor(clock: Clock, seed: number, valleyAltitude: number, gusts: { scale: number; shape: number } = { scale: 28, shape: 1.7 }, place?: { firn: number; winter?: number; summer?: number; snow?: number }) {
    this.clock = clock;
    this.seed = seed;
    this.valley = valleyAltitude;
    this.band0 = place ? Math.max(0, Math.floor((valleyAltitude - 300) / BAND) * BAND) : BAND0;
    this.firnLine = place ? place.firn : FIRN;
    this.placed = !!place;
    this.warmWinter = place?.winter ?? 0;
    this.warmSummer = place?.summer ?? 0;
    this.fall = place?.snow ?? 1;
    this.gustScale = gusts.scale;
    this.gustShape = gusts.shape;
    this.rnd = mulberry32(seed * 131 + 7);
    this.settle();
    this.sample();
  }

  // ───────────────────────────── the days ─────────────────────────────

  /** What kind of winter a year brings: the first is ordinary, so that the resort can be learned in peace. */
  winterKind(year = this.clock.year): WinterKind {
    if (year <= 1) return 'ordinary';
    const r = mulberry32(this.seed * 419 + year * 53 + 11)();
    return r < 0.32 ? 'ordinary' : r < 0.5 ? 'snowy' : r < 0.68 ? 'mild' : r < 0.84 ? 'cold' : 'stormy';
  }

  private spellCache = new Map<number, Spell[]>();
  /** The named spells of a year's winter, in the order they come. */
  spells(year = this.clock.year): Spell[] {
    let list = this.spellCache.get(year);
    if (list) return list;
    const rnd = mulberry32(this.seed * 613 + year * 89 + 5);
    const kind = this.winterKind(year);
    // what the winter leans toward comes up more often
    const bag: SpellKind[] = ['foehn', 'warm', 'dump', 'cold', 'inversion'];
    if (kind === 'snowy') bag.push('dump', 'dump');
    if (kind === 'mild') bag.push('warm', 'foehn');
    if (kind === 'cold') bag.push('cold', 'cold', 'inversion');
    if (kind === 'stormy') bag.push('foehn', 'dump');
    list = [];
    const want = year <= 1 ? 2 : 2 + (rnd() < 0.6 ? 1 : 0);
    for (let tries = 0; tries < 60 && list.length < want; tries++) {
      const k = bag[Math.floor(rnd() * bag.length)];
      if (list.some((s) => s.kind === k)) continue;
      const days = SPELL_DAYS[k];
      // not in the first days, and over before the spring thaw sets in by itself
      const from = 4 + Math.floor(rnd() * (15 - days));
      if (list.some((s) => from <= s.from + s.days && s.from <= from + days)) continue;
      list.push({ kind: k, from, days });
    }
    list.sort((a, b) => a.from - b.from);
    this.spellCache.set(year, list);
    return list;
  }

  /**
   * How early a winter sets in: the share of an autumn by which its first snow runs ahead of the
   * usual, or (below zero) behind it. In an early year the valley is white in mid-November, in a
   * late one it stays green until the last days.
   */
  onset(year: number): number {
    return (mulberry32(this.seed * 733 + year * 97 + 3)() - 0.3) * 0.2;
  }

  private frontCache = new Map<number, AutumnFront[]>();
  /**
   * The fronts every autumn has for certain, by the year the autumn lies in: the first snow on the
   * tops, a second that brings it half-way down, and the one that reaches the village. In a year
   * whose winter sets in early (about two in three) that one comes on the evening before the
   * autumn's last day, which then dawns white, and another closes the autumn; in a late year the
   * valley stays green until the last evening. The last always falls on into the small hours of
   * winter's first day. On which days the first two come, at what hour, how hard and how low differ
   * from year to year. All come in from the afternoon on, so that a walker's day is not lost to
   * them. The autumn's snow lies only where and while they (or any other snowfall) bring it:
   * see `step`.
   */
  autumnFronts(year = this.clock.year): AutumnFront[] {
    let list = this.frontCache.get(year);
    if (list) return list;
    const rnd = mulberry32(this.seed * 859 + year * 61 + 17);
    const span = (a: number, b: number) => a + (b - a) * rnd();
    const onset = this.onset(year + 1);
    const early = onset > 0;
    // an early winter's snow comes lower sooner
    const lower = onset * 1500;
    const last = AUTUMN_DAYS - 1;
    const at = (day: number, line: number): AutumnFront => {
      const from = span(13, 19.5);
      return { day, from, to: from + span(7, 12), precip: span(0.3, 0.55), line };
    };
    /** one that reaches the village, and falls past midnight */
    const low = (day: number): AutumnFront => {
      const from = span(14.5, 19.5);
      return { day, from, to: Math.min(30, Math.max(from + span(8, 13), span(26, 30))), precip: span(0.4, 0.7), line: -200 };
    };
    // the days left for the first two: before the one that reaches the village
    const free = early ? last - 1 : last;
    const first = Math.floor(rnd() * (free - 1));
    const second = Math.min(free - 1, Math.max(first + 1, free - 2 + Math.floor(rnd() * 2)));
    list = [at(first, span(900, 1250) - lower), at(second, span(350, 700) - lower)];
    if (early) list.push(low(last - 1));
    list.push(low(last));
    this.frontCache.set(year, list);
    return list;
  }

  /** The weather of a given day of the calendar (1 is the first). Days are drawn in order, so the future is settled. */
  day(d: number): DayWeather {
    const want = Math.max(1, Math.floor(d));
    while (this.days.length < want) this.days.push(this.draw(this.days.length + 1));
    return this.days[want - 1];
  }

  private draw(d: number): DayWeather {
    const rnd = this.rnd;
    const prev = this.days[d - 2];
    const doy = (d - 1) % YEAR_DAYS;
    /** the cold half of the year: its fronts and storms */
    const winter = coldDay(d);
    /** one of the winter's twenty days: the winter's bent and its named spells are theirs */
    const inWinter = doy < WINTER_DAYS;
    const dos = doy + 1;
    let regime: Regime = 'fair';
    if (prev) {
      // a regime that does not belong to the season hands over to an ordinary day
      const table = (winter ? NEXT_WINTER : NEXT_SUMMER)[prev.drawn ?? prev.regime];
      let r = rnd();
      regime = table[table.length - 1][0];
      for (const [name, p] of table) {
        if (r < p) {
          regime = name;
          break;
        }
        r -= p;
      }
    }
    // the first two days of the game are kind, so the resort can be learned in peace
    if (d === 1) regime = 'fair';
    if (d === 2) regime = 'clear';
    const u = () => rnd();
    const span = (a: number, b: number) => a + (b - a) * u();
    let cloud = 0.4;
    let precip = 0;
    let from = 0;
    let to = 0;
    let wind = 15;
    let anomaly = 0;
    let swing = 4;
    switch (regime) {
      case 'clear':
        cloud = span(0.03, 0.18);
        wind = span(4, 20);
        anomaly = span(-3, 0.5);
        swing = 5.5;
        break;
      case 'fair':
        cloud = span(0.28, 0.5);
        wind = span(8, 28);
        anomaly = span(-1, 2);
        swing = 4.5;
        break;
      case 'cloudy':
        cloud = span(0.7, 0.9);
        wind = span(12, 36);
        anomaly = span(0, 3);
        swing = 2.5;
        if (u() < 0.35) {
          precip = span(0.1, 0.25);
          from = span(6, 15);
          to = from + span(2, 6);
        }
        break;
      case 'snow':
        cloud = span(0.94, 1);
        wind = span(18, 46);
        anomaly = span(-1.5, 2);
        swing = 1.5;
        precip = span(0.35, 0.7);
        from = span(0, 10);
        to = from + span(6, 14);
        break;
      case 'storm':
        cloud = 1;
        wind = span(58, 96);
        anomaly = span(-2, 2);
        swing = 1.5;
        precip = span(0.75, 1);
        if (winter) {
          from = span(0, 7);
          to = from + span(10, 18);
        } else {
          // a summer thunderstorm: a hot day that breaks in the afternoon
          cloud = span(0.55, 0.8);
          wind = span(35, 70);
          anomaly = span(1, 4);
          swing = 5;
          from = span(14, 16.5);
          to = from + span(1.5, 4);
        }
        break;
      case 'foehn':
        cloud = span(0.15, 0.45);
        wind = span(52, 88);
        anomaly = span(6, 10);
        swing = 3;
        break;
      case 'fog':
        cloud = span(0.2, 0.4);
        wind = span(0, 8);
        anomaly = span(-3, -1);
        swing = 2.5;
        break;
    }
    // a named spell of weather takes the day over (the dice above were thrown all the same, so
    // that the days around it are what they would have been)
    const year = Math.floor((d - 1) / YEAR_DAYS) + 1;
    const kind = inWinter ? this.winterKind(year) : 'ordinary';
    const spell = inWinter ? this.spells(year).find((s) => dos >= s.from && dos < s.from + s.days) : undefined;
    let windShare = WIND_SHARE[regime];
    if (spell) {
      const k = dos - spell.from;
      precip = 0;
      from = 0;
      to = 0;
      if (spell.kind === 'foehn') {
        if (k === 0) {
          regime = 'foehn';
          cloud = span(0.15, 0.4);
          anomaly = span(9, 12);
          swing = 3;
        } else {
          // the front that breaks it: the first hours still in the warm air, so rain low down, then snow
          regime = 'snow';
          cloud = 1;
          anomaly = span(-1, 1);
          swing = 1.5;
          precip = span(0.55, 0.8);
          from = span(0, 3);
          to = from + span(12, 16);
        }
      } else if (spell.kind === 'warm') {
        // rain on snow: mild air and a long wet day, a damp grey one after it
        regime = k === 0 ? 'snow' : 'cloudy';
        cloud = k === 0 ? 1 : span(0.8, 0.95);
        anomaly = k === 0 ? span(9, 12) : span(5, 7);
        swing = 1.5;
        precip = k === 0 ? span(0.5, 0.75) : span(0.15, 0.3);
        from = k === 0 ? span(2, 6) : span(8, 12);
        to = from + (k === 0 ? span(12, 16) : span(3, 6));
      } else if (spell.kind === 'dump') {
        if (k === 3) {
          // the day everyone waited for
          regime = 'clear';
          cloud = span(0.02, 0.1);
          anomaly = span(-5, -3);
          swing = 5.5;
        } else {
          regime = k === 1 ? 'storm' : 'snow';
          cloud = 1;
          anomaly = span(-2.5, -0.5);
          swing = 1.5;
          precip = k === 1 ? span(0.8, 1) : span(0.55, 0.8);
          from = k === 0 ? span(6, 10) : 0;
          to = k === 2 ? span(12, 17) : 24;
        }
      } else if (spell.kind === 'cold') {
        regime = 'clear';
        cloud = span(0.02, 0.12);
        anomaly = span(-11, -8);
        swing = 5;
      } else {
        regime = 'fog';
        cloud = span(0.15, 0.3);
        anomaly = span(-3, -1.5);
        swing = 2.5;
      }
      windShare = spell.kind === 'cold' || spell.kind === 'inversion' ? [0, 0.12] : WIND_SHARE[regime];
    } else if (inWinter) {
      // the winter's own bent
      if (kind === 'mild') anomaly += 1.6;
      else if (kind === 'cold') anomaly -= 2;
      else if (kind === 'snowy' && precip > 0) precip = Math.min(1, precip * 1.2);
    }
    // an autumn's certain fronts take their day over in the same way (with dice of their own, so
    // that every other day of the calendar is what it would have been)
    const sure = doy >= AUTUMN_FIRST ? this.autumnFronts(year).find((f) => f.day === doy - AUTUMN_FIRST) : undefined;
    /** the day's mean in the village with which the rain turns to snow at the front's height while it falls (evening and night run about 0.7 degrees under the mean) */
    let frontTemp: number | undefined;
    const drawn = regime;
    if (sure) {
      regime = 'snow';
      cloud = 1;
      swing = 1.5;
      precip = sure.precip;
      from = sure.from;
      to = sure.to;
      windShare = WIND_SHARE.snow;
      frontTemp = 1.5 + sure.line * LAPSE;
    }
    // the day's gusts: its place on the mountain's own curve
    const [p0, p1] = windShare;
    wind = this.gustScale * Math.pow(-Math.log(1 - span(p0, p1)), 1 / this.gustShape);
    if (inWinter && kind === 'stormy' && !spell) wind *= 1.15;
    // the year's own curve, read off for the day of the real year this day stands for
    const base = climate(realDay(d)) + this.warmth(realDay(d));
    if (!winter) wind *= 0.7;
    // (a front is never much milder than its time of year)
    const temp = frontTemp === undefined ? base + anomaly : Math.min(base + 1.5, frontTemp);
    return { day: d, regime, cloud, precip, from, to, wind, temp, swing, ...(spell ? { spell: spell.kind } : {}), ...(sure ? { drawn } : {}) };
  }

  /** How much warmer than the usual village the place is on a day of the real year: its winter figure in late January, its summer figure in late July, gliding between. */
  private warmth(realDoy: number): number {
    const w = 0.5 + 0.5 * Math.cos(((realDoy - 20) / 365) * Math.PI * 2);
    return this.warmSummer + (this.warmWinter - this.warmSummer) * w;
  }

  /**
   * What the fronts of yesterday, today and tomorrow make of an hour: how hard it is falling
   * (0..1), how far the sky has closed for it (0..1) and how thick that cloud is.
   */
  private front(d: number, hour: number): { fall: number; closed: number; cover: number } {
    let fall = 0;
    let closed = 0;
    let cover = 0;
    for (const [day, h] of [[d - 1, hour + 24], [d, hour], [d + 1, hour - 24]] as const) {
      if (day < 1) continue;
      const w = this.day(day);
      if (w.precip <= 0) continue;
      const p = paceOf(w);
      // the fall sets in and stops over a while, centred on the hours given, so that as much comes down as the day says
      const start = w.from - p.up / 2;
      const end = w.to + p.down / 2;
      const set = Math.min(ease(clamp((h - start) / p.up, 0, 1)), ease(clamp((end - h) / p.down, 0, 1)));
      // squalls: it never falls quite evenly
      const gust = 0.82 + 0.18 * Math.sin(h * 2.7 + day * 1.3) * Math.sin(h * 0.9 + day);
      fall = Math.max(fall, w.precip * set * gust);
      // the sky closes ahead of it and opens after it
      const c = h < start ? ease(clamp(1 - (start - h) / p.lead, 0, 1)) : h > end ? ease(clamp(1 - (h - end) / p.tail, 0, 1)) : 1;
      if (c > closed) {
        closed = c;
        cover = 0.86 + 0.14 * w.precip;
      }
    }
    return { fall, closed, cover };
  }

  /**
   * What the sky is about to do, in a sentence: '' when nothing changes for hours. `alt` is the
   * height the words "snow" and "rain" are chosen for.
   */
  trend(alt: number): string {
    const d = this.clock.day;
    const hour = this.clock.hour;
    // an hour of today's clock in words, after "from", after "until", and on its own
    const say = (h: number, night: string, morning: string, lead: string): string => {
      const r = Math.round(h);
      if (r >= 30) return morning;
      if (r >= 24 || r < 5) return night;
      return `${lead} ${r}:00`;
    };
    const from = (h: number) => say(h, 'in the night', 'from tomorrow morning', 'from about');
    const until = (h: number) => say(h, 'into the night', 'until tomorrow morning', 'until about');
    const around = (h: number) => say(h, 'in the night', 'tomorrow morning', 'around');
    // what has just passed is said only when nothing else is falling or on its way
    let after = '';
    for (const [day, h] of [[d - 1, hour + 24], [d, hour], [d + 1, hour - 24]] as const) {
      if (day < 1) continue;
      const w = this.day(day);
      if (w.precip <= 0) continue;
      const p = paceOf(w);
      const start = w.from - p.up / 2;
      const end = w.to + p.down / 2;
      // hours of today's clock
      const shift = (day - d) * 24;
      const stuff = w.temp - (alt - this.valley) * LAPSE < 0.8 ? 'snow' : 'rain';
      const thunder = w.regime === 'storm' && !coldDay(w.day);
      if (h >= start && h <= end) {
        if (end - h < p.down + 0.5) return `The ${stuff} is easing off.`;
        if (h - start < p.up) return thunder ? 'The storm is breaking.' : `The ${stuff} is setting in; it lasts ${until(w.to + shift)}.`;
        return `${stuff === 'snow' ? 'Snow' : 'Rain'} ${until(w.to + shift)}.`;
      }
      if (h < start && start - h <= p.lead + 4) {
        const t0 = w.from + shift;
        if (thunder) return start - h <= p.lead ? `Clouds are towering: a thunderstorm ${around(t0)}.` : `A thunderstorm is likely ${around(t0)}.`;
        if (w.regime === 'storm') return `A storm is on its way: the wind is getting up, ${stuff} ${from(t0)}.`;
        if (w.regime === 'snow') return start - h <= p.lead ? `The cloud is thickening: ${stuff} ${from(t0)}.` : `${stuff === 'snow' ? 'Snow' : 'Rain'} is coming, ${from(t0)}.`;
        return `A shower of ${stuff} ${around(t0)}.`;
      }
      if (h > end && h - end < p.tail) after = this.day(hour >= 12 ? d + 1 : d).cloud < 0.75 ? `The sky is opening after the ${stuff}.` : `The ${stuff} has stopped; the cloud stays.`;
    }
    if (after) return after;
    const next = this.day(hour >= 12 ? d + 1 : d);
    const prev = this.day(hour >= 12 ? d : Math.max(1, d - 1));
    if (next.regime === 'foehn' && prev.regime !== 'foehn') return `Föhn is setting in: warm, with gusts to ${Math.round(next.wind / 5) * 5} km/h.`;
    if (prev.regime === 'foehn' && next.regime !== 'foehn') return 'The föhn blows until the front behind it arrives.';
    if (next.wind > prev.wind + 25 && next.wind > 50) return `The wind is getting up: gusts to ${Math.round(next.wind / 5) * 5} km/h by ${hour >= 12 ? 'tomorrow' : 'midday'}.`;
    if (this.fog > 0.25) return hour < 10 ? 'Fog in the valley; it lifts by early afternoon.' : 'The fog is lifting.';
    return '';
  }

  /** Read the sky for the clock's present moment. */
  sample(): void {
    if (this.frozen) return;
    const d = this.clock.day;
    const hour = this.clock.hour;
    // each day's figures are its noon; between noons the sky glides
    const a = hour >= 12 ? this.day(d) : this.day(Math.max(1, d - 1));
    const b = hour >= 12 ? this.day(d + 1) : this.day(d);
    const t = ease(hour >= 12 ? (hour - 12) / 24 : (hour + 12) / 24);
    const clockT = d * 24 + hour;
    const f = this.front(d, hour);
    // a day's figure is its strongest gusts: between them the wind eases
    const gust = 0.8 + 0.12 * Math.sin(clockT * 1.9) + 0.08 * Math.sin(clockT * 5.3 + 1.7);
    // how the wind gets from one noon to the next depends on what is coming: a storm or föhn sends
    // it ahead, föhn blows until the front behind it breaks it, a storm blows itself out slowly
    let kw = 1;
    if (b.wind > a.wind && (b.regime === 'storm' || b.regime === 'foehn')) kw = 0.55;
    else if (b.wind < a.wind && a.regime === 'foehn') kw = 2.2;
    else if (b.wind < a.wind && a.regime === 'storm') kw = 1.4;
    let wind = lerp(a.wind, b.wind, Math.pow(t, kw));
    // a summer thunderstorm: a still afternoon until the towers are up, then its gusts
    const today = this.day(d);
    if (today.regime === 'storm' && !coldDay(d)) wind *= 0.5 + 0.5 * f.closed * f.closed;
    this.wind = Math.max(0, wind * gust);
    const swing = lerp(a.swing, b.swing, t);
    // föhn is warm as soon as it blows, and until it stops
    const kt = b.regime === 'foehn' && a.regime !== 'foehn' ? 0.5 : a.regime === 'foehn' && b.regime !== 'foehn' ? 2 : 1;
    this.temp = lerp(a.temp, b.temp, Math.pow(t, kt)) + swing * Math.cos(((hour - 14.5) / 24) * Math.PI * 2);
    this.precip = f.fall;
    // the sky closes ahead of what falls and opens after it, whatever the day's average says
    const glide = lerp(a.cloud, b.cloud, t);
    this.cloud = clamp(lerp(glide, Math.max(glide, f.cover), f.closed), 0, 1);
    // valley fog: thickest at dawn, burnt off by early afternoon
    this.fog = today.regime === 'fog' ? clamp(1.15 - Math.abs(hour - 8) / 6, 0, 1) : 0;
  }

  // ───────────────────────────── temperature and snow ─────────────────────────────

  /** Air temperature at an altitude now, °C. */
  tempAt(alt: number): number {
    // in fog the valley sits under a cold pool: it is warmer above
    const inversion = this.fog > 0 ? Math.min(4, Math.max(0, alt - this.valley) * 0.008) * this.fog : 0;
    return this.temp - (alt - this.valley) * LAPSE + inversion;
  }

  /** Altitude of the freezing level now, m. */
  get freezing(): number {
    return this.valley + this.temp / LAPSE;
  }

  /** Snow lying at an altitude, cm. */
  depthAt(alt: number): number {
    return this.band(this.depth, alt);
  }

  /** Snow from the last day or so at an altitude, cm. */
  freshAt(alt: number): number {
    return this.band(this.fresh, alt);
  }

  /** The snow that never goes: above about 2400 m some lies all year. */
  private firn(alt: number): number {
    return Math.max(0, (alt - this.firnLine) * 0.12);
  }

  private band(arr: Float32Array, alt: number): number {
    const f = clamp((alt - this.band0) / BAND, 0, BANDS - 1.001);
    const i = Math.floor(f);
    return lerp(arr[i], arr[i + 1], f - i);
  }

  /** The lowest altitude at which enough snow lies to cover the ground, m. Below the valley when it lies everywhere. */
  get snowLine(): number {
    const need = 4;
    for (let i = 0; i < BANDS; i++) {
      if (this.depth[i] < need) continue;
      if (i === 0) return 0;
      const t = (need - this.depth[i - 1]) / Math.max(0.01, this.depth[i] - this.depth[i - 1]);
      const alt = this.band0 + (i - 1 + clamp(t, 0, 1)) * BAND;
      return alt <= this.valley - 60 ? 0 : alt;
    }
    return 9999;
  }

  /** Snow falling at this altitude now, cm an hour; 0 when it is dry or raining there. */
  snowfall(alt: number): number {
    if (this.precip <= 0.02 || this.tempAt(alt) >= 0.8) return 0;
    return this.precip * SNOW_RATE * this.fall * (1 + 0.4 * clamp((alt - this.valley) / 1500, 0, 1));
  }

  /** The altitude below which it is raining now, m; 0 when it is not. */
  get rainTo(): number {
    if (this.precip <= 0.02) return 0;
    const alt = this.valley + (this.temp - 0.8) / LAPSE;
    return alt > this.valley - 50 ? alt : 0;
  }

  /** Is it snowing (rather than raining) at this altitude? */
  snowingAt(alt: number): boolean {
    return this.precip > 0.02 && this.tempAt(alt) < 0.8;
  }

  /** Let `hours` of the clock pass over the snowpack. Call `sample()` first. */
  step(hours: number): void {
    const c = this.clock;
    // the calendar was moved by hand (a look at the summer before its time): the snow that belongs to the date
    if (c.day < this.seenDay || c.day > this.seenDay + 1) this.settle();
    this.seenDay = c.day;
    if (c.year !== this.year) this.newWinter();
    const autumn = c.part === 'autumn';
    if (autumn) this.newAutumn();
    const next = autumn ? this.qualityOf(c.year + 1) : 0;
    let left = Math.min(hours, 48);
    const hour = c.hour;
    const daylight = clamp(Math.sin(((hour - 7) / 10) * Math.PI), 0, 1);
    const sun = (1 - this.cloud) * daylight;
    const stand = standFactor(c.day);
    const sunHigh = highSun(c.day);
    while (left > 1e-6) {
      const dt = Math.min(0.5, left);
      left -= dt;
      for (let i = 0; i < BANDS; i++) {
        const alt = this.band0 + i * BAND;
        const T = this.tempAt(alt);
        if (this.precip > 0.02) {
          if (T < 0.8) {
            const high = 1 + 0.4 * clamp((alt - this.valley) / 1500, 0, 1);
            let fall = this.precip * SNOW_RATE * this.fall * high * dt * stand;
            let fresh = fall;
            if (autumn) {
              // the coming winter's base comes down with the autumn's snowfalls: where it snows,
              // what the calendar has released for that altitude and has not fallen yet. Where
              // nothing is owed, a snowfall leaves a share of its own measure.
              const owed = Math.max(0, this.autumnBase(alt, next) - this.laid[i]);
              const pay = Math.min(owed, this.precip * AUTUMN_PACE * high * dt * stand);
              const own = fall * AUTUMN_OWN;
              fall = Math.max(pay, own);
              this.laid[i] += Math.min(fall, owed);
              // (a base packs as it comes: less of it is counted as fresh snow, and so less settles away)
              fresh = pay > own ? pay * 0.3 : own;
            }
            this.depth[i] += fall;
            this.fresh[i] += fresh;
          } else {
            // rain eats snow, and fastest where it is warm
            const loss = this.precip * this.fall * (0.7 + 0.12 * T) * dt * stand;
            this.depth[i] = Math.max(0, this.depth[i] - loss);
            this.fresh[i] = Math.max(0, this.fresh[i] - loss * 2);
          }
        }
        if (T > 0) {
          const melt = T * 0.085 * (1 + 0.9 * sun) * dt * stand * (1 + sunHigh);
          this.depth[i] = Math.max(0, this.depth[i] - melt);
          this.fresh[i] = Math.max(0, this.fresh[i] - melt * 1.5);
        }
        // fresh snow settles into the pack, and the pack sinks a little as it does
        const settled = this.fresh[i] * (1 - Math.exp(-dt / 26));
        this.fresh[i] -= settled;
        this.depth[i] = Math.max(0, this.depth[i] - settled * 0.35);
        // (what never melts, high up)
        if (this.depth[i] < this.firn(alt)) this.depth[i] = this.firn(alt);
        if (this.fresh[i] > this.depth[i]) this.fresh[i] = this.depth[i];
      }
    }
  }

  /** How generous a year's winter is with its first snow: 1 is ordinary. Some winters start thin: then the valley runs want snowmaking, or a lift to ride down. */
  qualityOf(year: number): number {
    if (year <= 1) return 1;
    const r = mulberry32(this.seed * 977 + year * 31)();
    return 0.25 + r * r * 0.4 + r * 0.6;
  }

  /** What a winter of this quality begins with at an altitude, cm. */
  private baseAt(alt: number, quality: number): number {
    const usual = Math.max(0, quality * (28 + (alt - this.valley) * 0.085));
    if (!this.placed) return usual;
    // a real place: as much more as falls there, and less where its mid-winter is too mild to keep
    // a base (all of it at -4.5 degrees, none of it at +1.5)
    const midWinter = -6.5 + this.warmWinter - (alt - this.valley) * LAPSE;
    return usual * this.fall * clamp((1.5 - midWinter) / 6, 0, 1);
  }

  /**
   * How much of the coming winter's base the calendar has released by now, in autumn: for the tops
   * from the end of September, lower and lower through October and November, for the valley in
   * the last weeks before December; a little sooner or later as the year's winter sets in early
   * or late. It lies only once a snowfall has brought it (see `step`).
   */
  private autumnBase(alt: number, quality = this.qualityOf(this.clock.year + 1)): number {
    const c = this.clock;
    const p = clamp((c.dayOfYear - AUTUMN_FIRST + c.hour / 24) / AUTUMN_DAYS + this.onset(c.year + 1), 0, 1);
    const h = clamp((alt - this.valley) / 1500, 0, 1);
    const from = 0.72 * (1 - h);
    return this.baseAt(alt, quality) * Math.pow(clamp((p - from) / (1 - from), 0, 1), 1.3);
  }

  /** Autumn: what has fallen of the coming winter's base is counted per altitude, from nothing each year. */
  private newAutumn(): void {
    const next = this.clock.year + 1;
    if (this.laidFor === next) return;
    this.laidFor = next;
    this.laid.fill(0);
  }

  /** The first morning of a winter: it begins with its base at the least, whatever the autumn's thaws took. */
  private newWinter(): void {
    this.year = this.clock.year;
    this.quality = this.qualityOf(this.year);
    if (!this.clock.winter) return;
    for (let i = 0; i < BANDS; i++) this.depth[i] = Math.max(this.depth[i], this.baseAt(this.band0 + i * BAND, this.quality));
  }

  /**
   * The snow that belongs to the clock's date, where it has not come about day by day: at the start
   * of a game, and when the calendar is moved by hand.
   */
  private settle(): void {
    const c = this.clock;
    this.year = c.year;
    this.quality = this.qualityOf(c.year);
    this.seenDay = c.day;
    this.laidFor = 0;
    const part = c.part;
    for (let i = 0; i < BANDS; i++) {
      const alt = this.band0 + i * BAND;
      // winter: its base; spring: what is left of it high up; summer: only what never goes; autumn: what has come so far
      const d = part === 'winter' ? this.baseAt(alt, this.quality) : part === 'spring' ? Math.max(0, this.baseAt(alt, this.quality) - 60) : part === 'autumn' ? this.autumnBase(alt) : 0;
      this.depth[i] = Math.max(d, this.firn(alt));
      this.fresh[i] = 0;
      if (part === 'autumn') this.laid[i] = this.autumnBase(alt);
    }
    if (part === 'autumn') this.laidFor = c.year + 1;
  }

  // ───────────────────────────── the outlook ─────────────────────────────

  /** Today and the days after it, as a forecast. `mid` is the altitude the snowfall figure is for. */
  outlook(count: number, mid: number): Outlook[] {
    const out: Outlook[] = [];
    for (let k = 0; k < count; k++) {
      const w = this.day(this.clock.day + k);
      const hours = Math.max(0, w.to - w.from);
      const tMid = w.temp - (mid - this.valley) * LAPSE;
      const snowing = w.precip > 0 && tMid < 0.8;
      const snow = snowing ? w.precip * SNOW_RATE * this.fall * (1 + 0.4 * clamp((mid - this.valley) / 1500, 0, 1)) * hours * 0.9 : 0;
      const rainTo = w.precip > 0 && w.temp > 0.8 ? this.valley + (w.temp - 0.8) / LAPSE : 0;
      let icon: Outlook['icon'] = 'part';
      if (w.regime === 'storm') icon = 'storm';
      else if (w.precip > 0.3) icon = snowing || rainTo <= this.valley ? 'snow' : 'rain';
      else if (w.regime === 'foehn' || w.wind > 55) icon = 'wind';
      else if (w.regime === 'fog') icon = 'fog';
      else if (w.cloud < 0.22) icon = 'sun';
      else if (w.cloud > 0.65) icon = 'cloud';
      const year = Math.floor((w.day - 1) / YEAR_DAYS) + 1;
      const dos = ((w.day - 1) % YEAR_DAYS) + 1;
      out.push({ day: w.day, regime: w.regime, icon, high: w.temp + w.swing, low: w.temp - w.swing, wind: w.wind, snow, rainTo, cloud: w.cloud, winter: winterDay(w.day), ...(w.spell ? { spell: w.spell, spellStarts: this.spells(year).some((s) => s.kind === w.spell && s.from === dos) } : {}) });
    }
    return out;
  }

  /** How today's weather moves people to come or stay at home: 1 is an ordinary day. */
  appeal(mid: number): number {
    const w = this.day(this.clock.day);
    let a = 1;
    if (w.regime === 'clear') a += 0.2;
    else if (w.regime === 'fair') a += 0.08;
    else if (w.regime === 'fog') a -= 0.08;
    else if (w.regime === 'foehn') a -= 0.2;
    else if (w.regime === 'storm') a -= 0.5;
    const hours = Math.max(0, Math.min(17, w.to) - Math.max(8, w.from));
    if (w.precip > 0 && hours > 0) {
      const rain = w.temp - (mid - this.valley) * LAPSE > 0.8;
      a -= (rain ? 0.55 : 0.22) * w.precip * Math.min(1, hours / 5);
    }
    // word of fresh snow gets round
    const fresh = this.freshAt(mid);
    if (fresh > 8 && w.regime !== 'storm') a += Math.min(0.3, fresh / 80);
    if (w.temp < -12) a -= 0.12;
    return clamp(a, 0.25, 1.5);
  }

  serialize(): WeatherSave {
    return { depth: Array.from(this.depth, (v) => Math.round(v * 10) / 10), fresh: Array.from(this.fresh, (v) => Math.round(v * 10) / 10), quality: this.quality, year: this.year, winter: this.clock.winter, ...(this.clock.part === 'autumn' && this.laidFor === this.clock.year + 1 ? { laid: Array.from(this.laid, (v) => Math.round(v * 10) / 10) } : {}) };
  }

  restore(s: WeatherSave | undefined): void {
    if (!s || s.depth?.length !== BANDS) {
      this.settle();
      this.sample();
      return;
    }
    this.depth.set(s.depth);
    this.fresh.set(s.fresh);
    this.quality = s.quality;
    this.year = this.clock.year;
    this.seenDay = this.clock.day;
    // (what the autumn has brought so far is in the snow that was saved; how much of the base that was, an older save does not say)
    this.laidFor = 0;
    if (this.clock.part === 'autumn') {
      this.laidFor = this.clock.year + 1;
      if (s.laid?.length === BANDS) this.laid.set(s.laid);
      else for (let i = 0; i < BANDS; i++) this.laid[i] = this.autumnBase(this.band0 + i * BAND);
    }
    this.sample();
  }
}
