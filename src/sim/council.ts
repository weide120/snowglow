import { mulberry32 } from '../core/rng';
import { SPRING_DAYS, WINTER_DAYS, YEAR_DAYS, isWeekend } from './clock';
import type { Clock } from './clock';
import type { Economy } from './economy';
import { Management, dayInfo, dayWords } from './management';
import { BUILDING_TYPES, BUS_MOST, PARKING_FEES, Resort, Run } from './resort';
import type { Village } from './village';

/**
 * The village council, for those who want it. Five seats speak for the valley's people; each has
 * a goodwill that follows what the resort does to the things that seat cares about, with its
 * reasons written out. They ask for things: the owner can do them, promise them by a day and be
 * held to it, or refuse. The pistes lie on the farmers' meadows at a rent, some land is closed
 * until the council opens it, and what the owner wants from the village is put to a vote on
 * Monday morning: with a gift to the parish, a promise to a seat, or the weight of the valley's
 * biggest investor behind it.
 *
 * It is off unless the owner turns it on. While off there are no seats, no rent, no closed land
 * and no votes, and nothing here touches the game.
 */

// ───────────────────────────── the seats ─────────────────────────────

export type SeatId = 'farmers' | 'innkeepers' | 'families' | 'young' | 'forester';
export const SEAT_ORDER: SeatId[] = ['farmers', 'innkeepers', 'families', 'young', 'forester'];
export const SEATS: Record<SeatId, { name: string; short: string; speaks: string; cares: string }> = {
  farmers: { name: 'The farmers', short: 'Farmers', speaks: 'Alois Gruber, of the Gruberhof', cares: 'Their meadows under the pistes, the rent for them, and grass the cows can have in summer.' },
  innkeepers: { name: 'The innkeepers', short: 'Innkeepers', speaks: 'Rosa Leitner, of the Gasthof zur Post', cares: 'Guests who come past their doors and sleep in their beds, not only in the resort’s.' },
  families: { name: 'The old families', short: 'Old families', speaks: 'Johanna Egger, whose house is the oldest in the village', cares: 'Quiet nights, a road that is not a car park, the church, and a village that stays itself.' },
  young: { name: 'The young', short: 'The young', speaks: 'Lukas Brandner, of the sports club', cares: 'Work at home, somewhere to go in the evening, and skiing they can afford.' },
  forester: { name: 'The forester', short: 'Forester', speaks: 'Matthias Tanner, who has kept these woods for thirty years', cares: 'The forest that holds the slopes, the streams, and game that is left in peace.' },
};

export const WILL_WORD = (g: number): string => (g >= 72 ? 'warm' : g >= 58 ? 'friendly' : g >= 44 ? 'watchful' : g >= 30 ? 'cool' : 'hostile');

export interface Reason {
  text: string;
  value: number;
}
/** Something a seat remembers: it fades. */
interface Memory {
  seat: SeatId;
  value: number;
  text: string;
  day: number;
}

// ───────────────────────────── land ─────────────────────────────

/** What a hectare under a piste or a lift costs a year, by what was agreed. */
export const RENT = [400, 600, 900];
export const RENT_WORD = ['low', 'the usual', 'generous'];

export type ParcelKind = 'forest' | 'meadow' | 'shore';
export interface Parcel {
  id: number;
  kind: ParcelKind;
  name: string;
  x: number;
  z: number;
  r: number;
  open: boolean;
}
const PARCEL: Record<ParcelKind, { name: string; what: string; appeal: Record<SeatId, number> }> = {
  forest: { name: 'The Bannwald', what: 'the old forest that keeps avalanches and stones off the valley', appeal: { farmers: 0, innkeepers: 0.6, families: -1, young: 1, forester: -3 } },
  meadow: { name: 'The Allmend', what: 'the common pasture the farms share', appeal: { farmers: -3, innkeepers: 0.6, families: -0.6, young: 1, forester: 0.5 } },
  shore: { name: 'The lake shore', what: 'the shore of the lake, where nothing has ever been built', appeal: { farmers: 0, innkeepers: 1.4, families: -2, young: 1.5, forester: -1.5 } },
};

// ───────────────────────────── motions ─────────────────────────────

export type MotionKind = 'open' | 'rent' | 'bus' | 'fest' | 'late';
export interface Motion {
  /** 'open:2', 'rent', 'bus', 'fest', 'late' */
  id: string;
  kind: MotionKind;
  title: string;
  lines: string[];
  appeal: Record<SeatId, number>;
  /** what it costs the resort if it passes */
  cost: number;
  /** why it cannot be put now, or '' */
  why: string;
}
/** What is put behind a motion. */
export interface Backing {
  /** a gift to the parish: an index into GIFTS */
  gift: number;
  /** seats whose open request is promised with it */
  promised: SeatId[];
  /** the investor's weight is leant on it */
  lean: boolean;
}
export interface Pending extends Backing {
  id: string;
  title: string;
  moved: number;
  /** the Monday it is voted on */
  sits: number;
  /** the weight that was leant, fixed when it was moved */
  weight: number;
  referendum: boolean;
}
export type Vote = 'for' | 'against' | 'open';
export interface Forecast {
  seats: Record<SeatId, { score: number; vote: Vote }>;
  yes: number;
  no: number;
  open: number;
  /** leant on once too often: the whole valley votes instead, and this share is expected to say yes */
  referendum: boolean;
  share: number;
}

/** A gift to the parish with a motion: what it costs, and how far it moves each seat. */
export const GIFTS = [0, 8000, 20000];
export const GIFT_SWAY = [0, 0.7, 1.4];
/** A promise to a seat moves that seat this far; each point of the investor's weight moves every seat this far. */
export const PROMISE_SWAY = 2;
export const LEAN_SWAY = 0.45;
/** Goodwill counts in a vote: this many points of it are worth one of a motion's own. */
const WILL_PER_POINT = 10;
/** Closer than this either way, a seat has not made up its mind. */
const UNSURE = 0.35;
/** Leaning on the council this often in a year is once too often: the valley votes itself. */
export const LEANS_MOST = 2;
const LEAN_FADES = 16;
/** A pledge to build: how much, by when, and the weight it lends at once. */
export const PLEDGES = [0, 150_000, 300_000];
export const PLEDGE_DAYS = 12;
/** What built in the last year counts as one point of weight; three at most from that. */
const WEIGHT_PER = 150_000;
export const FEST_COST = 6000;
export const FEST_PULL = 0.12;
export const LATE_BARS = 0.25;
export const BUS_SHARE = 0.5;
/** A motion that failed cannot be put again for this many days. */
const AGAIN_AFTER = 8;

// ───────────────────────────── requests and promises ─────────────────────────────

