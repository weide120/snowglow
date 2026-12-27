import { mulberry32 } from '../core/rng';
import { Clock, isWeekend, SPEEDS, SUMMER_DAYS, SUMMER_FIRST, WINTER_DAYS, YEAR_DAYS, dateWords } from './clock';
import type { Economy } from './economy';
import { onSnow } from './liftTypes';
import type { People } from './people';
import { Race, courseGrade } from './race';
import { BUILDING_TYPES, Resort } from './resort';

/**
 * The side of running a resort that is not bricks and cable: the calendar that decides how many
 * come on a given day, the passes sold beyond the day pass, what power costs this week, what the
 * insurer asks after a bad month, and the contracts other people offer.
 *
 * It owns no money of its own. Each morning it sets a handful of figures the economy and the
 * visitors read (today's surcharge, the price of power, how the beds fill, who holds a pass),
 * and each night it settles what is due.
 */

// ───────────────────────────── the calendar ─────────────────────────────

export type DayKind = 'weekday' | 'weekend' | 'holiday' | 'peak';

export interface DayInfo {
  day: number;
  /** Monday .. Sunday: the game's own week of seven days, counted from the day the resort opened */
  weekday: string;
  weekend: boolean;
  /** the holiday week it falls in, or '' */
  holiday: string;
  /** a weekend inside a holiday week is the year's peak */
  kind: DayKind;
  /** how many think of coming for the day, against an ordinary day; and how the beds fill */
  visitors: number;
  beds: number;
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** Holiday weeks, by the day of the season: each day of the game stands for about a week of the year. */
const WINTER_HOLIDAYS: [number, number, string][] = [
  [3, 4, 'Christmas and New Year'],
  [11, 13, 'the February holidays'],
  [18, 18, 'Easter'],
];
const SUMMER_HOLIDAYS: [number, number, string][] = [[5, 9, 'the summer holidays']];
/** Day visitors by the kind of day. Over a season they come to about what an even calendar would bring. */
const DAY_FACTOR: Record<'winter' | 'summer', Record<DayKind, number>> = {
  winter: { weekday: 0.8, weekend: 1.2, holiday: 1.15, peak: 1.35 },
  summer: { weekday: 0.85, weekend: 1.25, holiday: 1.12, peak: 1.35 },
};
/** Beds: people on holiday stay the week, whatever the day is called. */
const BED_FACTOR: Record<'winter' | 'summer', [number, number]> = { winter: [0.92, 1.25], summer: [0.9, 1.2] };

export const KIND_WORD: Record<DayKind, string> = { weekday: 'a weekday', weekend: 'the weekend', holiday: 'a holiday week', peak: 'a holiday weekend' };

export function dayInfo(day: number): DayInfo {
  const d = Math.max(1, Math.floor(day));
  const doy = (d - 1) % YEAR_DAYS;
  const winter = doy < WINTER_DAYS;
  // (the summer's holidays are counted from the summer's first day: spring comes before it, autumn after)
  const dos = winter ? doy + 1 : doy - SUMMER_FIRST + 1;
  const weekend = isWeekend(d);
  const hol = (winter ? WINTER_HOLIDAYS : dos >= 1 && dos <= SUMMER_DAYS ? SUMMER_HOLIDAYS : []).find(([a, b]) => dos >= a && dos <= b);
  const kind: DayKind = hol ? (weekend ? 'peak' : 'holiday') : weekend ? 'weekend' : 'weekday';
  const season = winter ? 'winter' : 'summer';
  return { day: d, weekday: WEEKDAYS[(d - 1) % 7], weekend, holiday: hol ? hol[2] : '', kind, visitors: DAY_FACTOR[season][kind], beds: BED_FACTOR[season][hol ? 1 : 0] };
}

// ───────────────────────────── passes ─────────────────────────────

/** What is put on the day pass on Saturdays, Sundays and in the holiday weeks. */
export const PEAK = [0, 0.1, 0.2];
/**
 * Those who come at a weekend or in a holiday week have only those days: of a surcharge they feel
 * about a quarter, in whether they come and in what they think of the price.
 */
export const PEAK_FELT = 0.25;
export const PEAK_NAMES = ['Same every day', '+10 %', '+20 %'];
/**
 * The afternoon ticket, for those who come after a quarter past twelve: what it costs against the
 * day pass, and what it does to when people come. With none, the afternoon is all but empty and a
 * few more are at the till in the morning; at half price some who would have come at nine come at
 * one instead, which takes the edge off the morning queue.
 */
export const HALF_DAY = [
  { name: 'None', price: 1, early: 1.02, late: 0.45 },
  { name: '80 %', price: 0.8, early: 1.01, late: 0.7 },
  { name: '65 %', price: 0.65, early: 1, late: 1 },
  { name: 'Half price', price: 0.5, early: 0.94, late: 2.25 },
];
/** (as a save knew it before the 80 % ticket: none, 65 %, half) */
const HALF_DAY_OLD = [1, 0.65, 0.5];
/** The afternoon ticket a new resort sells: an index into HALF_DAY. */
export const HALF_DAY_USUAL = 2;

/**
 * The owner's discounts. Nobody gets two of them: each guest pays the least of those they can have.
 *  weekday   off every ticket on a weekday outside the holiday weeks
 *  partOpen  how much of what the mountain lacks today comes off the pass: none of it, half, or all
 *  evening   the evening ticket as a share of the day pass; 0: the day pass is good for the evening too
 *  beginner  a ticket for the nursery lifts alone, as a share of the day pass; 0: not sold
 *  lodgers   off the pass for those who sleep in the resort
 *  ahead     off the pass for those who buy days ahead, and then come whatever the weather
 *  rail, coach   off the pass for those the railway and the tour operators send
 */
export interface Tickets {
  weekday: number;
  partOpen: number;
  evening: number;
  beginner: number;
  lodgers: number;
  ahead: number;
  rail: number;
  coach: number;
}
export const TICKET_STEPS: Record<keyof Tickets, number[]> = {
  weekday: [0, 0.1, 0.2, 0.3],
  partOpen: [0, 0.5, 1],
  evening: [0.4, 0.5, 0.6, 0],
  beginner: [0, 0.6, 0.5, 0.4],
  lodgers: [0, 0.1, 0.15, 0.2],
  ahead: [0, 0.1, 0.2, 0.3],
  rail: [0.1, 0.2, 0.3],
  coach: [0.1, 0.2, 0.3],
};
export const TICKETS_USUAL: Tickets = { weekday: 0, partOpen: 1, evening: 0.5, beginner: 0, lodgers: 0, ahead: 0, rail: 0.2, coach: 0.3 };
/** With part of the mountain shut the pass never falls by more than this. */
export const PART_OPEN_MOST = 0.5;
/** How many come for the evening, by what its ticket costs. */
export const EVENING_PULL: Record<number, number> = { 0.4: 1.2, 0.5: 1, 0.6: 0.82, 0: 1.35 };
/** A day pass that is good under the floodlights too is worth this much more a day, where a run is lit. */
export const EVENING_IN_PASS = 1.2;
/** The beginners' ticket: how many more beginners it brings, and how many of the beginners buy it (the others want the whole mountain). */
export const BEGINNER: Record<number, { draw: number; take: number }> = { 0: { draw: 0, take: 0 }, 0.6: { draw: 0.12, take: 0.45 }, 0.5: { draw: 0.2, take: 0.6 }, 0.4: { draw: 0.28, take: 0.7 } };
/** Bought ahead: of those who think of coming, the share who book when it saves them this much; and of those the weather would have kept at home, how many come all the same. */
export const AHEAD_SHARE: Record<number, number> = { 0: 0, 0.1: 0.15, 0.2: 0.3, 0.3: 0.45 };
export const AHEAD_COME = 0.55;
/** How many the railway and the tour operators send, by what is taken off the pass for them. */
export const RAIL_COMES: Record<number, number> = { 0.1: 0.7, 0.2: 1, 0.3: 1.25 };
export const COACH_COMES: Record<number, number> = { 0.1: 0.5, 0.2: 0.8, 0.3: 1 };
/** The season pass: what it costs in day passes, and how many of those who come often take it at that. */
export const SEASON = [
  { name: 'Not sold', passes: 0, take: 0 },
  { name: '8 day passes', passes: 8, take: 0.62 },
  { name: '11', passes: 11, take: 0.36 },
  { name: '14', passes: 14, take: 0.14 },
];
/** Of those who think of coming on a day, the share who come often enough to think of a season pass. */
const SEASON_POOL = 0.25;
/** A holder is on the mountain this share of weekdays, and of weekends and holidays; half of those days they would have come anyway. */
export const HOLDER_DAYS: [number, number] = [0.36, 0.62];
const HOLDER_ANYWAY = 0.5;
/** The valley's own people: what a winter costs them, and how often they ski (at weekends they work). */
export const LOCALS_PRICE = 95;
export const LOCAL_DAYS: [number, number] = [0.3, 0.14];
/** No season pass is sold with fewer winter days than this left. */
const SEASON_LEAST = 5;

// ───────────────────────────── power ─────────────────────────────

/** The share of what a lift, a cannon and a floodlight cost to run that is power, and moves with its price. */
export const POWER_SHARE = { lifts: 0.6, snow: 0.7, lights: 1 };
/** Fixing the price: for this many days, at today's price and this much on top. */
export const FIX_DAYS = 16;
export const FIX_PREMIUM = 0.05;

const hash = (n: number): number => {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
};
const noise = (seed: number, x: number): number => {
  const i = Math.floor(x);
  const f = x - i;
  const s = f * f * (3 - 2 * f);
  return hash(seed + i * 7919) * (1 - s) + hash(seed + (i + 1) * 7919) * s;
};
/**
 * What power costs on a day, against the price the game's figures were set at: about 0.65 to 1.4.
 * It drifts over weeks with shorter swings on top, differently on every mountain, and is the same
 * every time a mountain is played. The first days of a new resort are spared the worst of it.
 */
export function energyIndex(seed: number, day: number): number {
  const d = Math.max(1, Math.floor(day));
  const v = 1 + 0.64 * (noise(seed * 31 + 17, d / 11) - 0.5) + 0.22 * (noise(seed * 57 + 5, d / 3.3) - 0.5);
  return Math.round((1 + (v - 1) * Math.min(1, d / 12)) * 100) / 100;
}

// ───────────────────────────── insurance ─────────────────────────────

/** What one claim adds to the premium, the most the premium can rise by, and how a claim fades from the insurer's memory each day. */
export const CLAIM_LOAD = 0.04;
export const CLAIM_CAP = 2;
export const CLAIM_DECAY = 0.955;
/** What an accident counts for with the insurer. */
export const CLAIMS = { sled: 1, helicopter: 2.5, stranded: 0.5, avalanche: 5, lift: 6 };

// ───────────────────────────── contracts ─────────────────────────────

export type ContractKind = 'tour' | 'sponsor' | 'race';

export interface Offer {
  id: number;
  kind: ContractKind;
  who: string;
  /** the last day on which it can be taken up */
  lapses: number;
  /** a tour operator: beds a night, the share of the room price it pays, the last night */
  beds?: number;
  rate?: number;
  /** a sponsor: the lift that takes its name, what it pays for a day the lift runs */
  liftId?: number;
  perDay?: number;
  /** a race: the run, the day, the federation's fee */
  runId?: number;
  on?: number;
  fee?: number;
  /** the last day the contract runs */
  until?: number;
}

export interface Contract extends Offer {
  since: number;
  /** days running on which the resort did not keep its side */
  strikes: number;
  /** what it has brought in so far */
  paid: number;
  /** a sponsored lift's own name, to give back */
  oldName?: string;
  /** a race day: the run was shut to the public by the contract, and whether the course was fit in the morning */
  shut?: boolean;
  fit?: boolean;
  /** how well groomed the course was that morning, and how many came to stand along it */
  surface?: number;
  watched?: number;
  /** how steep the course was found to be that morning: the times are worked out from it */
  grade?: number;
}

// (invented names: each was searched for and none turned up as a real firm's; no register of marks was read)
const TOUR_NAMES = ['Zirbengrat Reisen', 'Firnwind Tours', 'Sonnenweg Reisen', 'Firn & Fels Reisen', 'Talblick Touristik'];
const SPONSOR_NAMES = ['Gipfelquell', 'Steinbock-Bräu', 'Tobelgrat-Bank', 'Sennerei Hochtal', 'Firnlicht Energie', 'Murmel-Limo'];
const RACE_NAMES = ['The regional ski federation', 'The valley ski club', 'The schools’ ski league'];

/** A tour operator pays this share of the room price, and wants at least this many beds. */
const TOUR_RATE = 0.76;
const TOUR_LEAST = 20;
/** Nights on which fewer than this share of its beds were free count against the resort; so many and it leaves, at this much a bed. */
const TOUR_PLACED = 0.7;
const TOUR_STRIKES = 3;
const TOUR_PENALTY = 60;
/** A sponsor wants a lift that carries this many a day, and leaves after this many winter days running on which it stood still. */
const SPONSOR_RIDES = 1500;
const SPONSOR_STRIKES = 3;
/** A race: the fee, what each spectator leaves, the fine for calling it off, how fit the course must be, and for how long the pictures bring people. */
const RACE_FEE = 9000;
const RACE_SPEND = 7;
const RACE_FINE = 3500;
const RACE_SURFACE = 0.65;
export const RACE_GLOW_DAYS = 6;
export const RACE_GLOW = 0.06;

export interface ManagementSave {
  peak?: number;
  /** (before the tickets were kept by what they cost: an index into none, 65 %, half) */
  halfDay?: number;
  /** what differs from the usual; the afternoon ticket by its share of the day pass */
  tickets?: Partial<Tickets> & { afternoon?: number };
  season?: number;
  seasonSold?: [number, number, number];
  locals?: boolean;
  localsSold?: [number, number];
  fixed?: [number, number];
  claims?: number;
  told?: number;
  offers?: Offer[];
  contracts?: Contract[];
  asked?: string[];
  nextId?: number;
  glow?: number;
  rides?: [number, number][];
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const euro = (v: number) => `€ ${Math.round(v).toLocaleString('en')}`;

export class Management {
  /** the surcharge at weekends and in holiday weeks: an index into PEAK */
  peak = 0;
  /** the afternoon ticket: an index into HALF_DAY */
  halfDay = HALF_DAY_USUAL;
  /** the owner's discounts */
  tickets: Tickets = { ...TICKETS_USUAL };
  /** the season pass: an index into SEASON */
  season = 0;
  /** this winter's sale: the year, how many hold one, and at which price it was sold */
  seasonSold: { year: number; holders: number; level: number } | null = null;
  /** a winter's pass for the valley's own people, at a token price */
  locals = false;
  localsSold: { year: number; n: number } | null = null;
  /** the price of power fixed with the supplier: its index, and the last day it holds */
  fixed: { index: number; until: number } | null = null;
  /** what the insurer remembers: claims, fading */
  claims = 0;
  offers: Offer[] = [];
  contracts: Contract[] = [];
  /** today's race, from the morning it is found fit until the night */
  race: Race | null = null;
  news: (text: string, tone?: '' | 'good' | 'warn' | 'bad') => void = () => {};
  /** the last day on which a race's pictures still bring people */
  private glow = 0;
  /** which premium rise has been said */
  private told = 0;
  /** kinds of offer already made this season */
  private asked = new Set<string>();
  private nextId = 1;
  /** how many each lift carried on the last finished day */
  private rides = new Map<number, number>();
  private readonly resort: Resort;
  private readonly clock: Clock;
  private readonly eco: Economy;
  private readonly people: People;
  private readonly seed: number;

