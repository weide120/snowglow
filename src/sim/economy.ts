import { TradeEffects, noTrades } from './trades';
import { Clock, WINTER_DAYS, YEAR_DAYS } from './clock';
import { ADDONS, LIFT_TYPES, PACES, runningRate, onSnow } from './liftTypes';
import { CONFERENCE_SUMMER, CONFERENCE_WINTER, DEPOT_SUMMER, RUN_FEATURES, SLED_DRAW, SLED_FARE, SOLAR_YIELD, SPA_FILL, SPA_RATE } from './extras';
import { EVENING_IN_PASS, PART_OPEN_MOST, PEAK_FELT, POWER_SHARE } from './management';
import { BUILDING_TYPES, Building, DORM_RATE, dormBedsOf, hasExtra, seatsOf, spendFactor, wagesOf, Lift, Resort, SUNSET_OPEN, VIEW_MEAL, VIEW_ROOM, WORKSHOP_SAVING, viewBonus, runningShare, TRANSPORT, SUMMER_FUN, BIKE_UPKEEP_PER_M, PATH_UPKEEP_PER_M } from './resort';

/**
 * The money. Income and running costs are booked as they happen and closed into a day's
 * accounts at midnight; building and borrowing are kept apart from them ("below the line"),
 * so the accounts show whether the resort earns its keep, not whether you built this week.
 *
 * Scale: a visitor spends what a real one does, a winter is 20 days, and things cost about a
 * tenth of what they do in the Alps, so a lift that people use pays for itself in two or three winters.
 */

export const INCOME_ROWS: [string, string][] = [
  ['passes', 'Ski passes'],
  ['evening', 'Evening passes'],
  ['food', 'Huts and restaurants'],
  ['beds', 'Lodging'],
  ['fun', 'Bars, baths and things to do'],
  ['rental', 'Ski rental'],
  ['school', 'Ski school'],
  ['summer', 'Tickets of people on foot'],
  ['bike', 'Bike passes and hire'],
  ['parking', 'Parking fees'],
  ['extras', 'Lockers, timed runs and sledges'],
  ['power', 'Power from the roofs'],
  ['season', 'Season and locals’ passes'],
  ['sponsor', 'Sponsors and race fees'],
  ['grants', 'Grants for goals reached'],
];
export const COST_ROWS: [string, string][] = [
  ['lifts', 'Lifts: crews and power'],
  ['upkeep', 'Upkeep'],
  ['grooming', 'Grooming'],
  ['snow', 'Snowmaking'],
  ['lights', 'Floodlights'],
  ['patrol', 'Ski patrol'],
  ['staff', 'Tickets and office'],
  ['hutcost', 'Huts: staff and supplies'],
  ['bedcost', 'Lodging: staff and supplies'],
  ['funcost', 'Entertainment: staff and supplies'],
  ['service', 'Rescue, garage, workshop and avalanche post'],
  ['shops', 'Rental and school: staff'],
  ['marketing', 'Advertising'],
  ['transport', 'Ski bus and transport'],
  ['trails', 'Summer trails and bike park'],
  ['parks', 'Snow parks, courses and toboggan runs'],
  ['interest', 'Interest'],
  ['avalanche', 'Avalanches: blasting, clearing, repairs'],
  ['insurance', 'Insurance'],
  ['penalty', 'Contract penalties'],
  ['rent', 'Land rent to the farmers'],
  ['parish', 'The parish: gifts, works and festivals'],
  ['incident', 'Incidents'],
];

/** How many finished days the books keep: six years, for the statistics. */
export const DAYS_KEPT = 192;

export interface DayBook {
  day: number;
  inc: Record<string, number>;
  cost: Record<string, number>;
  /** below the line */
  built: number;
  sold: number;
  borrowed: number;
  repaid: number;
  visitors: number;
  cashEnd: number;
  /** tickets sold, by kind: how many, what they brought, and what was taken off the day's full price (kept for the last days only) */
  tickets?: Record<string, [number, number, number]>;
}
/** For how many days back the tickets sold are kept by kind. */
export const TICKET_DAYS = 8;

export interface Loan {
  id: number;
  name: string;
  principal: number;
  /** a year */
  rate: number;
  /** winters still to run */
  years: number;
  /** nothing is repaid until the last year */
  bullet: boolean;
}

export type Rating = 'A' | 'B' | 'C' | 'D' | 'E';
const RATE: Record<Rating, number> = { A: 0.04, B: 0.055, C: 0.075, D: 0.105, E: 0.14 };
export const OVERDRAFT_RATE = 0.12;
export const GROOMER_PRICE = 85_000;
/** hectares one machine grooms in a night */
export const GROOMER_AREA = 14;
export const RENTAL_PRICE = 90_000;
export const SCHOOL_PRICE = 70_000;
export const MARKETING = [
  { name: 'None', perDay: 0, pull: 1 },
  { name: 'Regional', perDay: 1_500, pull: 1.14 },
  { name: 'National', perDay: 5_000, pull: 1.32 },
];
/** what a meal or a night costs at the three price levels, against the ordinary price */
export const PRICE_LEVEL = [0.8, 1, 1.28];
export const PRICE_NAMES = ['Cheap', 'Fair', 'Dear'];

export interface EconomySave {
  cash: number;
  passPrice: number;
  summerPrice?: number;
  loans: Loan[];
  days: DayBook[];
  today: DayBook;
  watch: number;
  bailedOut: boolean;
  bankrupt: boolean;
  sandbox: boolean;
  rental: boolean;
  school: boolean;
  /** owned but shut for the time being */
  rentalShut?: boolean;
  schoolShut?: boolean;
  marketing: number;
  groomers: number;
  nextLoan: number;
  lodged: number;
  /** what the villagers' own houses took yesterday and so far today, and how many slept in their beds */
  village?: [number, number, number];
  /** what each lift and building has brought in: [id, net, day it had paid for itself or 0, day it was first counted, the last days' net] */
  ledgers?: [number, number, number, number, number[]][];
  above?: { x: number; z: number; n: number }[];
  /** hours each lift has run today, as [lift id, hours]: its crew is paid at the day's end */
  hours?: [number, number][];
}

/** What something has brought in since it was built, less what it cost to run. */
export interface Ledger {
  net: number;
  /** the day of the calendar on which that first covered what the thing cost; 0 while it has not */
  paidDay: number;
  /** the day it was first counted */
  since: number;
  /** the net of each of the last days, oldest first */
  recent: number[];
  /** today's so far */
  today: number;
}
/** The ledgers of the two shops in the village, which are not buildings. */
export const RENTAL_ID = -1;
export const SCHOOL_ID = -2;

/** Snow lies at a place, for what opens and shuts by it: this many centimetres or more. */
export const SEASON_SNOW = 5;
const blank = (day: number): DayBook => ({ day, inc: {}, cost: {}, built: 0, sold: 0, borrowed: 0, repaid: 0, visitors: 0, cashEnd: 0 });
export const sumOf = (r: Record<string, number>): number => {
  let s = 0;
  for (const k in r) s += r[k];
  return s;
};