export type AskKind = 'locals' | 'park' | 'evening' | 'bus' | 'nohut' | 'fee' | 'rest' | 'fence' | 'rent' | 'roof' | 'cars' | 'replant' | 'grouse';
export interface Ask {
  key: number;
  kind: AskKind;
  seat: SeatId;
  title: string;
  text: string;
  /** doing it now costs this (0: it costs nothing, or cannot be done with one hand) */
  pay: number;
  /** it can be done at once from here */
  doable: boolean;
  /** it can be promised: by this day */
  due: number;
  asked: number;
  lapses: number;
  runId?: number;
  /** a count to hold the promise against (huts when it was made, car parks) */
  base?: number;
}
export interface Vow {
  key: number;
  kind: AskKind;
  seat: SeatId;
  title: string;
  made: number;
  due: number;
  runId?: number;
  base?: number;
}
/** What granting, keeping, breaking and refusing are worth to the seat that asked. */
const GRANT = 8;
const VOW_NOW = 2.5;
const VOW_KEPT = 7;
const VOW_BROKEN = -14;
const REFUSE = -4;
// (no answer at all is taken worse than an honest no)
const UNANSWERED = -6;
/** What the others think of a broken word. */
const BROKEN_ALL = -3;

export interface CouncilDay {
  visitors: number;
  /** of them, those who came past the villagers' doors */
  through: number;
  /** cars that found no place and drove on */
  turned: number;
  winter: boolean;
}

export interface CouncilSave {
  on?: boolean;
  since?: number;
  goodwill?: number[];
  events?: [number, number, string, number][];
  parcels?: Parcel[];
  rent?: number;
  asks?: Ask[];
  promises?: Vow[];
  pending?: Pending | null;
  results?: [number, string, string][];
  leans?: number;
  leanDay?: number;
  pledge?: [number, number, number] | null;
  pledgeBan?: number;
  busUntil?: number;
  late?: boolean;
  fest?: number;
  felled?: number;
  share?: number;
  turned?: number;
  lastAsk?: number;
  askedOn?: [string, number][];
  blocked?: [string, number][];
  nextKey?: number;
  huts?: number;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const euro = (v: number) => `€ ${Math.round(v).toLocaleString('en')}`;
const FOOD = ['kiosk', 'hut', 'restaurant'];
/** The forester is one man; the other seats are many. */
const they = (seat: SeatId, many: string, one: string): string => `${SEATS[seat].name} ${seat === 'forester' ? one : many}`;
/** A title inside a sentence: its first letter small, the names in it left alone. */
const inline = (t: string): string => (/^(A|An|The|No|Somewhere|Fences|Shingles|Young|Fewer|Peace)\b/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
/** Names in a row: a, b and c. */
const listed = (names: string[]): string => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

export class Council {
  on = false;
  goodwill: Record<SeatId, number> = { farmers: 50, innkeepers: 50, families: 50, young: 50, forester: 50 };
  parcels: Parcel[] = [];
  /** the rent for the meadows: an index into RENT */
  rent = 1;
  asks: Ask[] = [];
  promises: Vow[] = [];
  pending: Pending | null = null;
  /** the last votes, newest first */
  results: { day: number; text: string; tone: '' | 'good' | 'warn' | 'bad' }[] = [];
  /** times the investor's weight was leant on the council lately */
  leans = 0;
  /** a pledge to build: its size (an index into PLEDGES), the day it falls due, what had been built when it was given */
  pledge: { level: number; due: number; base: number } | null = null;
  /** no pledge is believed before this day */
  pledgeBan = 0;
  /** the parish shares the ski bus until this day */
  busUntil = 0;
  /** the bars may stay open until two */
  late = false;
  /** the day of the village festival, or 0 */
  fest = 0;
  /** hectares of forest felled that the forester still holds against the resort */
  felled = 0;
  news: (text: string, tone?: '' | 'good' | 'warn' | 'bad') => void = () => {};
  /** called when closed land changes: the picture draws it */
  onParcels: (() => void) | null = null;
  private events: Memory[] = [];
  private since = 0;
  private share = 1;
  private turned = 0;
  private lastAsk = -9;
  private leanDay = 0;
  private askedOn = new Map<string, number>();
  private blocked = new Map<string, number>();
  private nextKey = 1;
  private readonly resort: Resort;
  private readonly clock: Clock;
  private readonly eco: Economy;
  private readonly manage: Management;
  private readonly village: Village;
  private readonly seed: number;

  constructor(resort: Resort, clock: Clock, eco: Economy, manage: Management, village: Village, seed: number) {
    this.resort = resort;
    this.clock = clock;
    this.eco = eco;
    this.manage = manage;
    this.village = village;
    this.seed = seed;
  }

  // ───────────────────────────── on and off ─────────────────────────────

  /** Turn the council on or off. The first time it sits, the closed land is marked out around what stands already. */
  setOn(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    if (on) {
      if (!this.since) {
        this.since = this.clock.day;
        this.found();
        for (const s of SEAT_ORDER) this.goodwill[s] = this.target(s);
        this.resort.felledSince = 0;
        this.resort.boughtSince = 0;
      }
      this.news(`The village council sits: five seats, and a vote every Monday. ${this.parcels.length ? `${listed(this.parcels.map((p, k) => (k ? p.name.replace(/^The /, 'the ') : p.name)))} ${this.parcels.length === 1 ? 'is' : 'are'} closed to building until it says otherwise. ` : ''}${this.hectares > 0 ? 'The pistes lie on the farmers’ meadows' : 'What is built on the farmers’ meadows will lie there'} at ${euro(RENT[this.rent])} a hectare a year`, '');
    }
    this.apply();
    this.onParcels?.();
  }

  /** Put what the council has decided where the rest of the game reads it. */
  apply(): void {
    const live = this.on;
    this.resort.reserved = live && this.parcels.some((p) => !p.open) ? (x, z, r) => this.heldAt(x, z, r) : null;
    this.eco.busShare = live && this.clock.day <= this.busUntil ? BUS_SHARE : 0;
    this.eco.lateBars = live && this.late ? LATE_BARS : 0;
  }

  /** The name of closed land a circle touches, or null. */
  heldAt(x: number, z: number, r: number): string | null {
    for (const p of this.parcels) if (!p.open && Math.hypot(x - p.x, z - p.z) < p.r + r) return p.name;
    return null;
  }

  /** How many think of coming, against a day without a council: a village that speaks well or ill of the resort, and a festival. */
  get visitorsFactor(): number {
    if (!this.on) return 1;
    const m = this.mean;
    return (m >= 68 ? 1.03 : m <= 32 ? 0.95 : 1) * (this.fest === this.clock.day ? 1 + FEST_PULL : 1);
  }
  get mean(): number {
    return SEAT_ORDER.reduce((a, s) => a + this.goodwill[s], 0) / SEAT_ORDER.length;
  }

  // ───────────────────────────── closed land ─────────────────────────────

  /** Mark out the land that needs the council's leave: where nothing of the resort stands yet. */
  private found(): void {
    const r = this.resort;
    const w = r.world;
    const v = w.village;
    const half = w.size / 2;
    const rnd = mulberry32((this.seed * 7919 + 313) >>> 0);
    /** distance from a point to the nearest thing that stands */
    const near = (x: number, z: number): number => {
      let d = Math.hypot(x - v.x, z - v.z) - v.r;
      for (const run of r.runs) for (let i = 0; i < run.count; i += 3) d = Math.min(d, Math.hypot(run.line[i * 3] - x, run.line[i * 3 + 2] - z) - run.width / 2);
      for (const l of r.lifts) {
        for (let k = 0; k + 1 < l.stations.length; k++) {
          const a = l.stations[k];
          const b = l.stations[k + 1];
          for (let t = 0; t <= 1; t += 0.1) d = Math.min(d, Math.hypot(a.x + (b.x - a.x) * t - x, a.z + (b.z - a.z) * t - z));
        }
      }
      for (const b of r.buildings) d = Math.min(d, Math.hypot(b.x - x, b.z - z) - BUILDING_TYPES[b.kind].radius);
      for (const h of w.houses) d = Math.min(d, Math.hypot(h.x - x, h.z - z) - 12);
      return d;
    };
    const wooded = (x: number, z: number, rad: number): number => {
      let s = 0;
      let n = 0;
      for (let a = 0; a < 8; a++) {
        for (const q of [0.35, 0.8]) {
          s += r.forestAt(x + Math.cos((a / 8) * Math.PI * 2) * rad * q, z + Math.sin((a / 8) * Math.PI * 2) * rad * q) > 0.3 ? 1 : 0;
          n++;
        }
      }
      return s / n;
    };
    const lake = w.lake;
    const wet = (x: number, z: number, rad: number) => lake.rx > 0 && Math.hypot((x - lake.x) / (lake.rx * 1.3 + rad), (z - lake.z) / (lake.rz * 1.3 + rad)) < 1;
    const pick = (kind: 'forest' | 'meadow', rad: number): { x: number; z: number } | null => {
      let best: { x: number; z: number; s: number } | null = null;
      for (let d = 320; d <= 1500; d += 60) {
        const n = Math.round((2 * Math.PI * d) / 90);
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2 + rnd() * 0.1;
          const x = v.x + Math.cos(a) * d;
          const z = v.z + Math.sin(a) * d;
          if (Math.abs(x) > half - rad - 60 || Math.abs(z) > half - rad - 60 || wet(x, z, rad)) continue;
          const clear = near(x, z);
          // (it has to lie where the owner would want to build next: near what stands, not on it)
          if (clear < rad + 40 || clear > rad + 420) continue;
          if (this.parcels.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + rad + 120)) continue;
          const f = wooded(x, z, rad);
          const y = w.heightAt(x, z);
          const slope = w.slopeAt(x, z);
          let s: number;
          if (kind === 'forest') {
            if (f < 0.75 || y < v.y + 40) continue;
            s = f * 2 + Math.min(1, (y - v.y) / 300) - clear / 600;
          } else {
            if (f > 0.2 || slope > 0.42) continue;
            s = (1 - f) * 2 - Math.abs(slope - 0.2) * 2 - clear / 500;
          }
          s += rnd() * 0.2;
          if (!best || s > best.s) best = { x, z, s };
        }
      }
      return best;
    };
    this.parcels = [];
    const forest = pick('forest', 230);
    if (forest) this.parcels.push({ id: 1, kind: 'forest', name: PARCEL.forest.name, x: forest.x, z: forest.z, r: 230, open: false });
    const meadow = pick('meadow', 190);
    if (meadow) this.parcels.push({ id: 2, kind: 'meadow', name: PARCEL.meadow.name, x: meadow.x, z: meadow.z, r: 190, open: false });
    // the lake shore, where there is a lake and nothing stands by it
    if (lake.rx > 40 && Math.abs(lake.x) < half - 200 && Math.abs(lake.z) < half - 200) {
      const rad = Math.max(lake.rx, lake.rz) * 1.3 + 70;
      if (near(lake.x, lake.z) > rad + 30) this.parcels.push({ id: 3, kind: 'shore', name: PARCEL.shore.name, x: lake.x, z: lake.z, r: rad, open: false });
    }
  }