  constructor(resort: Resort, clock: Clock, eco: Economy, people: People, seed: number) {
    this.resort = resort;
    this.clock = clock;
    this.eco = eco;
    this.people = people;
    this.seed = seed;
    this.apply();
  }

  // ───────────────────────────── today ─────────────────────────────

  get today(): DayInfo {
    return dayInfo(this.clock.day);
  }
  /** The days ahead, today first. */
  ahead(n: number): DayInfo[] {
    const out: DayInfo[] = [];
    for (let k = 0; k < n; k++) out.push(dayInfo(this.clock.day + k));
    return out;
  }
  /** How many think of coming today, against an ordinary day: the calendar, and a race still talked about. */
  get visitorsFactor(): number {
    return this.today.visitors * (this.clock.day <= this.glow ? 1 + RACE_GLOW : 1);
  }
  get racePictures(): boolean {
    return this.clock.day <= this.glow;
  }
  /** What power costs today: the market's price, or the one fixed with the supplier. */
  get power(): number {
    return this.fixed && this.clock.day <= this.fixed.until ? this.fixed.index : this.market;
  }
  get market(): number {
    return energyIndex(this.seed, this.clock.day);
  }
  /** Whether the market's price is on its way up, down or neither, by yesterday's. */
  get powerTrend(): number {
    return Math.sign(Math.round((this.market - energyIndex(this.seed, this.clock.day - 1)) * 100));
  }