/** Standard normal cumulative distribution. */
function phi(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

/** What the founders bring to a mountain that starts without a lift: about the price of a first gondola. */
export const FOUNDING_CAPITAL = 2_100_000;

export class Economy {
  cash = 450_000;
  /** a day pass, euros */
  passPrice = 28;
  /** a walker's lift ticket for a summer's day, euros */
  summerPrice = 11;
  loans: Loan[] = [{ id: 1, name: 'Founding loan', principal: 400_000, rate: 0.06, years: 4, bullet: false }];
  today: DayBook = blank(1);
  days: DayBook[] = [];
  /** days in a row beyond the overdraft */
  watch = 0;
  bailedOut = false;
  bankrupt = false;
  /** money no longer matters: the player chose to carry on after the bank closed in */
  sandbox = false;
  rental = false;
  school = false;
  /** the rental and the school can be shut for a while without being sold */
  rentalOpen = true;
  schoolOpen = true;
  marketing = 0;
  groomers = 2;
  /** what each lift and building has brought in, by its id */
  readonly ledgers = new Map<number, Ledger>();
  /** what the villagers' own businesses took yesterday and so far today: not the resort's money */
  villageTook = 0;
  villageTookYesterday = 0;
  /** of those who slept here last night, how many in the villagers' beds */
  villageBeds = 0;
  /** what the trades in the old houses do for the resort (set by the session when one opens or shuts) */
  trade: TradeEffects = noTrades();
  /** of the villagers' guests last night, those in a trade's own beds: the youth lodge, the campsite */
  tradeBeds = 0;
  /** people who slept in the resort's beds last night and ski today */
  lodged = 0;
  /** set from outside: how the resort is spoken of, 0..100 */
  rating = 62;
  /** something is skied today: the rental hires out skis and the school teaches (set from outside) */
  skiing = true;
  /** the calendar's winter, December to April: when ice holds on a rink and the sun stands low (set from outside) */
  frost = true;
  /** the snow that lies at a place now, cm (set from outside; null: go by the calendar) */
  snowAt: ((x: number, z: number) => number) | null = null;

  /** Snow lies where this building stands. */
  white(b: Building): boolean {
    return this.snowAt ? this.snowAt(b.x, b.z) >= SEASON_SNOW : this.frost;
  }
  /**
   * Is this building's time of year here? Nobody declares a season: a beach, a rope course and a via
   * ferrata open when the snow has gone from where they stand and the winter is over; a snow garden
   * when snow lies on it; a rink when it freezes; an igloo village while it stands. Everything else
   * is always in season.
   */
  inSeason(b: Building): boolean {
    const t = BUILDING_TYPES[b.kind];
    if (b.kind === 'rink') return this.frost || this.white(b);
    if (b.kind === 'igloo') return !b.melted;
    if (t.season === 'winter') return this.white(b);
    if (t.season === 'summer') return !this.frost && !this.white(b);
    return true;
  }
  /** A hut or bar nobody can get to today, where the owner's rule lets such a house stand shut: nobody is paid to mind it. */
  standsBy(b: Building): boolean {
    return !!b.idle && this.resort.rules.houses === 'reached';
  }
  /** set from outside: what a good surface and the weather add to or take from a day's worth, euros */
  valueBonus = 0;
  /**
   * Set each morning by the management side: today's surcharge on the pass (a weekend, a holiday
   * week), what power costs against the usual, how the calendar fills the beds, and what the
   * afternoon ticket costs against the day pass.
   */
  surcharge = 0;
  power = 1;
  bedsFactor = 1;
  afternoon = 0.65;
  /** and the owner's discounts: how much of what the mountain lacks today comes off the pass, the evening ticket as a share of the day pass (0: the day pass covers it), and what those who sleep here pay less */
  partOpen = 1;
  evening = 0.5;
  lodgerOff = 0;
  /** Set by the village council while it sits: the share of the ski bus the parish pays, and what bars take more for staying open late. */
  busShare = 0;
  lateBars = 0;
  /** a tour operator's beds for tonight and the share of the room price it pays; how many it found free last night, and what it paid */
  tour: { beds: number; rate: number } | null = null;
  tourPlaced = 0;
  tourPaid = 0;
  news: (text: string, tone?: '' | 'good' | 'warn' | 'bad') => void = () => {};
  private nextLoan = 2;
  private readonly resort: Resort;
  private readonly clock: Clock;
  /** hours each lift has run today */
  private hours = new Map<number, number>();
  /** meals sold at each hut today, and what they brought in */
  readonly sales = new Map<number, { n: number; income: number }>();
  /** what the supply depot has taken off the day's goods so far */
  private spared = 0;
  /** guests who slept in each lodge last night, and what they paid */
  readonly nights = new Map<number, { n: number; income: number }>();
  /** visitors to the rink, the baths and the platform yesterday, and what they paid */
  readonly visits = new Map<number, { n: number; income: number }>();
  /** people who rode up yesterday only to eat with a view, by restaurant, and what they paid (ride and meal) */
  readonly sights = new Map<number, { n: number; income: number }>();
  /** guests who stayed up for yesterday's sunset, by restaurant, and what they spent */
  readonly sunsets = new Map<number, { n: number; income: number }>();
  /** last night's guests who slept up on the mountain (a hut's dormitory, a hotel beside a run): where, and how many. They start the day there. */
  above: { x: number; z: number; n: number }[] = [];
  /** the day's sky as the running game saw it: the share of the lifts' hours with sun, and how clear it was as the sun went down */
  sky = { sun: 0.5, sunset: 0 };

  constructor(resort: Resort, clock: Clock) {
    this.resort = resort;
    this.clock = clock;
    // a mountain handed over bare, with the village up on top: the founders' money is in the
    // bank instead of in a first lift and its runs
    if (resort.world.arrival === 'carpark') this.cash += FOUNDING_CAPITAL;
  }

  /** People who rode up yesterday to see the village on the mountain and its church, and what their rides brought. */
  pilgrims = { n: 0, income: 0 };

  // ───────────────────────────── booking ─────────────────────────────

  earn(row: string, amount: number): void {
    if (amount <= 0) return;
    this.cash += amount;
    this.today.inc[row] = (this.today.inc[row] ?? 0) + amount;
  }

  pay(row: string, amount: number): void {
    if (amount <= 0) return;
    this.cash -= amount;
    this.today.cost[row] = (this.today.cost[row] ?? 0) + amount;
  }

  /** A ticket goes over the counter: its money to its row, and one more of its kind, with what was taken off the full price. */
  sell(kind: string, row: string, amount: number, off = 0): void {
    this.earn(row, amount);
    const t = (this.today.tickets ??= {});
    const c = (t[kind] ??= [0, 0, 0]);
    c[0]++;
    c[1] += Math.max(0, amount);
    c[2] += Math.max(0, off);
  }

  /** Put money a lift or a building took, or cost, against its own name. */
  book(id: number, amount: number): void {
    if (!amount || id < 0) return;
    let l = this.ledgers.get(id);
    if (!l) this.ledgers.set(id, (l = { net: 0, paidDay: 0, since: this.clock.day, recent: [], today: 0 }));
    l.net += amount;
    l.today += amount;
  }

  /** Is the rental or the school trading today: owned, not shut, and it is winter. */
  /** In summer the rental hires out bikes, where the resort has one and it is open. */
  get hiresBikes(): boolean {
    return this.rental && this.rentalOpen;
  }

  trading(what: 'rental' | 'school'): boolean {
    return this[what] && (what === 'rental' ? this.rentalOpen : this.schoolOpen) && this.skiing;
  }

  /** What a lift or a building cost to put up, as it stands now. */
  costOf(id: number): number {
    if (id === RENTAL_ID) return RENTAL_PRICE;
    if (id === SCHOOL_ID) return SCHOOL_PRICE;
    const l = this.resort.lifts.find((x) => x.id === id);
    if (l) return l.cost + this.addonValue(l);
    return this.resort.buildings.find((x) => x.id === id)?.cost ?? 0;
  }

  /** How a lift or building stands against its price: what it has brought in, and when (if yet) that covered it. */
  payback(id: number): { net: number; cost: number; paidDay: number; since: number; perDay: number } {
    const l = this.ledgers.get(id);
    const perDay = l && l.recent.length ? l.recent.reduce((a, b) => a + b, 0) / l.recent.length : 0;
    return { net: l?.net ?? 0, cost: this.costOf(id), paidDay: l?.paidDay ?? 0, since: l?.since ?? this.clock.day, perDay };
  }

  /** The day's end for the ledgers: remember the day, and say so when something has paid for itself. */
  private closeLedgers(day: number): void {
    const r = this.resort;
    const name = (id: number): string => (id === RENTAL_ID ? 'The ski rental' : id === SCHOOL_ID ? 'The ski school' : (r.lifts.find((x) => x.id === id)?.name ?? r.buildings.find((x) => x.id === id)?.name ?? ''));
    for (const [id, l] of this.ledgers) {
      const who = name(id);
      if (!who || (id === RENTAL_ID && !this.rental) || (id === SCHOOL_ID && !this.school)) {
        this.ledgers.delete(id);
        continue;
      }
      l.recent.push(l.today);
      if (l.recent.length > 7) l.recent.shift();
      l.today = 0;
      const cost = this.costOf(id);
      if (cost <= 0) continue;
      if (l.paidDay && l.net < cost) l.paidDay = 0;
      else if (!l.paidDay && l.net >= cost) {
        l.paidDay = day;
        const days = Math.max(1, day - l.since + 1);
        this.news(`${who} has paid for itself: € ${Math.round(cost).toLocaleString('en')} brought in over what it cost to run, in ${days} ${days === 1 ? 'day' : 'days'}`, 'good');
      }
    }
  }

  /** Is there the money (cash and overdraft) for something that costs `amount`? */
  canAfford(amount: number): boolean {
    if (this.sandbox) return true;
    if (this.watch > 0 && amount > 0) return false;
    return this.cash - amount >= -this.overdraftLimit;
  }

  /** Why something cannot be paid for, in words; '' if it can. */
  refusal(amount: number): string {
    if (this.canAfford(amount)) return '';
    if (this.watch > 0) return 'The bank has stopped all building until the overdraft is back inside its limit';
    return `Not enough money: € ${Math.round(amount - (this.cash + this.overdraftLimit)).toLocaleString('en')} short, even with the overdraft`;
  }

  /** Pay for construction. */
  build(amount: number): void {
    if (amount <= 0) return;
    this.cash -= amount;
    this.today.built += amount;
  }

  /** Money back: an undone build, or the salvage from something pulled down. */
  refund(amount: number, salvage = false): void {
    if (amount <= 0) return;
    this.cash += amount;
    if (salvage) this.today.sold += amount;
    else this.today.built -= amount;
  }

  /** An undone demolition: the salvage goes back. */
  unsell(amount: number): void {
    if (amount <= 0) return;
    this.cash -= amount;
    this.today.sold -= amount;
  }

  /** The most that can be spent right now, overdraft included. */
  get spendable(): number {
    return this.sandbox ? Infinity : this.watch > 0 ? 0 : this.cash + this.overdraftLimit;
  }

  buyGroomer(): string {
    const no = this.refusal(GROOMER_PRICE);
    if (no) return no;
    this.build(GROOMER_PRICE);
    this.groomers++;
    return '';
  }

  /** Sell a snowcat second-hand. */
  sellGroomer(): void {
    if (this.groomers <= 0) return;
    this.groomers--;
    this.refund(GROOMER_PRICE * 0.5, true);
  }

  /** Open the rental shop or the ski school in the village. Returns why not, or ''. */
  open(what: 'rental' | 'school'): string {
    if (this[what]) return '';
    const price = what === 'rental' ? RENTAL_PRICE : SCHOOL_PRICE;
    const no = this.refusal(price);
    if (no) return no;
    this.build(price);
    this[what] = true;
    return '';
  }

  // ───────────────────────────── what the resort is worth ─────────────────────────────

  /** What the bank reckons everything you have built would fetch. */
  get assets(): number {
    let v = this.groomers * GROOMER_PRICE * 0.6 + (this.rental ? RENTAL_PRICE * 0.6 : 0) + (this.school ? SCHOOL_PRICE * 0.6 : 0);
    for (const l of this.resort.lifts) v += l.cost * 0.75 + this.addonValue(l) * 0.6;
    for (const r of this.resort.runs) v += r.cost * 0.5;
    for (const b of this.resort.buildings) if (!b.owner) v += b.cost * 0.75;
    return v;
  }

  private addonValue(l: Lift): number {
    let v = 0;
    for (const a of l.addons) v += this.resort.addonCost(l, a);
    return v;
  }

  get debt(): number {
    let d = Math.max(0, -this.cash);
    for (const l of this.loans) d += l.principal;
    return d;
  }

  get overdraftLimit(): number {
    return Math.round((100_000 + this.assets * 0.08) / 1000) * 1000;
  }

  /** Income less running costs over the last year of days on the books (today excluded). */
  get yearProfit(): number {
    let p = 0;
    for (const d of this.days.slice(-YEAR_DAYS)) p += sumOf(d.inc) - sumOf(d.cost);
    // a young resort is judged on its days so far, stretched to a year of 20 winter days
    if (this.days.length < YEAR_DAYS && this.days.length > 0) p = (p / this.days.length) * Math.min(YEAR_DAYS, WINTER_DAYS + 4);
    return p;
  }

  /** Interest and repayments due over the coming year. */
  get debtService(): number {
    let s = Math.max(0, -this.cash) * OVERDRAFT_RATE;
    for (const l of this.loans) s += l.principal * l.rate + (l.bullet ? (l.years <= 1 ? l.principal : 0) : l.principal / Math.max(1, l.years));
    return s;
  }

  /** The bank's opinion: A is a model borrower, E gets nothing. */
  get credit(): { rating: Rating; why: string[] } {
    const assets = Math.max(1, this.assets);
    const lev = this.debt / assets;
    const cover = this.days.length < 2 ? 2.5 : this.yearProfit / Math.max(1, this.debtService);
    let pts = (lev < 0.25 ? 3 : lev < 0.45 ? 2 : lev < 0.65 ? 1 : 0) + (cover > 4 ? 3 : cover > 2 ? 2 : cover > 1.2 ? 1 : 0) + (this.bailedOut ? 0 : this.watch > 0 ? 0 : 2);
    if (this.watch > 0) pts = Math.min(pts, 1);
    const rating: Rating = pts >= 7 ? 'A' : pts >= 5 ? 'B' : pts >= 3 ? 'C' : pts >= 2 ? 'D' : 'E';
    const why = [
      `Debt is ${Math.round(lev * 100)}% of what the resort is worth${lev < 0.25 ? ' (low)' : lev < 0.45 ? '' : lev < 0.65 ? ' (high)' : ' (very high)'}`,
      this.days.length < 2 ? 'No accounts yet: judged as average' : `A year's profit covers interest and repayments ${cover > 9 ? 'many times' : `${Math.max(0, cover).toFixed(1)} times`}`,
      this.bailedOut ? 'The bank had to rescue the resort once' : this.watch > 0 ? 'Beyond the overdraft now' : 'No missed payments',
    ];
    return { rating, why };
  }

  /** The most the bank will lend in term loans altogether, and how much of that is still free. */
  get borrowRoom(): number {
    const limit = this.assets * 0.6 + Math.max(0, this.yearProfit) * 1.5;
    let have = 0;
    for (const l of this.loans) have += l.principal;
    return Math.max(0, Math.floor((limit - have) / 10_000) * 10_000);
  }

  /** What the bank would charge for a loan of this length. */
  offer(amount: number, years: number, bullet = false): { rate: number; ok: boolean; why: string } {
    const { rating } = this.credit;
    const rate = RATE[rating] + (years - 1) * 0.004 + (bullet ? 0.006 : 0);
    if (rating === 'E') return { rate, ok: false, why: 'With a rating of E the bank lends nothing. Pay down debt or show a profit first.' };
    if (this.watch > 0) return { rate, ok: false, why: 'Not while the overdraft is past its limit.' };
    if (amount > this.borrowRoom) return { rate, ok: false, why: `The bank will lend € ${this.borrowRoom.toLocaleString('en')} more at most.` };
    if (bullet && rating !== 'A' && rating !== 'B') return { rate, ok: false, why: 'A bond needs a rating of A or B.' };
    if (bullet && amount < 500_000) return { rate, ok: false, why: 'A bond is for € 500,000 or more.' };
    return { rate, ok: true, why: '' };
  }

  borrow(amount: number, years: number, bullet = false): boolean {
    const o = this.offer(amount, years, bullet);
    if (!o.ok || amount <= 0) return false;
    this.loans.push({ id: this.nextLoan++, name: bullet ? `${years}-year bond` : `${years}-year loan`, principal: amount, rate: o.rate, years, bullet });
    this.cash += amount;
    this.today.borrowed += amount;
    return true;
  }

  /** Pay off some or all of a loan early. There is no penalty. */
  repay(id: number, amount: number): void {
    const l = this.loans.find((x) => x.id === id);
    if (!l) return;
    const a = Math.min(amount, l.principal, Math.max(0, this.cash));
    if (a <= 0) return;
    l.principal -= a;
    this.cash -= a;
    this.today.repaid += a;
    if (l.principal < 1) this.loans = this.loans.filter((x) => x !== l);
  }

  // ───────────────────────────── prices and visitors ─────────────────────────────

  /** Kilometres of piste: all there is to ski with the whole mountain open, or what is skied today (less what is roped off or walked). */
  pisteKm(today: boolean): number {
    let km = 0;
    for (const r of this.resort.runs) {
      // (a run the owner keeps as a path is no piste on any day)
      if (r.rule === 'path') continue;
      if (!today) km += r.length / 1000;
      else if (r.use === 'ski' && !r.closed) km += Math.max(0, r.length - r.shutLength - r.walked) / 1000;
    }
    return km;
  }
  /** What a visitor of ordinary means thinks a day here is worth today, euros: by what there is to ski today. */
  get dayValue(): number {
    return this.worthOf(this.pisteKm(true));
  }
  /** The same with every run open: what those who book a stay reckon with, and what the pass is priced for. */
  get fullValue(): number {
    return this.worthOf(this.pisteKm(false));
  }
  /** What comes off the pass today because part of the mountain is shut, as a share of it: the owner's rule, and never more than half. */
  get partOff(): number {
    if (this.partOpen <= 0) return 0;
    const full = this.fullValue;
    return full > 0 ? Math.min(PART_OPEN_MOST, Math.max(0, 1 - this.dayValue / full) * this.partOpen) : 0;
  }
  private worthOf(km: number): number {
    let cap = 0;
    let comfort = 0;
    for (const l of this.resort.lifts) {
      const t = LIFT_TYPES[l.type];
      const c = t.comfort + (l.addons.includes('bubble') ? 1 : 0) + (l.addons.includes('heated') ? 1 : 0);
      cap += l.capacity;
      comfort += c * l.capacity;
    }
    const food = Math.min(2, this.resort.buildings.filter((b) => b.open && BUILDING_TYPES[b.kind].role === 'food').length);
    // something to do after skiing makes the day worth a little more
    const fun = Math.min(3, this.resort.buildings.filter((b) => b.open && BUILDING_TYPES[b.kind].role === 'fun' && BUILDING_TYPES[b.kind].season !== 'summer').length);
    // (and so does a day pass that is good under the floodlights)
    const lit = this.evening === 0 && this.resort.litLength > 0 ? EVENING_IN_PASS : 0;
    return Math.max(8, 15 + 8.1 * Math.sqrt(km) + 1.25 * ((cap ? comfort / cap : 0) + food) + 0.6 * fun + lit + (this.rating - 60) / 6.4 + this.valueBonus);
  }

  /** What the lifts cost to keep up a day before any workshop's saving, euros. */
  get liftUpkeep(): number {
    let v = 0;
    for (const l of this.resort.lifts) v += (l.cost + this.addonValue(l)) * 0.0012 * PACES[l.paceNow].wear;
    return v;
  }

  /** How many sledged down the toboggan runs last evening, and what they paid. */
  sledged = { n: 0, income: 0 };

  /** How much fuller the things to do in the evening keep the resort's beds, as a share (at most 0.3). The rink is ice only in winter. */
  villageLife(winter?: boolean): number {
    let life = 0;
    for (const b of this.resort.buildings) {
      const season = BUILDING_TYPES[b.kind].season;
      // (asked about a winter or a summer, each thing counts in its own; asked about today, by what is in season where it stands)
      const here = winter === undefined ? this.inSeason(b) : !((!winter && b.kind === 'rink') || (season && (season === 'winter') !== winter));
      if (!b.open || !here) continue;
      // (a bar on a hut's terrace is where an evening begins; a hotel's spa is a reason to stay)
      life += (BUILDING_TYPES[b.kind].draw ?? 0) + (b.owner ? 0 : (hasExtra(b, 'umbrella') ? 0.02 : 0) + (hasExtra(b, 'spa') ? 0.02 : 0));
    }
    // an evening on the toboggan run
    if ((winter ?? this.skiing) && this.resort.runs.some((r) => r.feature === 'sled' && !r.closed)) life += SLED_DRAW;
    // (and what the villagers offer in their own houses: a film, a sleigh ride, a dance floor)
    return Math.min(0.3, life) + (winter ? this.trade.lifeWinter : this.trade.lifeSummer);
  }

  /** Viewing platforms whose lift carries walkers in summer. */
  private get summerViews(): number {
    let n = 0;
    for (const b of this.resort.buildings) {
      if (b.kind !== 'view' || !b.open) continue;
      const l = this.resort.lifts.find((x) => x.id === b.liftId);
      if (l && !onSnow(l.type) && l.summer) n++;
    }
    return n;
  }

  /** What a summer's day here is worth to a walker, euros: paths, somewhere to eat, and how high the lifts reach. */
  get summerValue(): number {
    const r = this.resort;
    let km = 0;
    for (const run of r.summerPaths()) km += run.length / 1000;
    let top = r.world.village.y;
    for (const l of r.lifts) if (!onSnow(l.type) && l.summer) top = Math.max(top, l.top.y);
    const food = Math.min(3, r.buildings.filter((b) => b.open && BUILDING_TYPES[b.kind].role === 'food').length);
    // a platform over the drop is what a walker comes up for; warm pools are for afterwards
    // and so is the view from where the lifts set them down, platform or none
    let seen = 0;
    for (const l of r.lifts) if (!onSnow(l.type) && l.summer) seen = Math.max(seen, r.scenery.open01(l.top.x, l.top.z));
    // (and a beach, a coaster or a rope course makes the day out worth more)
    const sights = 2.4 * Math.min(2, this.summerViews) + 3 * viewBonus(seen) + (r.buildings.some((b) => b.kind === 'spa' && b.open) ? 0.9 : 0) + 0.7 * Math.min(3, r.buildings.filter((b) => b.open && SUMMER_FUN.includes(b.kind)).length);
    // a village on the mountain, with its church, is somewhere to walk to
    const hamlet = r.world.hamlet;
    const old = hamlet && r.lifts.some((l) => !onSnow(l.type) && l.summer && Math.hypot(l.top.x - hamlet.x, l.top.z - hamlet.z) < hamlet.r + 320) ? 2.5 : 0;
    return Math.max(5, 5 + 3.4 * Math.sqrt(km) + 1.6 * food + sights + old + (top - r.world.village.y) / 260 + (this.rating - 60) / 12);
  }

  /** The day's full price: the price set, and what is put on it at a weekend or in a holiday week. Discounts are counted against this. */
  get priceFull(): number {
    return this.passPrice * (1 + Math.max(0, this.surcharge));
  }
  /**
   * What a day pass costs today: the price set, what is put on it at a weekend or in a holiday
   * week or taken off it on a weekday, and what comes off with part of the mountain shut.
   */
  get priceToday(): number {
    return this.passPrice * (1 + this.surcharge) * (1 - this.partOff);
  }
  get summerToday(): number {
    return this.summerPrice * (1 + this.surcharge);
  }
  /** Of a surcharge those who come feel a part (they have only these days); of a discount, all of it. */
  private get felt(): number {
    return this.surcharge > 0 ? this.surcharge * PEAK_FELT : this.surcharge;
  }
  /** Today's price as those who come today weigh it. */
  get priceFelt(): number {
    return this.passPrice * (1 + this.felt) * (1 - this.partOff);
  }
  get summerFelt(): number {
    return this.summerPrice * (1 + this.felt);
  }
  /** The evening ticket today: its share of the day pass as the calendar has it, whatever of the mountain was open by day. Nothing where the day pass covers the evening. */
  get eveningPrice(): number {
    return this.passPrice * (1 + this.surcharge) * this.evening;
  }

  /** Share of would-be walkers who pay this for a summer ticket. */
  summerAcceptance(price = this.summerFelt): number {
    return 1 - phi((price / this.summerValue - 1) / 0.25);
  }

  /** Share of would-be visitors who pay this for a pass: people differ, so it falls away smoothly. */
  acceptance(price = this.priceFelt): number {
    return 1 - phi((price / this.dayValue - 1) / 0.2);
  }
  /** The same for those who book a stay: they reckon with the whole mountain, and with what the pass costs someone who sleeps here. */
  bookers(price = this.passPrice * (1 - this.lodgerOff)): number {
    return 1 - phi((price / this.fullValue - 1) / 0.2);
  }

  /** One visitor's own limit, given that they came at today's price. */
  sampleLimit(rnd: () => number, summer = false): number {
    const v = summer ? this.summerValue : this.dayValue;
    const price = summer ? this.summerFelt : this.priceFelt;
    for (let i = 0; i < 24; i++) {
      // sum of uniforms: close enough to a bell curve
      const z = (rnd() + rnd() + rnd() + rnd() - 2) * 1.732;
      const limit = v * (1 + (summer ? 0.25 : 0.2) * z);
      if (limit >= price) return limit;
    }
    return price * 1.02;
  }

  /** How strongly advertising pulls. */
  get marketingPull(): number {
    return MARKETING[this.marketing].pull;
  }

  // ───────────────────────────── the day ─────────────────────────────

  /** A lift ran for `hours` of the clock. */
  liftRan(l: Lift, hours: number): void {
    this.hours.set(l.id, (this.hours.get(l.id) ?? 0) + hours);
    const t = LIFT_TYPES[l.type];
    // at half or a third there is less to pull, to heat and to wear out; and a gondola with a stretch
    // standing still turns only the rest (its stations and drives are manned all the same)
    // (and the part of it that is power moves with what power costs this week)
    const rate = runningRate(t, l.addons, l.paceNow) * (0.3 + 0.7 * runningShare(l)) * (1 - POWER_SHARE.lifts + POWER_SHARE.lifts * this.power);
    // (on a day when nothing is skied it costs what its pace costs like any other day: by the rule
    // its queue sets that pace, so a quiet summer line turns with a third of its chairs)
    this.pay('lifts', rate * hours);
    this.book(l.id, -rate * hours);
  }

  /** What a lunch (or a drink at a bar) costs here: the menu, the price level, and what the view is worth. */
  mealPrice(b: Building): number {
    const t = BUILDING_TYPES[b.kind];
    return t.spend * PRICE_LEVEL[b.price] * (t.drink ? 1 : 1 + VIEW_MEAL * viewBonus(b.view)) * spendFactor(b) * (b.kind === 'apres' ? 1 + this.lateBars : 1);
  }

  /** A guest ate at a hut. Returns what they paid. */
  meal(b: Building): number {
    const bar = !!BUILDING_TYPES[b.kind].drink;
    const price = this.mealPrice(b);
    // at a villager's table the money is the villager's: the guest is fed, the resort's till is not
    if (b.owner) {
      const sold = this.sales.get(b.id) ?? { n: 0, income: 0 };
      sold.n++;
      sold.income += price;
      this.sales.set(b.id, sold);
      this.villageTook += price;
      return price;
    }
    this.earn(bar ? 'fun' : 'food', price);
    const sold = this.sales.get(b.id) ?? { n: 0, income: 0 };
    sold.n++;
    sold.income += price;
    this.sales.set(b.id, sold);
    // the kitchen's goods, dearer the harder they are to bring up
    const goods = BUILDING_TYPES[b.kind].spend * spendFactor(b) * (0.3 + this.resort.supplyCost(b)) * (bar ? 1 : 1 - this.trade.kitchens);
    this.pay(bar ? 'funcost' : 'hutcost', goods);
    this.book(b.id, price - goods);
    this.spared += BUILDING_TYPES[b.kind].spend * spendFactor(b) * this.resort.supplySaved(b) * (bar ? 1 : 1 - this.trade.kitchens);
    return price;
  }

  /**
   * Close the day's accounts. `visitors` came today; `winter` says whether the lifts were meant to run;
   * `away` is how many more would have come in fair weather.
   */
  endDay(visitors: number, winter: boolean, pisteKm: number, away = 0, carried: Map<number, number> = new Map(), skiers = winter ? visitors : 0): void {
    const r = this.resort;
    // Nobody declares a season, so the day is weighed by who came: `ski` is the share of the day's
    // visitors who came to ski (the calendar's word when nobody came at all), and a figure that is
    // one thing on a skiing day and another on a walking day is taken in that measure.
    const ski = visitors > 0 ? Math.max(0, Math.min(1, skiers / visitors)) : winter ? 1 : 0;
    const S = visitors > 0 ? Math.min(visitors, skiers) : 0;
    const W = visitors - S;
    const by = (onSkis: number, onFoot: number): number => onSkis * ski + onFoot * (1 - ski);
    // crews of the lifts that opened; a workshop of one's own keeps them up for less
    const care = r.hasWorkshop ? 1 - WORKSHOP_SAVING : 1;
    // (and a staff house keeps every crew for less)
    const wage = r.wageFactor;
    // what the staff house saves in wages today, and the workshop in upkeep
    let housed = 0;
    let fitted = 0;
    const ran = new Set<number>();
    for (const l of r.lifts) {
      if ((this.hours.get(l.id) ?? 0) > 0.5) {
        this.pay('lifts', LIFT_TYPES[l.type].staffPerDay * wage);
        this.book(l.id, -LIFT_TYPES[l.type].staffPerDay * wage);
        housed += LIFT_TYPES[l.type].staffPerDay * (1 - wage);
        ran.add(l.id);
      }
      const upkeep = (l.cost + this.addonValue(l)) * 0.0012 * care * PACES[l.paceNow].wear;
      this.pay('upkeep', upkeep);
      this.book(l.id, -upkeep);
      fitted += (upkeep / care) * (1 - care);
    }
    // (what the fitters save on the lifts is put against the workshop's name)
    if (fitted > 0) this.book(r.firstOpen('workshop')?.id ?? -1, fitted);
    this.hours.clear();
    this.visits.clear();
    // getting people here, on the days the lifts turn: the ski bus between the ways in, the bus from the valley towns, the rented field
    if (ran.size) {
      const tr = r.transport;
      const line = r.busLine();
      // (a bus firm in the village drives them for less)
      if (line) this.pay('transport', line.buses * TRANSPORT.bus.perDay * (1 - this.trade.buses) * (1 - this.busShare));
      if (tr.valleyBus) this.pay('transport', TRANSPORT.valleyBus.perDay * (1 - this.trade.buses));
      if (tr.parkRide) this.pay('transport', TRANSPORT.parkRide.perDay);
    }
    {
      // the paths are kept up while they are open as paths: a bike trail takes a crew with shovels, a footpath a man with a strimmer;
      // and one kept open under the snow has a track rolled along it each night
      let tend = r.winterPathCost();
      for (const t of [...r.runs, ...r.trails]) if (t.use === 'path' && !t.closed) tend += t.length * (t.summerUse === 'walk' ? (t.trail ? PATH_UPKEEP_PER_M : 0) : BIKE_UPKEEP_PER_M);
      if (tend > 0) this.pay('trails', tend);
    }
    for (const b of r.buildings) {
      // (a villager's business is kept up and staffed by the villager)
      if (b.owner) continue;
      this.pay('upkeep', b.cost * 0.0006);
      this.book(b.id, -b.cost * 0.0006);
      const t = BUILDING_TYPES[b.kind];
      if (!b.open) continue;
      const staff = wagesOf(b) * wage;
      const staffSaved = wagesOf(b) * (1 - wage);
      // panels on the roof earn on every clear day, open for business or not: most in summer, little under cloud, nothing under falling snow
      if (hasExtra(b, 'solar')) {
        // (sold at the day's price: dear power is good news for a roof of panels)
        const power = (t.radius * t.radius * SOLAR_YIELD * (this.frost ? 0.5 : 1) * Math.max(0, this.sky.sun - 0.1) * this.power) / 0.9;
        if (power > 1) {
          this.earn('power', power);
          this.book(b.id, power);
        }
      }
      if (t.role === 'beds') {
        // (igloos are staffed while they stand)
        if (!this.inSeason(b)) continue;
        this.pay('bedcost', staff);
        this.book(b.id, -staff);
        housed += staffSaved;
      } else if (t.role === 'service') {
        // the patrol and the snowcats are a winter's work; the fitters overhaul the lifts all year, the depot loads every day
        if (b.kind === 'depot') {
          // (the heap is kept under its cover while nothing is skied)
          if (!this.skiing) {
            this.pay('service', DEPOT_SUMMER);
            this.book(b.id, -DEPOT_SUMMER);
          }
        } else if (this.skiing || b.kind === 'workshop' || b.kind === 'supply' || b.kind === 'reservoir' || (b.kind === 'tickets' && visitors > 0)) {
          this.pay('service', staff);
          this.book(b.id, -staff);
          housed += staffSaved;
        }
        // a reservoir is a bathing pond in summer: a few come up to swim on a warm day
        if (b.kind === 'reservoir' && !this.frost && !this.white(b)) {
          const came = Math.round(Math.min(t.places, (0.04 * W + 0.12 * this.lodged * (1 - ski)) * (0.1 + 0.9 * this.sky.sun) * [1.2, 1, 0.75][b.price]));
          if (came > 0) {
            const price = t.spend * PRICE_LEVEL[b.price];
            this.earn('fun', came * price);
            this.book(b.id, came * price);
            this.visits.set(b.id, { n: came, income: came * price });
          }
        }
      } else if (t.role === 'food' || t.drink) {
        // on a walking day a hut's crew comes up only if walkers are about, and fewer of them
        // (and not at all to a house nobody could get to all day, where the owner lets such a house stand shut;
        // one that was cut off only late in the day had its crew up, and pays them)
        const crew = (visitors > 0 || ski > 0) && !(this.standsBy(b) && !b.reached) ? staff * by(1, 0.6) : 0;
        b.reached = !b.idle;
        this.pay(t.drink ? 'funcost' : 'hutcost', crew);
        this.book(b.id, -crew);
      } else {
        // the rink, the baths, the platform: who came today. `lodged` still holds last night's guests, who are the ones here today.
        let came = 0;
        // (S skiers and W people on foot came today; the guests in the beds are counted with whichever the day was)
        const open = this.inSeason(b);
        const bedsSki = this.lodged * ski;
        const bedsFoot = this.lodged * (1 - ski);
        if (b.kind === 'rink') came = open ? 0.3 * this.lodged + 0.03 * visitors : 0;
        else if (b.kind === 'spa') came = 0.45 * this.lodged + 0.06 * S + 0.09 * W + 0.35 * away;
        // (the better the view, the more come up for it: half as many again from a breathtaking one, half from a merely fine one)
        // (people on foot who walk out to a platform are counted where they stand)
        else if (b.kind === 'view') came = ran.has(b.liftId) ? (0.03 * S + 0.2 * bedsSki) * (0.5 + b.view) : 0;
        // the summer's things: the warmer and brighter the day, the more come; the guests in the beds come most reliably
        else if (b.kind === 'lido') came = open ? (0.15 * W + 0.5 * bedsFoot) * (0.12 + 0.88 * this.sky.sun) : 0;
        else if (b.kind === 'ropes') came = open ? (0.06 * W + 0.2 * bedsFoot) * (0.4 + 0.6 * this.sky.sun) : 0;
        else if (b.kind === 'coaster') came = (0.03 * S + 0.12 * bedsSki + 0.11 * W + 0.3 * bedsFoot) * (0.5 + 0.5 * this.sky.sun);
        else if (b.kind === 'zip') came = (0.015 * S + 0.06 * bedsSki + 0.05 * W + 0.15 * bedsFoot) * (0.5 + 0.5 * this.sky.sun);
        else if (b.kind === 'ferrata') came = open ? (0.025 * W + 0.07 * bedsFoot) * (0.2 + 0.8 * this.sky.sun) : 0;
        // (passengers fly on a fine day, when the lift to the launch ran)
        else if (b.kind === 'launch') came = ran.has(b.liftId) ? (0.004 * S + 0.015 * bedsSki + 0.012 * W + 0.045 * bedsFoot) * Math.max(0, this.sky.sun - 0.25) * 1.33 : 0;
        // the children's area: families among the day's skiers, and more of those who stay
        else if (b.kind === 'kinder') came = open ? (0.05 * S + 0.12 * bedsSki) * (r.kinderWithCarpet(b) ? 1.3 : 1) : 0;
        // a bridge over a drop: the deeper, the more come; of those on skis, those who can ride up to it
        else if (b.kind === 'bridge') {
          const thrill = Math.min(1.4, Math.max(0.5, r.bridgeOf(b).drop / 35));
          came = ((b.liftId < 0 || ran.has(b.liftId) ? 0.03 * S + 0.15 * bedsSki : 0) + 0.1 * W + 0.3 * bedsFoot) * (0.4 + 0.6 * this.sky.sun) * thrill;
        }
        // (nobody pays at a chapel: those who walk up to it are counted, and that is all)
        else if (b.kind === 'chapel') came = (0.01 * S + 0.05 * bedsSki + 0.06 * W + 0.15 * bedsFoot) * (0.3 + 0.7 * this.sky.sun);
        came = Math.round(Math.min(t.places, came * [1.2, 1, 0.75][b.price]));
        // an ice rink is a meadow in summer, and nobody is paid to mind it; a beach is shut while the lake is ice, a snow garden while the grass grows
        if (open && staff > 0) {
          this.pay('funcost', staff);
          this.book(b.id, -staff);
        }
        if (came > 0 && t.spend <= 0) this.visits.set(b.id, { n: came, income: 0 });
        else if (came > 0) {
          const price = t.spend * PRICE_LEVEL[b.price];
          this.earn('fun', came * price);
          this.pay('funcost', came * t.spend * 0.18);
          this.book(b.id, came * (price - t.spend * 0.18));
          this.visits.set(b.id, { n: came, income: came * price });
        }
      }
    }
    // a village on the mountain is a sight in itself: people who do not ski ride up to see it and its church
    this.pilgrims = { n: 0, income: 0 };
    const hamlet = r.world.hamlet;
    if (hamlet && r.lifts.some((l) => !onSnow(l.type) && ran.has(l.id) && Math.hypot(l.top.x - hamlet.x, l.top.z - hamlet.z) < hamlet.r + 320)) {
      const n = Math.round(by(30 + 0.05 * visitors + 0.2 * this.lodged, 20 + 0.1 * visitors) * (0.3 + 0.7 * this.sky.sun) * Math.min(1.5, this.marketingPull));
      const ride = Math.round(this.passPrice * 0.4);
      if (n > 0) {
        this.earn('passes', n * ride);
        this.pilgrims = { n, income: n * ride };
      }
    }
    // a table with a view, reached by a lift that carries people who are on foot
    this.sights.clear();
    this.sunsets.clear();
    const tables = r.buildings
      .filter((b) => {
        if (!b.open || b.owner || BUILDING_TYPES[b.kind].role !== 'food') return false;
        const l = r.lifts.find((x) => x.id === b.liftId);
        return !!l && !onSnow(l.type) && ran.has(l.id);
      })
      .sort((a, b) => b.view - a.view);
    // people who do not ski, and guests from the beds, ride up to eat where the view is. (In summer
    // the walkers on the mountain are these very people, and are counted where they sit down.)
    let lookers = ski * (0.035 * visitors + 0.22 * this.lodged + 25 * this.marketingPull) * (0.25 + 0.75 * this.sky.sun);
    // and on a clear evening some of the day's guests stay up for the sunset and ride down after it
    let stayers = (0.05 * S + 0.12 * W + 0.3 * this.lodged) * Math.max(0, (this.sky.sunset - 0.45) / 0.55);
    for (const b of tables) {
      const t = BUILDING_TYPES[b.kind];
      const vb = viewBonus(b.view);
      const level = [1.15, 1, 0.8][b.price];
      const kitchen = t.spend * spendFactor(b) * (0.3 + r.supplyCost(b)) * (1 - this.trade.kitchens);
      const came = Math.round(Math.min(seatsOf(b) * 0.6, lookers * vb * level));
      if (came > 0) {
        lookers -= came;
        const meal = this.mealPrice(b);
        const ride = Math.round(this.passPrice * 0.4);
        this.earn('food', came * meal);
        this.earn('passes', came * ride);
        this.pay('hutcost', came * kitchen);
        this.spared += came * t.spend * spendFactor(b) * r.supplySaved(b) * (1 - this.trade.kitchens);
        // (their rides are booked to the lifts with the rest of the day's passes)
        this.book(b.id, came * (meal - kitchen));
        this.sights.set(b.id, { n: came, income: came * (meal + ride) });
      }
      if (b.sunset < SUNSET_OPEN || b.view < 0.3) continue;
      const stayed = Math.round(Math.min(seatsOf(b) * 0.7, stayers * b.sunset * (0.5 + 0.5 * vb) * level));
      if (stayed >= 5) {
        stayers -= stayed;
        // supper and a glass; the lift's crew stays an hour longer for the last ride down
        const spend = this.mealPrice(b) * 1.4;
        this.earn('food', stayed * spend);
        this.pay('hutcost', stayed * kitchen * 1.4);
        this.book(b.id, stayed * (spend - kitchen * 1.4));
        this.pay('lifts', 70);
        this.sunsets.set(b.id, { n: stayed, income: stayed * spend });
      }
    }
    this.pay('upkeep', this.groomers * GROOMER_PRICE * 0.0015);
    // (the patrol is out on a day when something is skied; the rest of the staff by how much of a skiing day it was)
    if (this.skiing) this.pay('patrol', 150 + 55 * pisteKm);
    this.pay('staff', (by(900, 350) + 1.1 * visitors) * wage);
    housed += (by(900, 350) + 1.1 * visitors) * (1 - wage);
    // what the staff house and the supply depot saved today is put against their names
    if (housed > 0) this.book(r.firstOpen('staff')?.id ?? -1, housed);
    if (this.spared > 0) this.book(r.firstOpen('supply')?.id ?? -1, this.spared);
    this.spared = 0;
    if (this.trading('rental')) this.pay('shops', 350);
    // the two shops in the village: what they took, less their goods, their teachers and the rental's staff
    if (this.rental) this.book(RENTAL_ID, (this.today.inc.rental ?? 0) * (1 - 5.5 / 16) - (this.trading('rental') ? 350 : 0));
    if (this.school) this.book(SCHOOL_ID, (this.today.inc.school ?? 0) * (1 - 17 / 28));
    // the day's lift passes belong to the lifts, each by the height it carried people up
    let lifted = 0;
    for (const v of carried.values()) lifted += v;
    const passes = (this.today.inc.passes ?? 0) + (this.today.inc.summer ?? 0);
    if (lifted > 0) for (const [id, v] of carried) this.book(id, (passes * v) / lifted);
    this.pay('marketing', MARKETING[this.marketing].perDay);
    this.sales.clear();
    this.nights.clear();
    this.villageTookYesterday = this.villageTook;
    this.villageTook = 0;
    // a night in the resort's beds
    this.lodged = 0;
    this.villageBeds = 0;
    this.above = [];
    const repute = Math.min(1, Math.max(0, (this.rating - 30) / 55));
    // a tour operator's party has its beds first, spread over the resort's own houses by their size, at its own rate:
    // on a full night those beds would have sold at the full price
    const want = this.tour?.beds ?? 0;
    let party = want;
    const partyRate = this.tour?.rate ?? 1;
    let ownPlaces = 0;
    if (want > 0) for (const b of r.buildings) if (b.open && !b.owner && BUILDING_TYPES[b.kind].role === 'beds' && !BUILDING_TYPES[b.kind].season) ownPlaces += BUILDING_TYPES[b.kind].places;
    this.tourPaid = 0;
    for (const b of r.buildings) {
      const t = BUILDING_TYPES[b.kind];
      if (t.role !== 'beds' || !b.open) continue;
      // (igloos stand while the snow does)
      if (!this.inSeason(b)) continue;
      // a room with a view fetches more, and fills a little better
      const vb = viewBonus(b.view);
      const price = t.spend * PRICE_LEVEL[b.price] * (b.skiIn ? 1.15 : 1) * (1 + VIEW_ROOM * vb) * (hasExtra(b, 'spa') ? 1 + SPA_RATE : 1);
      // a spa wing fills the house a little better; conference rooms fill it when the tourists are away; a night in an igloo is booked out
      const more = (hasExtra(b, 'spa') ? 1 + SPA_FILL : 1) * (hasExtra(b, 'conference') ? 1 + (this.frost ? CONFERENCE_WINTER : CONFERENCE_SUMMER) : 1) * (b.kind === 'igloo' ? 1.6 : 1);
      // full when the resort is loved and the beds are cheap; half empty when neither
      // (and fuller with something to do in the evening: a grand hotel stands a quarter empty without)
      const life = this.villageLife();
      const fill = Math.min(1, Math.max(0.08, (0.3 + 0.7 * repute) * [1.15, 1, 0.78][b.price] * by(1, 0.45) * Math.sqrt(Math.max(0.2, this.bookers())) * this.marketingPull * this.bedsFactor * (1 + life) * (1 + 0.1 * vb) * (b.kind === 'grand' ? 0.74 + life : 1) * (b.kind === 'chalets' ? 1 + this.trade.selfCatering : 1) * more));
      let guests = Math.round(t.places * fill);
      if (b.owner) {
        // a villager's beds: the night's money is theirs, the skier in the morning is the resort's
        this.nights.set(b.id, { n: guests, income: 0 });
        this.villageTook += guests * price;
        this.lodged += guests;
        this.villageBeds += guests;
        if (guests > 0 && r.onMountain(b.x, b.z)) this.above.push({ x: b.x, z: b.z, n: guests });
        continue;
      }
      const group = t.season || ownPlaces <= 0 ? 0 : Math.min(party, t.places, Math.ceil((want * t.places) / ownPlaces));
      party -= group;
      guests = Math.min(guests, t.places - group);
      const all = guests + group;
      const took = guests * price + group * price * partyRate;
      this.tourPaid += group * price * partyRate;
      this.earn('beds', took);
      this.nights.set(b.id, { n: all, income: took });
      this.pay('bedcost', all * t.spend * (0.22 + r.supplyCost(b)));
      this.book(b.id, took - all * t.spend * (0.22 + r.supplyCost(b)));
      this.spared += all * t.spend * r.supplySaved(b);
      this.lodged += all;
      // a house up on the mountain: its guests are on the snow from the door
      if (all > 0 && r.onMountain(b.x, b.z)) this.above.push({ x: b.x, z: b.z, n: all });
    }
    this.tourPlaced = (this.tour?.beds ?? 0) - party;
    // the villagers' own beds that are no building of the resort's list: bunks for school classes, a meadow of tents
    this.tradeBeds = 0;
    {
      const beds = winter ? this.trade.bedsWinter : this.trade.bedsSummer;
      if (beds > 0) {
        const guests = Math.round(beds * Math.min(1, (0.45 + 0.55 * repute) * (winter ? 1 : 0.35 + 0.65 * this.sky.sun)));
        this.tradeBeds = guests;
        this.villageTook += guests * (winter ? 24 : 14);
        this.lodged += guests;
        this.villageBeds += guests;
      }
    }
    // beds under the roof of the huts away from the road: walkers who want the high ground in
    // summer, a few ski tourers and people after a night on the mountain in winter. A hut high up
    // with a view, in fine weather, is full; one in the woods by the valley is not.
    for (const b of r.buildings) {
      const beds = dormBedsOf(b);
      if (!beds || !b.open || b.owner || b.supply === 'road') continue;
      const high = Math.min(1, Math.max(0, (b.y - r.world.village.y - 120) / 500));
      const fill = Math.min(1, (winter ? 0.2 : 0.3 + 0.7 * high) * (0.35 + 0.65 * viewBonus(b.view)) * (0.4 + 0.6 * this.sky.sun) * (0.5 + 0.5 * repute) * [1.15, 1, 0.8][b.price] * (winter ? 1 : 1.3));
      const guests = Math.round(beds * fill);
      if (guests <= 0) continue;
      const price = DORM_RATE * PRICE_LEVEL[b.price];
      this.earn('beds', guests * price);
      this.pay('bedcost', guests * DORM_RATE * (0.3 + r.supplyCost(b)));
      this.book(b.id, guests * (price - DORM_RATE * (0.3 + r.supplyCost(b))));
      this.spared += guests * DORM_RATE * r.supplySaved(b);
      this.nights.set(b.id, { n: guests, income: guests * price });
      this.lodged += guests;
      this.above.push({ x: b.x, z: b.z, n: guests });
    }
    // what is laid out on the runs: shapers, gate-keepers and lanterns through the winter, and the evening's sledging
    this.sledged = { n: 0, income: 0 };
    if (winter) {
      for (const run of r.runs) {
        if (!run.feature) continue;
        const f = RUN_FEATURES[run.feature];
        this.pay('parks', f.perDay);
        this.book(run.id, -f.perDay);
        if (run.feature !== 'sled' || run.closed || run.shutLength > 0) continue;
        // guests from the beds ride up once more and sledge down by lantern light; fewer when the snow has gone soft
        const n = Math.round((0.1 * this.lodged + 0.012 * visitors) * (1 - 0.6 * run.slush));
        if (n < 4) continue;
        this.earn('extras', n * SLED_FARE);
        this.pay('lifts', 70);
        this.book(run.id, n * SLED_FARE - 70);
        this.sledged.n += n;
        this.sledged.income += n * SLED_FARE;
      }
    }
    // interest runs every day of the year
    for (const l of this.loans) this.pay('interest', (l.principal * l.rate) / YEAR_DAYS);
    if (this.cash < 0) this.pay('interest', (-this.cash * OVERDRAFT_RATE) / YEAR_DAYS);

    // the winter's last night: repayments fall due, while the till is full
    // (the clock has already moved on, so "the first day of summer" means the winter just ended)
    if (this.clock.dayOfYear === WINTER_DAYS) this.yearEnd();

    this.closeLedgers(this.today.day);
    this.today.visitors = visitors;
    this.today.cashEnd = this.cash;
    // (the tickets by kind are kept in round figures, and for the last days only)
    for (const c of Object.values(this.today.tickets ?? {})) {
      c[1] = Math.round(c[1]);
      c[2] = Math.round(c[2]);
    }
    this.days.push(this.today);
    delete this.days[this.days.length - 1 - TICKET_DAYS]?.tickets;
    if (this.days.length > DAYS_KEPT) this.days.shift();
    this.today = blank(this.clock.day);
    this.bank();
  }

  /** The winter is over: each loan's instalment is due. */
  private yearEnd(): void {
    let due = 0;
    for (const l of this.loans) {
      const pay = l.bullet ? (l.years <= 1 ? l.principal : 0) : l.principal / Math.max(1, l.years);
      l.principal -= pay;
      l.years -= 1;
      due += pay;
    }
    this.loans = this.loans.filter((l) => l.principal > 1 && l.years > 0);
    if (due > 0) {
      this.cash -= due;
      this.today.repaid += due;
      this.news(`The winter's loan repayments fell due: € ${Math.round(due).toLocaleString('en')}`, this.cash < 0 ? 'warn' : '');
    }
  }

  /** The bank looks at the overdraft every night. Failure is slow and announced. */
  private bank(): void {
    if (this.sandbox) return;
    if (this.cash >= -this.overdraftLimit) {
      if (this.watch > 0) this.news('Back inside the overdraft: the bank lifts its freeze on building', 'good');
      this.watch = 0;
      return;
    }
    this.watch++;
    if (this.watch === 1) this.news('The overdraft is past its limit. The bank has frozen all building and will step in after 8 days like this.', 'bad');
    else if (this.watch === 5) this.news('Three days until the bank steps in. Raise prices, close what loses money, or sell something.', 'bad');
    else if (this.watch >= 8) {
      if (!this.bailedOut) {
        // one rescue: the overdraft is turned into an expensive loan
        const amount = Math.ceil((-this.cash + 150_000) / 10_000) * 10_000;
        this.loans.push({ id: this.nextLoan++, name: 'Rescue loan', principal: amount, rate: 0.14, years: 3, bullet: false });
        this.cash += amount;
        this.today.borrowed += amount;
        this.bailedOut = true;
        this.watch = 0;
        this.news(`The bank has rescued the resort with a loan of € ${amount.toLocaleString('en')} at 14%. It will not do so twice.`, 'bad');
      } else {
        this.bankrupt = true;
      }
    }
  }

  /** Days the cash and overdraft would last at the average loss of the last few days; Infinity when the resort earns money. */
  get runway(): number {
    const last = this.days.slice(-5);
    if (!last.length) return Infinity;
    let p = 0;
    for (const d of last) p += sumOf(d.inc) - sumOf(d.cost);
    p /= last.length;
    return p >= 0 ? Infinity : (this.cash + this.overdraftLimit) / -p;
  }

  serialize(): EconomySave {
    return {
      cash: Math.round(this.cash),
      passPrice: this.passPrice,
      summerPrice: this.summerPrice,
      loans: this.loans,
      days: this.days.slice(-DAYS_KEPT),
      today: this.today,
      watch: this.watch,
      bailedOut: this.bailedOut,
      bankrupt: this.bankrupt,
      sandbox: this.sandbox,
      rental: this.rental,
      school: this.school,
      ...(this.rentalOpen ? {} : { rentalShut: true }),
      ...(this.schoolOpen ? {} : { schoolShut: true }),
      ledgers: [...this.ledgers].map(([id, l]) => [id, Math.round(l.net), l.paidDay, l.since, l.recent.map((v) => Math.round(v))]),
      marketing: this.marketing,
      groomers: this.groomers,
      nextLoan: this.nextLoan,
      lodged: this.lodged,
      ...(this.villageTook || this.villageTookYesterday || this.villageBeds ? { village: [Math.round(this.villageTookYesterday), Math.round(this.villageTook), this.villageBeds] as [number, number, number] } : {}),
      above: this.above.map((a) => ({ x: Math.round(a.x), z: Math.round(a.z), n: a.n })),
      hours: [...this.hours].map(([id, h]) => [id, Math.round(h * 100) / 100]),
    };
  }

  restore(s: EconomySave | undefined): void {
    if (!s) return;
    this.cash = s.cash;
    this.passPrice = s.passPrice;
    this.summerPrice = s.summerPrice ?? 11;
    this.loans = s.loans ?? [];
    this.days = s.days ?? [];
    this.today = s.today ?? blank(this.clock.day);
    this.watch = s.watch ?? 0;
    this.bailedOut = !!s.bailedOut;
    this.bankrupt = !!s.bankrupt;
    this.sandbox = !!s.sandbox;
    this.rental = !!s.rental;
    this.school = !!s.school;
    this.rentalOpen = !s.rentalShut;
    this.schoolOpen = !s.schoolShut;
    this.ledgers.clear();
    for (const [id, net, paidDay, since, recent] of s.ledgers ?? []) this.ledgers.set(id, { net, paidDay, since, recent: recent ?? [], today: 0 });
    this.marketing = s.marketing ?? 0;
    this.groomers = s.groomers ?? 2;
    this.nextLoan = s.nextLoan ?? this.loans.length + 2;
    this.lodged = s.lodged ?? 0;
    [this.villageTookYesterday, this.villageTook, this.villageBeds] = s.village ?? [0, 0, 0];
    this.above = (s.above ?? []).map((a) => ({ ...a }));
    this.hours.clear();
    for (const [id, h] of s.hours ?? []) this.hours.set(id, h);
  }
}