  // ───────────────────────────── rent ─────────────────────────────

  /** Hectares of the farmers' land under the resort's pistes, trails and lift lines. */
  get hectares(): number {
    let m2 = 0;
    for (const r of this.resort.runs) m2 += r.length * (r.trail ? 3 : r.width);
    for (const l of this.resort.lifts) m2 += l.length * 10;
    return m2 / 10_000;
  }
  get rentYear(): number {
    return this.hectares * RENT[this.rent];
  }

  // ───────────────────────────── goodwill ─────────────────────────────

  /** Something that happened in the valley, for a seat to remember (a race, say). Nothing while the council does not sit. */
  remember(seat: SeatId, value: number, text: string): void {
    if (this.on) this.note(seat, value, text);
  }
  private note(seat: SeatId, value: number, text: string): void {
    this.events.push({ seat, value, text, day: this.clock.day });
  }
  private noteAll(value: number, text: string, but?: SeatId): void {
    for (const s of SEAT_ORDER) if (s !== but) this.note(s, value, text);
  }
  /** What a remembered thing still counts for: it fades over a season. */
  private faded(m: Memory): number {
    return m.value * Math.pow(0.965, Math.max(0, this.clock.day - m.day));
  }

  /** What stands between a seat and the resort today, as it is: the lasting things first, then what is remembered. */
  reasons(seat: SeatId): Reason[] {
    const r = this.resort;
    const out: Reason[] = [];
    const add = (value: number, text: string) => {
      if (Math.abs(value) >= 0.5) out.push({ value, text });
    };
    const own = r.buildings.filter((b) => !b.owner && b.open);
    const pistes = r.runs.filter((x) => !x.trail);
    const localsPass = this.manage.locals || (this.manage.localsSold?.year === this.clock.year && this.clock.winter);
    const v = r.world.village;
    const nearVillage = (b: { x: number; z: number }) => Math.hypot(b.x - v.x, b.z - v.z) < v.r + 420;
    const lit = pistes.filter((x) => x.lights && x.lightsOn).length;
    const heli = own.filter((b) => b.supply === 'helicopter' && BUILDING_TYPES[b.kind].role === 'food').length;
    if (seat === 'farmers') {
      add([-7, 0, 7][this.rent], `the rent for their meadows is ${RENT_WORD[this.rent]}: ${euro(RENT[this.rent])} a hectare`);
      const ha = this.hectares;
      add(-Math.min(8, ha / 4), `${Math.round(ha)} hectares of their land lie under pistes and lifts`);
      const rested = pistes.filter((x) => x.summerUse === 'rest').length;
      add(Math.min(6, rested * 2), `${rested} ${rested === 1 ? 'piste is' : 'pistes are'} left to the cows in summer`);
      const bikes = pistes.filter((x) => x.summerUse === 'bike' || x.summerUse === 'both').length;
      add(-Math.min(5, bikes * 1.5), `bikes go down ${bikes} of their pastures in summer`);
      if (localsPass) add(3, 'the locals’ pass: their children ski for little');
    } else if (seat === 'innkeepers') {
      add((this.share - 0.6) * 12, this.share >= 0.95 ? 'nearly every visitor comes past their doors' : this.share < 0.05 ? 'hardly a visitor comes past their doors' : `${Math.round(this.share * 100)} in 100 visitors come past their doors`);
      let ownBeds = 0;
      let theirs = 0;
      for (const b of r.buildings) {
        const t = BUILDING_TYPES[b.kind];
        if (t.role !== 'beds' || !b.open) continue;
        if (b.owner) theirs += t.places;
        else ownBeds += t.places;
      }
      if (ownBeds > 0) add(-Math.min(8, (ownBeds / Math.max(60, ownBeds + theirs)) * 10), `the resort has ${ownBeds} beds of its own beside their ${theirs}`);
      const huts = own.filter((b) => FOOD.includes(b.kind)).length;
      if (huts > 2) add(-Math.min(5, (huts - 2) * 1.2), `${huts} huts and restaurants of the resort’s own keep people on the mountain at midday`);
      if (r.busLine()) add(2, 'the ski bus brings people into the village');
      if (r.transport.fee >= 2) add(-3, `the parking fee of ${euro(PARKING_FEES[r.transport.fee])} keeps day guests away`);
      if (this.manage.peak > 0) add(-this.manage.peak * 1.5, 'the weekend surcharge has their guests grumbling');
      if (this.eco.tour) add(-2, 'a tour operator’s parties sleep in the resort’s houses, not theirs');
    } else if (seat === 'families') {
      const bars = own.filter((b) => b.kind === 'apres' && nearVillage(b)).length;
      add(-Math.min(8, bars * 4), `music from ${bars === 1 ? 'the après-ski bar' : `${bars} après-ski bars`} by the village`);
      if (this.late) add(-4, 'the bars are open until two');
      if (lit) add(-Math.min(4, lit * 2), `floodlights over the valley until nine on ${lit} ${lit === 1 ? 'run' : 'runs'}`);
      add(-Math.min(6, this.turned / 30), `about ${Math.round(this.turned / 10) * 10} cars a day find no place and turn in the village`);
      if (own.some((b) => b.kind === 'chapel')) add(5, 'the chapel on the mountain');
      const trades = this.village.trades.filter((t) => t.open).length;
      add(Math.min(5, trades), `${trades} ${trades === 1 ? 'family makes' : 'families make'} a living under their own roof`);
      if (localsPass) add(3, 'the locals’ pass');
      if (heli) add(-3, 'the helicopter over the roofs with supplies');
    } else if (seat === 'young') {
      const jobs = r.lifts.length * 4 + own.filter((b) => b.kind !== 'parking' && b.kind !== 'bridge').length * 3;
      add(Math.min(8, jobs / 6), `about ${jobs} jobs at the resort`);
      if (own.some((b) => b.kind === 'staff')) add(4, 'the staff house: somewhere of their own to live');
      const evening = lit > 0 || r.buildings.some((b) => b.kind === 'apres' && b.open);
      if (evening) add(3 + (this.late ? 2 : 0), this.late ? 'somewhere to go in the evening, and open late' : 'somewhere to go in the evening');
      else add(-4, 'nothing to do after dark');
      if (pistes.some((x) => x.feature === 'park')) add(3, 'the snow park');
      if (localsPass) add(5, 'the locals’ pass');
      else add(-2, 'a day pass is a day’s wages to them');
      const bikeRuns = pistes.filter((x) => x.summerUse === 'bike' || x.summerUse === 'both').length;
      if (bikeRuns) add(Math.min(3, bikeRuns * 1.5), 'bike trails in summer');
    } else {
      add(-Math.min(12, this.felled * 2), `${this.felled.toFixed(1)} hectares of forest felled for runs and lifts`);
      const opened = this.parcels.find((p) => p.kind === 'forest' && p.open);
      if (opened) add(-5, `${opened.name} is open to building`);
      const rested = pistes.filter((x) => x.summerUse === 'rest').length;
      add(Math.min(4, rested), `${rested} ${rested === 1 ? 'piste is' : 'pistes are'} left in peace in summer`);
      if (lit) add(-Math.min(4, lit * 2), 'game does not rest under floodlights');
      if (heli) add(-4, 'supplies flown in by helicopter');
      const guns = pistes.filter((x) => x.cannons).reduce((a, x) => a + x.length, 0);
      const pond = own.some((b) => b.kind === 'reservoir');
      if (guns > 0 && !pond) add(-Math.min(4, guns / 600), 'water for the cannons is taken from the streams');
      if (guns > 0 && pond) add(2, 'the reservoir spares the streams');
      if (own.some((b) => b.kind === 'blast')) add(2, 'the slopes above the forest are blasted in time');
    }
    for (const m of this.events) if (m.seat === seat) add(this.faded(m), m.text);
    return out.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  }