  /** Put today's figures where the day's business reads them. */
  apply(): void {
    const info = this.today;
    const eco = this.eco;
    const tk = this.tickets;
    // (a weekday outside the holiday weeks is the quiet day: what is taken off then is a surcharge the other way)
    eco.surcharge = info.kind === 'weekday' ? -tk.weekday : PEAK[this.peak];
    eco.power = this.power;
    eco.bedsFactor = info.beds;
    const half = HALF_DAY[this.halfDay];
    eco.afternoon = half.price;
    this.people.early = half.early;
    this.people.late = half.late;
    eco.partOpen = tk.partOpen;
    eco.evening = tk.evening;
    eco.lodgerOff = tk.lodgers;
    this.people.eveningPull = EVENING_PULL[tk.evening] ?? 1;
    const beg = BEGINNER[tk.beginner] ?? BEGINNER[0];
    if (this.people.beginnerDraw !== beg.draw) {
      this.people.beginnerDraw = beg.draw;
      this.people.demandStale = true;
    }
    this.people.beginnerTake = beg.take;
    const tour = this.contracts.find((c) => c.kind === 'tour');
    eco.tour = tour ? { beds: tour.beds ?? 0, rate: tour.rate ?? TOUR_RATE } : null;
  }

  /**
   * Those who hold a pass and come today: how many more arrive than would have without one, and
   * how many of all who arrive pay nothing at the till. Bad weather keeps fewer of them at home
   * than of the others: the pass is paid for.
   */
  regulars(weatherPull: number): { extra: number; free: number } {
    if (!this.clock.winter) return { extra: 0, free: 0 };
    const busy = this.today.kind !== 'weekday' ? 1 : 0;
    const w = 0.55 + 0.45 * clamp(weatherPull, 0, 1.2);
    const holders = (this.seasonSold?.year === this.clock.year ? this.seasonSold.holders : 0) * HOLDER_DAYS[busy] * w;
    const locals = (this.localsSold?.year === this.clock.year ? this.localsSold.n : 0) * LOCAL_DAYS[busy] * w;
    return { extra: holders * (1 - HOLDER_ANYWAY) + locals, free: holders + locals };
  }