  /** Where a seat's goodwill is heading. */
  target(seat: SeatId): number {
    return clamp(50 + this.reasons(seat).reduce((a, x) => a + x.value, 0), 3, 97);
  }

  // ───────────────────────────── the investor's weight ─────────────────────────────

  private builtSince(day: number): number {
    let sum = this.eco.today.built;
    for (const d of this.eco.days) if (d.day >= day) sum += d.built;
    return sum;
  }
  /** The resort's weight in the valley, 0 to 5: what it built in the last year, and what it has pledged to build. */
  get weight(): number {
    const built = Math.min(3, this.builtSince(this.clock.day - YEAR_DAYS) / WEIGHT_PER);
    return Math.round((built + (this.pledge ? this.pledge.level : 0)) * 2) / 2;
  }
  /** Whether a pledge would be believed now. */
  get canPledge(): boolean {
    return this.on && !this.pledge && this.clock.day >= this.pledgeBan;
  }
  /** Pledge to build for so much within twelve days: weight at once, and a reckoning if it is not kept. */
  givePledge(level: number): boolean {
    if (!this.canPledge || level < 1 || level >= PLEDGES.length) return false;
    this.pledge = { level, due: this.clock.day + PLEDGE_DAYS, base: this.eco.today.built };
    this.news(`Pledged to the council: ${euro(PLEDGES[level])} of building within ${PLEDGE_DAYS} days. It listens differently to someone who puts that on the table`, '');
    return true;
  }
  /** How much of the pledge is built. */
  get pledgeBuilt(): number {
    // (what was already built on the day of the pledge, before it was given, does not count)
    return this.pledge ? this.builtSince(this.pledge.due - PLEDGE_DAYS) - this.pledge.base : 0;
  }

  // ───────────────────────────── motions ─────────────────────────────

  /** The Monday the council next sits: never today. */
  get nextSitting(): number {
    let d = this.clock.day + 1;
    while ((d - 1) % 7 !== 0) d++;
    return d;
  }