  // ───────────────────────────── passes ─────────────────────────────

  /** How many would take a season pass at this price, as things stand. */
  seasonTakers(level = this.season): number {
    return Math.round(this.people.catchment * SEASON_POOL * SEASON[level].take * clamp(0.4 + this.people.rating / 100, 0.6, 1.3));
  }
  /** What a season pass costs today: fewer days left, less to pay. */
  seasonPrice(level = this.season): number {
    const left = this.clock.winter ? WINTER_DAYS - this.clock.dayOfSeason + 1 : WINTER_DAYS;
    return Math.round((SEASON[level].passes * this.eco.passPrice * left) / WINTER_DAYS);
  }
  /** The valley's own: about three to a house, and the farms down the road. */
  get localCount(): number {
    return Math.round(this.resort.world.houses.length * 3.4 + 20);
  }
  /** Whether this winter's season passes are sold already (the price then counts from next winter). */
  get seasonIsSold(): boolean {
    return this.seasonSold?.year === this.clock.year && this.clock.winter;
  }

  /** Whether passes put on offer now would be sold at once: in winter, with enough of it left, and none sold yet this year. */
  get sellsNow(): { season: boolean; locals: boolean } {
    const c = this.clock;
    const open = c.winter && this.resort.hasArrival && WINTER_DAYS - c.dayOfSeason + 1 >= SEASON_LEAST;
    return { season: open && this.seasonSold?.year !== c.year, locals: open && this.localsSold?.year !== c.year };
  }
  /** What the locals' pass costs today: less with less of the winter left. */
  get localsPrice(): number {
    const left = this.clock.winter ? WINTER_DAYS - this.clock.dayOfSeason + 1 : WINTER_DAYS;
    return Math.round((LOCALS_PRICE * left) / WINTER_DAYS);
  }
  setPeak(level: number): void {
    this.peak = clamp(Math.round(level), 0, PEAK.length - 1);
    this.apply();
  }
  setHalfDay(level: number): void {
    this.halfDay = clamp(Math.round(level), 0, HALF_DAY.length - 1);
    this.apply();
  }
  /** One of the discounts, set to one of its steps. */
  setTicket(key: keyof Tickets, value: number): void {
    if (!TICKET_STEPS[key].includes(value)) return;
    this.tickets[key] = value;
    this.apply();
  }
  /** What of the tickets differs from the usual, for the save. */
  private ticketSave(): (Partial<Tickets> & { afternoon?: number }) | null {
    const out: Partial<Tickets> & { afternoon?: number } = {};
    for (const k of Object.keys(TICKETS_USUAL) as (keyof Tickets)[]) if (this.tickets[k] !== TICKETS_USUAL[k]) out[k] = this.tickets[k];
    if (this.halfDay !== HALF_DAY_USUAL) out.afternoon = HALF_DAY[this.halfDay].price;
    return Object.keys(out).length ? out : null;
  }
  setSeason(level: number): void {
    this.season = clamp(Math.round(level), 0, SEASON.length - 1);
    this.sellPasses();
  }
  setLocals(on: boolean): void {
    this.locals = on;
    this.sellPasses();
  }

  /** Sell this winter's passes, if they are on offer and not sold yet: when the winter opens, or on the day they are first offered. */
  private sellPasses(): void {
    const c = this.clock;
    if (!c.winter || !this.resort.hasArrival) return;
    const left = WINTER_DAYS - c.dayOfSeason + 1;
    if (left < SEASON_LEAST) return;
    if (this.season > 0 && this.seasonSold?.year !== c.year) {
      const holders = this.seasonTakers();
      const price = this.seasonPrice();
      if (holders > 0) {
        this.seasonSold = { year: c.year, holders, level: this.season };
        this.eco.earn('season', holders * price);
        this.news(`${holders} season passes sold at ${euro(price)}: ${euro(holders * price)} in the bank before the first chair has turned. Their holders come whatever the weather, and pay nothing more at the till`, 'good');
      }
    }
    if (this.locals && this.localsSold?.year !== c.year) {
      const n = this.localCount;
      const price = Math.round((LOCALS_PRICE * left) / WINTER_DAYS);
      this.localsSold = { year: c.year, n };
      this.eco.earn('season', n * price);
      this.news(`${n} people of the valley took the locals’ pass at ${euro(price)}. They ski on weekdays, when there is room`, 'good');
    }
  }

  // ───────────────────────────── power ─────────────────────────────

  /** The market's price on the last n days, today last. */
  powerPast(n: number): number[] {
    const out: number[] = [];
    for (let d = Math.max(1, this.clock.day - n + 1); d <= this.clock.day; d++) out.push(energyIndex(this.seed, d));
    return out;
  }
  /** What fixing would cost: today's market price and a premium on top. */
  get fixOffer(): number {
    return Math.round(this.market * (1 + FIX_PREMIUM) * 100) / 100;
  }
  get isFixed(): boolean {
    return !!this.fixed && this.clock.day <= this.fixed.until;
  }
  fixPower(): void {
    if (this.isFixed) return;
    this.fixed = { index: this.fixOffer, until: this.clock.day + FIX_DAYS - 1 };
    this.apply();
  }

  // ───────────────────────────── insurance ─────────────────────────────