  /** What can be put to the council as things stand. */
  motions(): Motion[] {
    const out: Motion[] = [];
    const day = this.clock.day;
    const block = (id: string) => {
      const until = this.blocked.get(id) ?? 0;
      return this.pending ? (this.pending.id === id ? 'It is before the council' : 'One motion at a time: another is before the council') : day < until ? `Voted down: it can be put again in ${until - day} ${until - day === 1 ? 'day' : 'days'}` : '';
    };
    for (const p of this.parcels) {
      if (p.open) continue;
      const def = PARCEL[p.kind];
      out.push({ id: `open:${p.id}`, kind: 'open', title: `Open ${p.name.replace(/^The /, 'the ')} to building`, lines: [`${def.what[0].toUpperCase()}${def.what.slice(1)}. Once it is open, runs, lifts and houses can be planned there like anywhere else.`], appeal: def.appeal, cost: 0, why: block(`open:${p.id}`) });
    }
    if (this.rent > 0 && this.hectares > 0) {
      out.push({ id: 'rent', kind: 'rent', title: `Lower the rent for the meadows to ${euro(RENT[this.rent - 1])} a hectare`, lines: [`It is ${euro(RENT[this.rent])} now: ${euro(this.rentYear)} a year for ${Math.round(this.hectares)} hectares. The farmers will not forget who asked.`], appeal: { farmers: -3.5, innkeepers: 0.4, families: -1, young: 0.2, forester: 0 }, cost: 0, why: block('rent') });
    }
    // (a bus only costs where it has a line to drive: a second way in on the road)
    if (this.resort.busLine() && day > this.busUntil) {
      out.push({ id: 'bus', kind: 'bus', title: 'The parish pays half of the ski bus', lines: ['For a year. The bus brings guests to the village and takes cars off its road, so there is something in it for the parish too.'], appeal: { farmers: -1, innkeepers: 2, families: 0.6, young: 0.2, forester: 0.3 }, cost: 0, why: block('bus') });
    }
    if ((!this.fest || this.fest < day) && this.resort.lifts.length > 0) {
      out.push({ id: 'fest', kind: 'fest', title: 'A village festival at the foot of the lifts', lines: [`On the first Saturday or Sunday after the vote. The resort pays ${euro(FEST_COST)} for the band, the tent and the fireworks; about an eighth more people come that day, and the young and the innkeepers remember it.`], appeal: { farmers: 0.3, innkeepers: 2, families: -0.8, young: 2.2, forester: -0.6 }, cost: FEST_COST, why: block('fest') });
    }
    const bars = this.resort.buildings.filter((b) => b.kind === 'apres' && b.open).length;
    if (!this.late && bars > 0) {
      out.push({ id: 'late', kind: 'late', title: 'Let the bars stay open until two', lines: [`An après-ski bar takes about a quarter more in an evening. ${bars === 1 ? 'There is one' : `There are ${bars}`} in the valley.`], appeal: { farmers: -0.5, innkeepers: 1.6, families: -3, young: 2.5, forester: 0 }, cost: 0, why: block('late') });
    }
    return out;
  }

  /** How each seat would vote today on a motion with this behind it. */
  forecast(m: Motion, b: Backing, weight = this.weight): Forecast {
    const seats = {} as Forecast['seats'];
    let yes = 0;
    let no = 0;
    let open = 0;
    for (const s of SEAT_ORDER) {
      const score = (this.goodwill[s] - 50) / WILL_PER_POINT + m.appeal[s] + GIFT_SWAY[b.gift] + (b.promised.includes(s) ? PROMISE_SWAY : 0) + (b.lean ? weight * LEAN_SWAY : 0);
      const vote: Vote = score > UNSURE ? 'for' : score < -UNSURE ? 'against' : 'open';
      seats[s] = { score, vote };
      if (vote === 'for') yes++;
      else if (vote === 'against') no++;
      else open++;
    }
    const referendum = b.lean && this.leans >= LEANS_MOST;
    // the whole valley: how it thinks of the resort, less what it thinks of being pushed, and a gift counts for little
    const share = clamp(0.5 + (this.mean - 50) / 110 + SEAT_ORDER.reduce((a, s) => a + m.appeal[s], 0) / 60 - 0.035 * (this.leans + 1) + GIFT_SWAY[b.gift] * 0.02, 0.05, 0.95);
    return { seats, yes, no, open, referendum, share };
  }

  /** The asks of a seat that could be promised with a motion. */
  promisable(seat: SeatId): Ask | null {
    return this.asks.find((a) => a.seat === seat && a.due > 0) ?? null;
  }

  /** Put a motion before the council. The gift is paid now and is not given back. */
  move(id: string, b: Backing): string {
    if (!this.on) return 'The council does not sit';
    const m = this.motions().find((x) => x.id === id);
    if (!m) return 'That cannot be put';
    if (m.why) return m.why;
    const gift = clamp(Math.round(b.gift), 0, GIFTS.length - 1);
    const promised = b.promised.filter((s) => this.promisable(s));
    const weight = this.weight;
    const lean = b.lean && weight > 0;
    if (GIFTS[gift] > 0) {
      this.eco.pay('parish', GIFTS[gift]);
      this.noteAll(gift * 1.2, `${euro(GIFTS[gift])} for the parish with a motion`);
    }
    for (const s of promised) {
      const a = this.promisable(s);
      if (a) this.vow(a.key);
    }
    const referendum = lean && this.leans >= LEANS_MOST;
    if (lean) {
      this.leans++;
      this.leanDay = this.clock.day;
    }
    this.pending = { id, title: m.title, gift, promised, lean, moved: this.clock.day, sits: this.nextSitting, weight, referendum };
    const when = dayInfo(this.pending.sits);
    this.news(referendum ? `“${m.title}”: the council will not be leant on a third time in a year. The whole valley votes on ${when.weekday}` : `“${m.title}” is before the council: it votes on ${when.weekday} morning`, referendum ? 'warn' : '');
    return '';
  }
  /** Take the motion back before the vote. What was given stays given. */
  withdraw(): void {
    this.pending = null;
  }

  private vote(): void {
    const p = this.pending;
    if (!p) return;
    this.pending = null;
    const m = this.motions().find((x) => x.id === p.id);
    if (!m) {
      // (what it was about is no longer there: the bus has no line, the bar is shut)
      this.news(`“${p.title}” has lapsed: there is nothing left to vote on`, '');
      return;
    }
    const f = this.forecast(m, p, p.weight);
    const rnd = mulberry32((this.seed * 613 + this.clock.day * 9973) >>> 0);
    let passed: boolean;
    let how: string;
    const against: SeatId[] = [];
    if (p.referendum) {
      const share = clamp(f.share + (rnd() - 0.5) * 0.08, 0.02, 0.98);
      passed = share > 0.5;
      how = `the valley voted, ${Math.round(share * 100)} in 100 for it`;
    } else {
      let yes = 0;
      for (const s of SEAT_ORDER) {
        const v = f.seats[s];
        const says = v.vote === 'for' || (v.vote === 'open' && rnd() < 0.5 + (v.score / UNSURE) * 0.5);
        if (says) yes++;
        else against.push(s);
      }
      passed = yes >= 3;
      how = `${yes} to ${5 - yes}`;
    }
    if (passed) {
      this.carry(m);
      // those who were outvoted mind it; the more so where weight was used
      for (const s of against) this.note(s, p.lean ? -3.5 : -2, `outvoted on “${m.title}”`);
      if (p.referendum) this.leans = 1;
    } else {
      this.blocked.set(m.id, this.clock.day + AGAIN_AFTER);
      if (p.lean) this.noteAll(p.referendum ? -4 : -1.5, p.referendum ? 'the resort tried to push the valley, and lost' : 'the resort leant on the council');
      if (p.referendum) this.leans = 1;
    }
    const text = `“${m.title}”: ${passed ? 'carried' : 'voted down'}, ${how}${passed || !against.length ? '' : ` (against: ${against.map((s) => SEATS[s].short.toLowerCase()).join(', ')})`}`;
    this.results.unshift({ day: this.clock.day, text, tone: passed ? 'good' : 'warn' });
    this.results.length = Math.min(this.results.length, 6);
    this.news(`The council has voted. ${text}`, passed ? 'good' : 'warn');
  }