  /** The premium before claims: by what there is to insure. */
  get premiumBase(): number {
    let base = 40;
    for (const l of this.resort.lifts) base += onSnow(l.type) ? 15 : 40;
    for (const b of this.resort.buildings) if (!b.owner) base += 8;
    for (const r of this.resort.runs) base += (r.length / 1000) * 6;
    return base;
  }
  /** How much the claims of the last weeks add to it: 0.4 is two fifths more. */
  get load(): number {
    return Math.min(CLAIM_CAP, this.claims * CLAIM_LOAD);
  }
  /** What the insurer takes for a day. Half in summer: nobody is on skis. */
  premium(winter = this.clock.winter): number {
    return this.premiumBase * (winter ? 1 : 0.5) * (1 + this.load);
  }
  /** Something happened that the insurer pays for, and remembers. A doctor in the village settles the light cases before they become claims. */
  claim(weight: number): void {
    this.claims += weight * (1 - this.eco.trade.accidents);
  }

  // ───────────────────────────── contracts ─────────────────────────────

  /** The resort's own rooms a tour operator would take: houses with beds, not igloos or dormitories. */
  private get ownBeds(): number {
    let n = 0;
    for (const b of this.resort.buildings) {
      const t = BUILDING_TYPES[b.kind];
      if (t.role === 'beds' && b.open && !b.owner && !t.season) n += t.places;
    }
    return n;
  }
  private has(kind: ContractKind): boolean {
    return this.contracts.some((c) => c.kind === kind) || this.offers.some((o) => o.kind === kind);
  }
  private get seasonKey(): string {
    return `${this.clock.year}${this.clock.winter ? 'w' : 's'}`;
  }

  /** What an offer or a contract says, for the window and the news. */
  describe(o: Offer): { title: string; lines: string[] } {
    const c = this.clock;
    const daysTo = (day: number) => {
      const n = day - c.day;
      return n <= 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`;
    };
    if (o.kind === 'tour') {
      const nights = Math.max(0, (o.until ?? c.day) - c.day + 1);
      return {
        title: `${o.who}: ${o.beds} beds a night`,
        lines: [
          `Takes ${o.beds} of your beds every night for the ${nights} nights left of the season, at ${Math.round((o.rate ?? TOUR_RATE) * 100)} % of the room price, whether the house would have been full or empty.`,
          `Its guests ski, eat and drink like any others. The beds have to be there: if houses are shut, sold or pulled down and fewer than ${Math.round(TOUR_PLACED * 100)} in 100 of its party can be put up, they are sent down the valley; after ${TOUR_STRIKES} such nights it leaves, and asks ${euro(TOUR_PENALTY)} a bed.`,
          'Worth it in the quiet weeks; in a holiday week those beds would have sold at the full price.',
        ],
      };
    }
    if (o.kind === 'sponsor') {
      const l = this.resort.lifts.find((x) => x.id === o.liftId);
      const name = (o as Contract).oldName ?? l?.name ?? 'a lift';
      return {
        title: `${o.who}: its name on ${name}`,
        lines: [
          `Pays ${euro(o.perDay ?? 0)} for every winter day the lift runs, until the end of next winter. The lift is called “${sponsorName(o.who)}” meanwhile.`,
          `If it stands still on ${SPONSOR_STRIKES} winter days running, the sponsor goes and the lift has its own name back.`,
        ],
      };
    }
    const r = this.resort.runs.find((x) => x.id === o.runId);
    const info = dayInfo(o.on ?? c.day);
    return {
      title: `${o.who}: a giant slalom on ${r?.name ?? 'the course'}`,
      lines: [
        `On ${info.weekday}, ${daysTo(o.on ?? c.day)}. The run is shut to the public that day. The federation pays ${euro(o.fee ?? RACE_FEE)}, spectators come and spend, and the pictures bring ${Math.round(RACE_GLOW * 100)} % more visitors for ${RACE_GLOW_DAYS} days.`,
        `The course has to be fit that morning: snow on all of it, and groomed (${Math.round(RACE_SURFACE * 100)} % or better). If not, the race is called off and it costs ${euro(RACE_FINE)} and some of the resort's name.`,
      ],
    };
  }

  /** How a running contract stands, in a line. */
  status(c: Contract): string {
    const day = this.clock.day;
    if (c.kind === 'tour') {
      const nights = Math.max(0, (c.until ?? day) - day + 1);
      return `${euro(c.paid)} paid for beds so far · ${nights} ${nights === 1 ? 'night' : 'nights'} left${c.strikes ? ` · ${c.strikes} of ${TOUR_STRIKES} nights without its beds` : ''}`;
    }
    if (c.kind === 'sponsor') return `${euro(c.paid)} so far · ${euro(c.perDay ?? 0)} for each winter day the lift runs${c.strikes ? ` · stood still ${c.strikes} of ${SPONSOR_STRIKES} days` : ''}`;
    const n = (c.on ?? day) - day;
    return n <= 0 ? 'Today: the run is shut to the public' : `${dayInfo(c.on ?? day).weekday}, ${n === 1 ? 'tomorrow' : `in ${n} days`} · groomed and with snow on all of it by then`;
  }
  /** What giving a contract up costs. */
  cancelCost(c: Contract): number {
    return c.kind === 'race' ? RACE_FINE : 0;
  }

  accept(id: number): boolean {
    const k = this.offers.findIndex((o) => o.id === id);
    if (k < 0) return false;
    const o = this.offers[k];
    this.offers.splice(k, 1);
    const c: Contract = { ...o, since: this.clock.day, strikes: 0, paid: 0 };
    if (o.kind === 'sponsor') {
      const l = this.resort.lifts.find((x) => x.id === o.liftId);
      if (!l) return false;
      c.oldName = l.name;
      this.resort.renameLift(l.id, sponsorName(o.who));
    }
    this.contracts.push(c);
    this.apply();
    return true;
  }
  decline(id: number): void {
    this.offers = this.offers.filter((o) => o.id !== id);
  }
  /** Give a contract up. A sponsor and a tour operator let go without a bill; a race called off by the resort costs the fine. */
  cancel(id: number): void {
    const c = this.contracts.find((x) => x.id === id);
    if (!c) return;
    if (c.kind === 'race') {
      this.eco.pay('penalty', RACE_FINE);
      if (c.shut && c.runId !== undefined) this.resort.setRunClosed(c.runId, false);
    }
    this.end(c);
  }
  /** Set up today's race from what the morning found: the same race however often it is set up. */
  private stage(c: Contract): void {
    const run = this.resort.runs.find((x) => x.id === c.runId);
    this.race = run && c.fit ? new Race({ seed: this.seed, day: this.clock.day, run, surface: c.surface ?? run.surface, watched: c.watched ?? 400, organiser: c.who, grade: c.grade }) : null;
  }
  /** The race's loudspeakers: what was said between two readings of the clock. With the clock running fast, only the few lines that tell the race. */
  raceNews(from: number, to: number): void {
    if (!this.race || to <= from) return;
    const brief = SPEEDS[this.clock.speed] >= 60;
    for (const e of this.race.events) if (e.hour > from && e.hour <= to && (e.key || !brief)) this.news(e.text, e.tone);
  }
  private end(c: Contract): void {
    this.contracts = this.contracts.filter((x) => x !== c);
    if (c.kind === 'race' && this.race && this.race.runId === c.runId) this.race = null;
    if (c.kind === 'sponsor' && c.oldName && c.liftId !== undefined) {
      const l = this.resort.lifts.find((x) => x.id === c.liftId);
      // (the owner may have rebuilt the lift meanwhile: only the sponsor's own name is taken off)
      if (l && l.name === sponsorName(c.who)) this.resort.renameLift(l.id, c.oldName);
    }
    this.apply();
  }

  /** Each morning: who might have something to propose. At most one offer of a kind, and each kind once a season. */
  private propose(): void {
    const c = this.clock;
    if (!this.resort.hasArrival) return;
    const rnd = mulberry32((this.seed * 131 + c.day * 977) >>> 0);
    const left = c.seasonDays - c.dayOfSeason + 1;
    const rating = this.people.rating;
    const key = this.seasonKey;
    const pick = (names: string[]) => names[Math.floor(rnd() * names.length) % names.length];
    // a tour operator, where there are rooms to fill and enough of the season left
    const beds = this.ownBeds;
    if (!this.has('tour') && !this.asked.has(`tour${key}`) && beds >= 40 && rating >= 50 && left >= (c.winter ? 8 : 6) && c.dayOfSeason >= 2 && rnd() < 0.4) {
      this.asked.add(`tour${key}`);
      const want = clamp(Math.round((beds * 0.3) / 10) * 10, TOUR_LEAST, 120);
      this.offer({ kind: 'tour', who: pick(TOUR_NAMES), lapses: c.day + 2, beds: want, rate: TOUR_RATE, until: c.day - c.dayOfSeason + c.seasonDays });
    }
    // a sponsor, for the lift that carries the most: one a winter, and none while one is running
    if (c.winter && !this.has('sponsor') && !this.asked.has(`sponsor${key}`) && rating >= 58 && c.dayOfSeason >= 3 && left >= 4) {
      let best: { id: number; n: number } | null = null;
      for (const l of this.resort.lifts) {
        const n = this.rides.get(l.id) ?? 0;
        if (!onSnow(l.type) && n >= SPONSOR_RIDES && (!best || n > best.n)) best = { id: l.id, n };
      }
      if (best && rnd() < 0.3) {
        this.asked.add(`sponsor${key}`);
        const perDay = clamp(Math.round((best.n * 0.2) / 50) * 50, 300, 1600);
        this.offer({ kind: 'sponsor', who: pick(SPONSOR_NAMES), lapses: c.day + 3, liftId: best.id, perDay, until: c.day - c.dayOfSeason + YEAR_DAYS + WINTER_DAYS });
      }
    }
    // a race, where there is a course: on a Saturday or Sunday four to eight days on, this winter
    if (c.winter && !this.has('race') && !this.asked.has(`race${key}`) && rating >= 50) {
      const run = this.resort.runs.find((r) => r.feature === 'race' && !r.closed);
      let on = 0;
      for (let d = c.day + 4; d <= c.day + 8 && !on; d++) if (isWeekend(d) && d <= c.day - c.dayOfSeason + WINTER_DAYS) on = d;
      if (run && on && rnd() < 0.5) {
        this.asked.add(`race${key}`);
        this.offer({ kind: 'race', who: pick(RACE_NAMES), lapses: c.day + 2, runId: run.id, on, fee: RACE_FEE, until: on });
      }
    }
  }
  private offer(o: Omit<Offer, 'id'>): void {
    const made: Offer = { ...o, id: this.nextId++ };
    this.offers.push(made);
    this.news(`An offer: ${this.describe(made).title}. It stands until ${dayInfo(made.lapses).weekday} night (Money, Contracts)`, 'good');
  }

  // ───────────────────────────── the day's turn ─────────────────────────────

  /**
   * The day is over (the clock has already moved on): settle what is due while its book is still
   * open. `rides` is how many each lift carried, `visitors` how many came.
   */
  endDay(wasWinter: boolean, rides: Map<number, number>, visitors: number): void {
    const eco = this.eco;
    const day = this.clock.day - 1;
    this.rides = new Map(rides);
    // the insurer's daily due, on what there is and on what has happened lately
    eco.pay('insurance', this.premium(wasWinter));
    this.claims *= CLAIM_DECAY;
    const level = this.load >= 1.2 ? 2 : this.load >= 0.5 ? 1 : 0;
    if (level > this.told) {
      this.news(level === 2 ? `The insurer has more than doubled the premium: ${euro(this.premium(wasWinter))} a day now. Fewer accidents bring it down again, slowly` : `The insurer has raised the premium by ${Math.round(this.load * 100)} % after the accidents of the last weeks: ${euro(this.premium(wasWinter))} a day`, 'warn');
      this.told = level;
    } else if (level < this.told && this.load < (this.told === 2 ? 0.9 : 0.3)) {
      // (said only once it is well under the mark, so that it does not flicker)
      this.news(`The insurer has lowered the premium again: ${euro(this.premium(wasWinter))} a day`, 'good');
      this.told = level;
    }
    this.settle(wasWinter, rides, visitors, day);
  }