  /** A motion has passed: what follows from it. */
  private carry(m: Motion): void {
    const day = this.clock.day;
    if (m.kind === 'open') {
      const p = this.parcels.find((x) => `open:${x.id}` === m.id);
      if (p) p.open = true;
      this.onParcels?.();
    } else if (m.kind === 'rent') {
      this.rent = Math.max(0, this.rent - 1);
    } else if (m.kind === 'bus') {
      this.busUntil = day + YEAR_DAYS;
    } else if (m.kind === 'fest') {
      this.eco.pay('parish', FEST_COST);
      let d = day;
      while (!isWeekend(d)) d++;
      this.fest = d;
    } else if (m.kind === 'late') {
      this.late = true;
    }
    this.apply();
  }

  /** Back to closing at midnight: the owner's own doing, and no vote is needed for it. */
  endLate(): void {
    if (!this.late) return;
    this.late = false;
    this.note('families', 3, 'the bars close at midnight again');
    this.apply();
  }
  /** Pay the farmers more than was agreed: no vote is needed to be generous. */
  raiseRent(): void {
    if (this.rent >= RENT.length - 1) return;
    this.rent++;
    this.note('farmers', 3, 'the resort raised the rent of its own accord');
  }

  // ───────────────────────────── what they ask ─────────────────────────────

  private ownFood(): number {
    return this.resort.buildings.filter((b) => !b.owner && FOOD.includes(b.kind)).length;
  }
  private carParks(): number {
    return this.resort.buildings.filter((b) => b.kind === 'parking' && b.open).length;
  }
  /** The run nearest the valley, or the highest: the ones a farmer or a forester would name. */
  private runBy(high: boolean): Run | null {
    let best: Run | null = null;
    let at = 0;
    for (const r of this.resort.runs) {
      if (r.trail || r.summerUse === 'rest' || this.promises.some((v) => v.runId === r.id) || this.asks.some((a) => a.runId === r.id)) continue;
      let y = 0;
      for (let i = 0; i < r.count; i++) y += r.line[i * 3 + 1] / r.count;
      if (!best || (high ? y > at : y < at)) {
        best = r;
        at = y;
      }
    }
    return best;
  }

  /** What could be asked today, by whom. */
  private candidates(): Omit<Ask, 'key' | 'asked' | 'lapses'>[] {
    const r = this.resort;
    const c = this.clock;
    const day = c.day;
    const out: Omit<Ask, 'key' | 'asked' | 'lapses'>[] = [];
    const left = c.seasonDays - c.dayOfSeason;
    const seasonEnd = day + left;
    const pistes = r.runs.filter((x) => !x.trail);
    if (c.winter && !this.manage.locals && left >= 5) out.push({ kind: 'locals', seat: 'young', title: 'A pass the valley can afford', text: 'A day pass is a day’s wages here. Offer the locals’ pass, so that those who grew up under the mountain can ski on it.', pay: 0, doable: true, due: day + 5 });
    if (c.winter && left >= 8 && !pistes.some((x) => x.feature === 'park') && pistes.some((x) => !x.feature && (x.cls === 1 || x.cls === 2))) out.push({ kind: 'park', seat: 'young', title: 'A snow park', text: 'Kickers and rails on one of the blue or red runs: it is what their friends drive to the next valley for.', pay: 0, doable: false, due: Math.min(seasonEnd, day + 10) });
    if (c.winter && left >= 8 && !pistes.some((x) => x.lights) && !r.buildings.some((b) => b.kind === 'apres' && b.open)) out.push({ kind: 'evening', seat: 'young', title: 'Somewhere to go in the evening', text: 'After dark there is the television. Floodlights on a run, or a bar at the foot of the lifts: either would do.', pay: 0, doable: false, due: Math.min(seasonEnd, day + 10) });
    if (r.transport.buses === 0 && this.carParks() > 0) out.push({ kind: 'bus', seat: 'innkeepers', title: 'A ski bus to the village', text: 'People who park out by the road never see the village. Put a ski bus on the line.', pay: 0, doable: true, due: day + 4 });
    if (c.winter && left >= 8 && this.village.venues.some((b) => FOOD.includes(b.kind) && b.open)) out.push({ kind: 'nohut', seat: 'innkeepers', title: 'No new hut of your own this winter', text: 'Their kitchens live on the midday trade. Promise to build no further hut or restaurant of the resort’s own before the winter is out.', pay: 0, doable: false, due: seasonEnd, base: this.ownFood() });
    if (r.transport.fee >= 2) out.push({ kind: 'fee', seat: 'innkeepers', title: 'A lower parking fee', text: `At ${euro(PARKING_FEES[r.transport.fee])} a car, day guests drive past. Bring it down to ${euro(PARKING_FEES[1])}.`, pay: 0, doable: true, due: 0 });
    // (the summer begins once the three days of spring are over)
    const summerNear = (c.winter && c.dayOfSeason >= WINTER_DAYS - 9) || (!c.winter && c.dayOfSeason <= 3 + SPRING_DAYS);
    const summerMid = c.winter ? day - c.dayOfSeason + WINTER_DAYS + SPRING_DAYS + 6 : day - c.dayOfSeason + SPRING_DAYS + 6;
    if (summerNear) {
      const low = this.runBy(false);
      if (low) out.push({ kind: 'rest', seat: 'farmers', title: `${low.name} for the cows this summer`, text: `Leave ${low.name} alone in summer: no walkers, no bikes. The grass there is the best they have.`, pay: 0, doable: true, due: summerMid, runId: low.id });
      const high = this.runBy(true);
      if (high && high !== low) out.push({ kind: 'grouse', seat: 'forester', title: `Peace on ${high.name} this summer`, text: `The black grouse breed along ${high.name}. Rest it in summer: no walkers, no bikes.`, pay: 0, doable: true, due: summerMid, runId: high.id });
    }
    if (pistes.length >= 3) out.push({ kind: 'fence', seat: 'farmers', title: 'Fences and gates', text: 'Where the pistes cross the pastures the fences come down every autumn and are put up every spring, by them. Pay for gates that open.', pay: 9000, doable: true, due: 0 });
    if (this.rent < RENT.length - 1 && this.goodwill.farmers < 45) out.push({ kind: 'rent', seat: 'farmers', title: 'A fairer rent', text: `${euro(RENT[this.rent])} a hectare was agreed when the resort was two lifts. They ask ${euro(RENT[this.rent + 1])}.`, pay: 0, doable: true, due: 0 });
    if (day - this.since >= 4) out.push({ kind: 'roof', seat: 'families', title: 'Shingles for the church roof', text: 'The roof of the church has let in water for three winters. The parish asks the resort to pay for new larch shingles.', pay: 12000, doable: true, due: 0 });
    if (this.turned >= 25 && r.transport.buses < BUS_MOST) out.push({ kind: 'cars', seat: 'families', title: 'Fewer cars in the village', text: `About ${Math.round(this.turned / 10) * 10} cars a day find the car parks full and turn round between the houses. Another car park by the road, or another ski bus, within the week.`, pay: 0, doable: false, due: day + 7, base: this.carParks() * 10 + r.transport.buses });
    if (this.felled >= 0.5) out.push({ kind: 'replant', seat: 'forester', title: 'Young trees for old', text: `${this.felled.toFixed(1)} hectares went for runs and lifts. Pay for larch and spruce along the new edges, so that the wind does not take the rest.`, pay: Math.max(2000, Math.round((this.felled * 2500) / 500) * 500), doable: true, due: 0 });
    return out;
  }