  private settle(wasWinter: boolean, rides: Map<number, number>, visitors: number, day: number): void {
    const eco = this.eco;
    for (const c of [...this.contracts]) {
      if (c.kind === 'sponsor') {
        if (wasWinter) {
          if ((rides.get(c.liftId ?? -1) ?? 0) > 0) {
            eco.earn('sponsor', c.perDay ?? 0);
            eco.book(c.liftId ?? -1, c.perDay ?? 0);
            c.paid += c.perDay ?? 0;
            c.strikes = 0;
          } else if (++c.strikes >= SPONSOR_STRIKES || !this.resort.lifts.some((l) => l.id === c.liftId)) {
            this.news(`${c.who} has taken its name off ${c.oldName ?? 'the lift'}: it stood still ${SPONSOR_STRIKES} days running. It paid ${euro(c.paid)} in all`, 'warn');
            this.end(c);
            continue;
          }
        }
        if (day >= (c.until ?? 0)) {
          this.news(`The contract with ${c.who} has run out: ${euro(c.paid)} in all. ${c.oldName ?? 'The lift'} has its own name back`, '');
          this.end(c);
        }
      } else if (c.kind === 'race' && day === c.on) {
        if (c.shut && c.runId !== undefined) this.resort.setRunClosed(c.runId, false);
        if (c.fit) {
          const watched = Math.round(250 + 3 * this.people.rating + 0.15 * visitors);
          const took = (c.fee ?? RACE_FEE) + watched * RACE_SPEND;
          eco.earn('sponsor', took);
          eco.book(c.runId ?? -1, took);
          this.people.rating = Math.min(100, this.people.rating + 1.5);
          this.glow = this.clock.day + RACE_GLOW_DAYS - 1;
          const won = this.race?.podium[0];
          this.news(`The race is run${won ? `, and ${won.racer.name} has won it` : ''}: ${watched} came to watch. The fee and what they spent come to ${euro(took)}, and the pictures will bring people for a week`, 'good');
        }
        this.end(c);
      }
    }
  }

  /** A new day has begun: passes for a new winter, offers that have lapsed and new ones, a race this morning, today's figures. */
  startDay(): void {
    const c = this.clock;
    const eco = this.eco;
    if (this.fixed && c.day > this.fixed.until) {
      this.news(`The fixed price for power has run out: it is the market's again, ${this.market.toFixed(2)} of the usual`, '');
      this.fixed = null;
    }
    // (a new season, new offers)
    for (const o of this.offers) if (c.day > o.lapses) this.news(`${o.who} has withdrawn its offer`, '');
    this.offers = this.offers.filter((o) => c.day <= o.lapses);
    for (const k of [...this.asked]) if (!k.endsWith(this.seasonKey)) this.asked.delete(k);
    // last night's tour party: were its beds there?
    for (const t of this.contracts.filter((x) => x.kind === 'tour')) {
      const beds = t.beds ?? 0;
      t.paid += eco.tourPaid;
      if (c.day - 1 >= (t.until ?? 0)) {
        this.news(`${t.who}'s season is over: its parties paid ${euro(t.paid)} for their beds`, 'good');
        this.end(t);
      } else if (eco.tourPlaced < beds * TOUR_PLACED) {
        if (++t.strikes >= TOUR_STRIKES) {
          eco.pay('penalty', beds * TOUR_PENALTY);
          this.news(`${t.who} has ended its contract: on ${TOUR_STRIKES} nights its beds were not there. It asks ${euro(beds * TOUR_PENALTY)}`, 'bad');
          this.end(t);
        } else this.news(`Only ${eco.tourPlaced} of ${t.who}'s ${beds} beds were there last night: the rest of its guests were sent down the valley. ${TOUR_STRIKES - t.strikes} more such ${TOUR_STRIKES - t.strikes === 1 ? 'night' : 'nights'} and it leaves`, 'warn');
      }
    }
    // a race this morning: is the course fit?
    for (const r of this.contracts.filter((x) => x.kind === 'race' && x.on === c.day)) {
      const run = this.resort.runs.find((x) => x.id === r.runId);
      const fit = !!run && run.feature === 'race' && run.shutLength <= 0 && run.surface >= RACE_SURFACE;
      r.fit = fit;
      if (!fit) {
        eco.pay('penalty', RACE_FINE);
        this.people.rating = Math.max(0, this.people.rating - 1);
        this.news(`The race on ${run?.name ?? 'the course'} is called off: ${!run || run.feature !== 'race' ? 'there is no course any more' : run.shutLength > 0 ? 'there is not snow on all of it' : `the piste is too rough (${Math.round(run.surface * 100)} %)`}. The federation bills ${euro(RACE_FINE)}`, 'bad');
        this.end(r);
      } else {
        if (run && !run.closed) {
          this.resort.setRunClosed(run.id, true);
          r.shut = true;
        }
        r.surface = run!.surface;
        r.watched = Math.round(250 + 3 * this.people.rating);
        r.grade = courseGrade(run!);
        this.stage(r);
        this.news(`Race day on ${run!.name}: the run is shut to the public until tonight, and the first racer starts at ten`, '');
      }
    }
    this.propose();
    // what power does this week, said when it turns dear or cheap
    const now = this.market;
    const was = energyIndex(this.seed, c.day - 1);
    if (!this.isFixed) {
      if (now >= 1.22 && was < 1.22) this.news(`Power has become dear: ${now.toFixed(2)} of the usual price. Lifts, cannons and floodlights cost more to run; it can be fixed with the supplier (Money, Contracts)`, 'warn');
      else if (now <= 0.82 && was > 0.82) this.news(`Power is cheap this week: ${now.toFixed(2)} of the usual price. A good day to fix it`, 'good');
    }
    this.apply();
  }

  /** Seven in the morning: the winter's passes are sold on its first day, once it is known what this winter's mountain offers. */
  morning(): void {
    this.sellPasses();
  }