  /** Whether a promise is kept as things stand. */
  private kept(v: { kind: AskKind; runId?: number; base?: number }): boolean {
    const r = this.resort;
    const pistes = r.runs.filter((x) => !x.trail);
    switch (v.kind) {
      case 'locals':
        return this.manage.locals;
      case 'park':
        return pistes.some((x) => x.feature === 'park');
      case 'evening':
        return pistes.some((x) => x.lights) || r.buildings.some((b) => b.kind === 'apres' && b.open);
      case 'bus':
        return r.transport.buses > 0;
      case 'nohut':
        return this.ownFood() <= (v.base ?? 0);
      case 'fee':
        return r.transport.fee <= 1;
      case 'rest':
      case 'grouse':
        return r.runs.find((x) => x.id === v.runId)?.summerUse === 'rest' || !r.runs.some((x) => x.id === v.runId);
      case 'cars':
        return this.carParks() * 10 + r.transport.buses > (v.base ?? 0);
      default:
        return true;
    }
  }
  /** A promise that is kept by not doing something holds until its day; the others are kept the moment the thing is there. */
  static holds(kind: AskKind): boolean {
    return kind === 'nohut' || kind === 'rest' || kind === 'grouse';
  }

  /** Do what is asked, now. */
  grant(key: number): string {
    const a = this.asks.find((x) => x.key === key);
    if (!a || !a.doable) return 'That cannot be done from here';
    const r = this.resort;
    if (a.pay > 0) this.eco.pay('parish', a.pay);
    let then = '';
    if (a.kind === 'locals') this.manage.setLocals(true);
    else if (a.kind === 'bus') r.setTransport({ buses: 1 });
    else if (a.kind === 'fee') r.setTransport({ fee: 1 });
    else if (a.kind === 'rest' || a.kind === 'grouse') {
      if (a.runId !== undefined) r.setSummerUse(a.runId, 'rest');
      // (said and done is still a word given: it has to hold until the summer is half over)
      this.promises.push({ key: a.key, kind: a.kind, seat: a.seat, title: a.title, made: this.clock.day, due: a.due, runId: a.runId });
      then = ' It is held to until the summer is half over.';
    } else if (a.kind === 'rent') this.rent = Math.min(RENT.length - 1, this.rent + 1);
    else if (a.kind === 'replant') this.felled *= 0.3;
    this.asks = this.asks.filter((x) => x !== a);
    this.note(a.seat, a.kind === 'rest' || a.kind === 'grouse' ? GRANT - VOW_KEPT + VOW_NOW : GRANT, `asked for and given: ${inline(a.title)}`);
    return `${they(a.seat, 'have what they', 'has what he')} asked for.${then}`;
  }
  /** Promise it by its day. */
  vow(key: number): string {
    const a = this.asks.find((x) => x.key === key);
    if (!a || a.due <= 0) return 'That is not a thing to promise';
    this.promises.push({ key: a.key, kind: a.kind, seat: a.seat, title: a.title, made: this.clock.day, due: a.due, runId: a.runId, base: a.base });
    this.asks = this.asks.filter((x) => x !== a);
    this.note(a.seat, VOW_NOW, `a promise: ${inline(a.title)}`);
    return `Promised: ${inline(a.title)}, ${Council.holds(a.kind) ? 'until' : 'by'} ${this.dueWords(a.due)}`;
  }
  refuse(key: number): void {
    const a = this.asks.find((x) => x.key === key);
    if (!a) return;
    this.asks = this.asks.filter((x) => x !== a);
    this.note(a.seat, REFUSE, `asked for and refused: ${inline(a.title)}`);
  }
  /** A day, as the window says it. */
  dueWords(day: number): string {
    const n = day - this.clock.day;
    if (n <= 0) return 'tonight';
    if (n === 1) return 'tomorrow night';
    return n <= 7 ? `${dayInfo(day).weekday} night (${n} days)` : `${dayWords(day)} (${n} days)`;
  }

  // ───────────────────────────── the day's turn ─────────────────────────────

  /** The day is over, its book still open: the rent, what the day did to how the village sees the resort. */
  endDay(d: CouncilDay): void {
    if (!this.on) return;
    this.eco.pay('rent', this.rentYear / YEAR_DAYS);
    if (d.visitors > 30) this.share += (clamp(d.through / d.visitors, 0, 1) - this.share) * 0.3;
    this.turned += (d.turned / 2.4 - this.turned) * 0.3;
    // forest that went today
    const cut = this.resort.felledSince / 10_000;
    this.resort.felledSince = 0;
    if (cut > 0.05) {
      this.felled += cut;
      if (cut >= 0.5) this.news(`The forester has counted ${cut.toFixed(1)} hectares of forest felled today`, 'warn');
    }
    this.felled *= 0.992;
    // a house bought from a villager
    const bought = this.resort.boughtSince;
    this.resort.boughtSince = 0;
    if (bought > 0) {
      this.note('innkeepers', -6 * bought, 'the resort bought out one of their own');
      this.note('families', -3 * bought, 'a house of the village sold to the resort');
    }
    // the festival
    if (this.fest === this.clock.day - 1) {
      this.note('young', 4, 'the village festival');
      this.note('innkeepers', 4, 'the village festival filled their tables');
      this.note('families', -1, 'the festival went on past midnight');
    }
    this.events = this.events.filter((m) => Math.abs(this.faded(m)) >= 0.4);
    // goodwill follows its reasons, a few points a day
    for (const s of SEAT_ORDER) this.goodwill[s] += clamp(this.target(s) - this.goodwill[s], -2.5, 2.5);
  }