  serialize(): ManagementSave {
    return {
      ...(this.peak ? { peak: this.peak } : {}),
      ...(this.ticketSave() ? { tickets: this.ticketSave()! } : {}),
      ...(this.season ? { season: this.season } : {}),
      ...(this.seasonSold ? { seasonSold: [this.seasonSold.year, this.seasonSold.holders, this.seasonSold.level] as [number, number, number] } : {}),
      ...(this.locals ? { locals: true } : {}),
      ...(this.localsSold ? { localsSold: [this.localsSold.year, this.localsSold.n] as [number, number] } : {}),
      ...(this.fixed ? { fixed: [this.fixed.index, this.fixed.until] as [number, number] } : {}),
      claims: Math.round(this.claims * 100) / 100,
      ...(this.told ? { told: this.told } : {}),
      ...(this.offers.length ? { offers: this.offers.map((o) => ({ ...o })) } : {}),
      ...(this.contracts.length ? { contracts: this.contracts.map((c) => ({ ...c })) } : {}),
      ...(this.asked.size ? { asked: [...this.asked] } : {}),
      nextId: this.nextId,
      ...(this.glow ? { glow: this.glow } : {}),
      ...(this.rides.size ? { rides: [...this.rides] } : {}),
    };
  }

  restore(s: ManagementSave | undefined): void {
    this.peak = clamp(s?.peak ?? 0, 0, PEAK.length - 1);
    const aft = s?.tickets?.afternoon ?? HALF_DAY_OLD[s?.halfDay ?? 1] ?? 0.65;
    const half = HALF_DAY.findIndex((h) => h.price === aft);
    this.halfDay = half >= 0 ? half : HALF_DAY_USUAL;
    this.tickets = { ...TICKETS_USUAL };
    for (const k of Object.keys(TICKETS_USUAL) as (keyof Tickets)[]) {
      const v = s?.tickets?.[k];
      if (typeof v === 'number' && TICKET_STEPS[k].includes(v)) this.tickets[k] = v;
    }
    this.season = clamp(s?.season ?? 0, 0, SEASON.length - 1);
    this.seasonSold = s?.seasonSold ? { year: s.seasonSold[0], holders: s.seasonSold[1], level: s.seasonSold[2] } : null;
    this.locals = !!s?.locals;
    this.localsSold = s?.localsSold ? { year: s.localsSold[0], n: s.localsSold[1] } : null;
    this.fixed = s?.fixed ? { index: s.fixed[0], until: s.fixed[1] } : null;
    this.claims = s?.claims ?? 0;
    this.told = s?.told ?? 0;
    this.offers = (s?.offers ?? []).map((o) => ({ ...o }));
    this.contracts = (s?.contracts ?? []).map((c) => ({ ...c }));
    this.asked = new Set(s?.asked ?? []);
    this.nextId = s?.nextId ?? 1;
    this.glow = s?.glow ?? 0;
    this.rides = new Map(s?.rides ?? []);
    // a game saved on a race day comes back with the race as it stood
    this.race = null;
    const today = this.contracts.find((c) => c.kind === 'race' && c.on === this.clock.day && c.fit);
    if (today) this.stage(today);
    this.apply();
  }
}

/** The date as the top bar shows it: the day of the week, the part of the month, the year, and the day of the year's forty. */
export function dateLabel(c: Clock): string {
  const i = dayInfo(c.day);
  return `${i.weekday}, ${c.date} · year ${c.year} · day ${c.dayOfYear + 1} of ${YEAR_DAYS}`;
}
/** The same where there is little room. */
export function dateShort(c: Clock): string {
  return `${dayInfo(c.day).weekday.slice(0, 3)}, ${dateWords(c.day, true)} · year ${c.year}`;
}
/** A day of the calendar in words, for a sentence: "mid-May of year 2". */
export function dayWords(day: number): string {
  return `${dateWords(day)} of year ${Math.floor((Math.max(1, day) - 1) / YEAR_DAYS) + 1}`;
}

/** What a sponsored lift is called. */
export function sponsorName(who: string): string {
  return `${who}-Bahn`;
}

/** The days of the winter a day lies in, or of the rest of its year, for a strip in the window: each with its kind. */
export function seasonDays(day: number): DayInfo[] {
  const d = Math.max(1, Math.floor(day));
  const doy = (d - 1) % YEAR_DAYS;
  const winter = doy < WINTER_DAYS;
  const first = d - (winter ? doy : doy - WINTER_DAYS);
  const out: DayInfo[] = [];
  for (let k = 0; k < (winter ? WINTER_DAYS : YEAR_DAYS - WINTER_DAYS); k++) out.push(dayInfo(first + k));
  return out;
}

/**
 * How many of those who would walk here on a summer's day think of it at this time of year: all of
 * them from June to September, fewer in May and October, hardly any in the grey of November, and
 * through the winter the few who come to walk in the snow where a path is kept open for them.
 */
export function walkersByDate(day: number): number {
  const doy = (Math.max(1, Math.floor(day)) - 1) % YEAR_DAYS;
  if (doy < WINTER_DAYS) return WINTER_WALKERS;
  const spring = [0.45, 0.6, 0.8];
  const autumn = [0.8, 0.6, 0.4, 0.22, 0.12];
  if (doy < SUMMER_FIRST) return spring[doy - WINTER_DAYS] ?? 1;
  if (doy < SUMMER_FIRST + SUMMER_DAYS) return 1;
  return autumn[doy - SUMMER_FIRST - SUMMER_DAYS] ?? 1;
}
/** Of the people who would walk here in July, the share who think of walking here in winter. */
export const WINTER_WALKERS = 0.3;

/**
 * How many of those who would ski here on a winter's day think of it at this time of year, where
 * there is snow to ski on: all of them from December to April, fewer through May as people turn
 * to other things, a few in high summer where old snow lies, and more again each week of autumn.
 */
export function skiersByDate(day: number): number {
  const doy = (Math.max(1, Math.floor(day)) - 1) % YEAR_DAYS;
  if (doy < WINTER_DAYS) return 1;
  const spring = [0.6, 0.45, 0.3];
  const autumn = [0.15, 0.2, 0.35, 0.55, 0.8];
  if (doy < SUMMER_FIRST) return spring[doy - WINTER_DAYS] ?? SUMMER_SKIERS;
  if (doy < SUMMER_FIRST + SUMMER_DAYS) return SUMMER_SKIERS;
  return autumn[doy - SUMMER_FIRST - SUMMER_DAYS] ?? 1;
}
/** Of the people who would ski here in January, the share who would in July, on what snow is left high up. */
export const SUMMER_SKIERS = 0.15;