  /** A new day: promises that fall due, a vote on Monday, a pledge, and perhaps somebody at the door. */
  startDay(): void {
    if (!this.on) return;
    const day = this.clock.day;
    // promises: kept ones are thanked for, broken ones remembered
    for (const v of [...this.promises]) {
      const ok = this.kept(v);
      const held = Council.holds(v.kind);
      // (a run promised to the cows or the grouse only has to be at rest once it is summer, and not on the day the word was given)
      const live = v.kind === 'nohut' || (!this.clock.winter && day - v.made >= 2);
      if (held && !ok && live) this.breakVow(v);
      else if ((!held && ok) || (held && day > v.due)) {
        this.promises = this.promises.filter((x) => x !== v);
        this.note(v.seat, VOW_KEPT, `a promise kept: ${inline(v.title)}`);
        this.news(`A promise kept: ${inline(v.title)}. ${they(v.seat, 'will', 'will')} remember it`, 'good');
      } else if (!held && day > v.due) this.breakVow(v);
    }
    // the pledge
    if (this.pledge) {
      const built = this.pledgeBuilt;
      if (built >= PLEDGES[this.pledge.level]) {
        this.news(`The pledge is made good: ${euro(built)} built. The council has seen that the resort means what it says`, 'good');
        this.note('young', 3, 'the resort built what it pledged');
        this.note('innkeepers', 3, 'the resort built what it pledged');
        this.pledge = null;
      } else if (day > this.pledge.due) {
        this.news(`The pledge to build ${euro(PLEDGES[this.pledge.level])} was not kept: ${euro(built)} was built. Nobody on the council will take the resort's word for a year`, 'bad');
        this.noteAll(-10, 'a pledge to build, given to win a vote and not kept');
        this.pledge = null;
        this.pledgeBan = day + YEAR_DAYS;
      }
    }
    if (this.leans > 0 && day - this.leanDay >= LEAN_FADES) {
      this.leans--;
      this.leanDay = day;
    }
    // Monday: the vote
    if (this.pending && day >= this.pending.sits) this.vote();
    if (this.fest === day) this.news('The village festival is today: a band, a tent and fireworks at the foot of the lifts', 'good');
    if (this.busUntil && day === this.busUntil + 1) this.news('The parish’s year of sharing the ski bus is over: the resort pays for all of it again', '');
    // requests left lying
    for (const a of [...this.asks]) {
      if (day > a.lapses) {
        this.asks = this.asks.filter((x) => x !== a);
        this.note(a.seat, UNANSWERED, `asked and never answered: ${inline(a.title)}`);
      }
    }
    this.ask();
    this.apply();
  }

  private breakVow(v: Vow): void {
    this.promises = this.promises.filter((x) => x !== v);
    this.note(v.seat, VOW_BROKEN, `a promise broken: ${inline(v.title)}`);
    this.noteAll(BROKEN_ALL, 'the resort broke its word to another seat', v.seat);
    this.news(`A promise broken: ${inline(v.title)}. ${they(v.seat, 'will', 'will')} not forget it, and the others have noticed`, 'bad');
  }

  /** Somebody comes with a request: not every day, never the same thing twice in a season, two open at most. */
  private ask(): void {
    const day = this.clock.day;
    // (nobody comes asking while there is no lift on the mountain: there is nothing to ask of yet)
    if (this.asks.length >= 2 || day - this.lastAsk < 3 || day - this.since < 1 || !this.resort.lifts.length) return;
    const rnd = mulberry32((this.seed * 271 + day * 6151) >>> 0);
    if (rnd() > 0.45) return;
    const open = this.candidates().filter((c) => day - (this.askedOn.get(c.kind) ?? -99) >= 20 && !this.asks.some((a) => a.seat === c.seat) && !this.promises.some((v) => v.kind === c.kind));
    if (!open.length) return;
    // (the seat that thinks least of the resort speaks up first, more often than not)
    open.sort((a, b) => this.goodwill[a.seat] - this.goodwill[b.seat]);
    const c = rnd() < 0.55 ? open[0] : open[Math.floor(rnd() * open.length) % open.length];
    const made: Ask = { ...c, key: this.nextKey++, asked: day, lapses: day + 3 };
    this.asks.push(made);
    this.askedOn.set(c.kind, day);
    this.lastAsk = day;
    this.news(`${they(c.seat, 'ask', 'asks')}: ${inline(c.title)}. An answer is wanted within three days (the Council window)`, '');
  }

  // ───────────────────────────── saved and loaded ─────────────────────────────

  serialize(): CouncilSave {
    if (!this.on && !this.since) return {};
    return {
      on: this.on,
      since: this.since,
      goodwill: SEAT_ORDER.map((s) => Math.round(this.goodwill[s] * 100) / 100),
      events: this.events.map((m) => [SEAT_ORDER.indexOf(m.seat), m.value, m.text, m.day] as [number, number, string, number]),
      parcels: this.parcels.map((p) => ({ ...p })),
      rent: this.rent,
      asks: this.asks.map((a) => ({ ...a })),
      promises: this.promises.map((v) => ({ ...v })),
      pending: this.pending ? { ...this.pending, promised: [...this.pending.promised] } : null,
      results: this.results.map((r) => [r.day, r.text, r.tone] as [number, string, string]),
      leans: this.leans,
      leanDay: this.leanDay,
      pledge: this.pledge ? [this.pledge.level, this.pledge.due, this.pledge.base] : null,
      pledgeBan: this.pledgeBan,
      busUntil: this.busUntil,
      late: this.late,
      fest: this.fest,
      felled: Math.round(this.felled * 1000) / 1000,
      share: this.share,
      turned: this.turned,
      lastAsk: this.lastAsk,
      askedOn: [...this.askedOn],
      blocked: [...this.blocked],
      nextKey: this.nextKey,
    };
  }

  restore(s: CouncilSave | undefined): void {
    this.on = !!s?.on;
    this.since = s?.since ?? 0;
    SEAT_ORDER.forEach((id, k) => (this.goodwill[id] = s?.goodwill?.[k] ?? 50));
    this.events = (s?.events ?? []).map(([seat, value, text, day]) => ({ seat: SEAT_ORDER[seat] ?? 'farmers', value, text, day }));
    this.parcels = (s?.parcels ?? []).map((p) => ({ ...p }));
    this.rent = clamp(s?.rent ?? 1, 0, RENT.length - 1);
    this.asks = (s?.asks ?? []).map((a) => ({ ...a }));
    this.promises = (s?.promises ?? []).map((v) => ({ ...v }));
    this.pending = s?.pending ? { ...s.pending, promised: [...s.pending.promised] } : null;
    this.results = (s?.results ?? []).map(([day, text, tone]) => ({ day, text, tone: tone as '' | 'good' | 'warn' | 'bad' }));
    this.leans = s?.leans ?? 0;
    this.leanDay = s?.leanDay ?? 0;
    this.pledge = s?.pledge ? { level: s.pledge[0], due: s.pledge[1], base: s.pledge[2] } : null;
    this.pledgeBan = s?.pledgeBan ?? 0;
    this.busUntil = s?.busUntil ?? 0;
    this.late = !!s?.late;
    this.fest = s?.fest ?? 0;
    this.felled = s?.felled ?? 0;
    this.share = s?.share ?? 1;
    this.turned = s?.turned ?? 0;
    this.lastAsk = s?.lastAsk ?? -9;
    this.askedOn = new Map(s?.askedOn ?? []);
    this.blocked = new Map(s?.blocked ?? []);
    this.nextKey = s?.nextKey ?? 1;
    this.apply();
    this.onParcels?.();
  }
}
