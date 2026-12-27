/**
 * The trades villagers take up in their own old houses once the resort brings people past the
 * door: a bakery, a doctor, mountain guides, a sleigh at the farm. Unlike the guesthouses and
 * bars they build new, a trade needs no building site: a sign goes up over a door that was
 * always there. What opens is not a fixed list: each trade asks how well it suits the resort
 * as it has become, and the best fit opens first. Each does one thing of its own for the resort.
 */

export type TradeKind = 'bakery' | 'grocer' | 'kindergarten' | 'doctor' | 'guides' | 'sleighs' | 'toboggans' | 'museum' | 'cinema' | 'pool' | 'grouphouse' | 'campsite' | 'disco' | 'buses';

export interface Trade {
  kind: TradeKind;
  /** the house it is in: `world.houses[house]` */
  house: number;
  family: string;
  name: string;
  /** the day it opened, counted from the start of the game */
  since: number;
  open: boolean;
}

/** What the resort has become, as the villagers see it when they wonder what would pay. */
export interface Character {
  /** visitors a day over the last winter days */
  trade: number;
  /** visitors a day over the last summer days */
  summer: number;
  /** share of the piste length that is green or blue, 0..1 */
  gentle: number;
  /** share that is black, 0..1 */
  steep: number;
  /** guests in the resort's and the villagers' beds last night */
  beds: number;
  /** beds in holiday houses, the resort's and the villagers' */
  selfCatering: number;
  school: boolean;
  /** bars open in the evening, the resort's and the villagers' */
  bars: number;
  /** runs with floodlights */
  nightRuns: number;
  /** kilometres of summer path and trail */
  paths: number;
  /** summer attractions standing */
  summerThings: number;
  /** people hurt on the runs a day, lately */
  hurt: number;
  /** buses the resort pays for: those on the ski bus line, and one for the bus from the valley towns */
  buses: number;
  /** metres from the village up to the highest station */
  rise: number;
  lake: boolean;
  /** the resort has thermal baths of its own */
  baths: boolean;
  /** huts and restaurants of the resort's own on the mountain */
  huts: number;
}

/** What the open trades do for the resort, added up. */
export interface TradeEffects {
  /** evening life that fills beds, on top of the resort's own: in winter, and in summer */
  lifeWinter: number;
  lifeSummer: number;
  /** holiday houses fill better by this share */
  selfCatering: number;
  /** more of each kind of skier, as a share: beginners, easy-going, good, experts */
  skiers: [number, number, number, number];
  /** more summer walkers, as a share */
  walkers: number;
  /** share taken off what an accident on the runs costs */
  accidents: number;
  /** share taken off what the buses cost */
  buses: number;
  /** share taken off what the huts' kitchens pay for their goods */
  kitchens: number;
  /** beds that are the villagers' own: in winter, and in summer */
  bedsWinter: number;
  bedsSummer: number;
}

export const noTrades = (): TradeEffects => ({ lifeWinter: 0, lifeSummer: 0, selfCatering: 0, skiers: [0, 0, 0, 0], walkers: 0, accidents: 0, buses: 0, kitchens: 0, bedsWinter: 0, bedsSummer: 0 });

export interface TradeType {
  id: TradeKind;
  /** as a heading */
  name: string;
  /** in a sentence: "…has opened a bakery" */
  word: string;
  named: (family: string) => string;
  /** what it does for the resort, to follow a colon */
  does: string;
  /** the same in a few words, for a list */
  short: string;
  /** the kind of house it wants: by the church, anywhere, at the edge, or a farm with a barn */
  where: 'heart' | 'any' | 'edge' | 'farm';
  /** open all year, or only in one season (the sign stays up; the door is shut) */
  season: 'all' | 'winter' | 'summer';
  /** how well it suits the resort: about 1 is a natural, under 0.3 nobody thinks of it */
  fit: (c: Character) => number;
  /** what it adds */
  effect: (fx: TradeEffects, c: { baths: boolean }) => void;
}

const sat = (v: number): number => Math.min(1, Math.max(0, v));

export const TRADES: Record<TradeKind, TradeType> = {
  bakery: {
    id: 'bakery',
    name: 'Bakery',
    word: 'a bakery',
    named: (f) => `Bäckerei ${f}`,
    does: 'your huts buy their bread and cakes there instead of having them driven up from the valley, and their kitchens cost you 6 % less',
    short: 'huts’ kitchens 6 % cheaper',
    where: 'heart',
    season: 'all',
    fit: (c) => 0.45 + 0.5 * sat(c.huts / 3) + 0.3 * sat(c.beds / 250),
    effect: (fx) => {
      fx.kitchens += 0.06;
    },
  },
  grocer: {
    id: 'grocer',
    name: 'Grocer',
    word: 'a grocer’s shop',
    named: (f) => `Kaufhaus ${f}`,
    does: 'people in holiday houses can shop for their supper without a car, and those houses fill better by an eighth',
    short: 'holiday houses fill 12 % better',
    where: 'heart',
    season: 'all',
    fit: (c) => 0.2 + 0.9 * sat(c.selfCatering / 70) + 0.2 * sat(c.beds / 400),
    effect: (fx) => {
      fx.selfCatering += 0.12;
    },
  },
  kindergarten: {
    id: 'kindergarten',
    name: 'Children’s club',
    word: 'a children’s club',
    named: (f) => `Kinderland ${f}`,
    does: 'parents can leave the little ones for a morning, and more beginners and easy-going skiers come',
    short: 'more beginners and easy-going skiers',
    where: 'any',
    season: 'winter',
    fit: (c) => 0.15 + 0.75 * c.gentle + (c.school ? 0.3 : 0) - 0.4 * c.steep,
    effect: (fx) => {
      fx.skiers[0] += 0.08;
      fx.skiers[1] += 0.04;
    },
  },
  doctor: {
    id: 'doctor',
    name: 'Doctor',
    word: 'a doctor’s practice',
    named: (f) => `Dr. ${f}`,
    does: 'sprains and breaks are seen to in the village instead of in the valley hospital, and an accident on the runs costs you a third less',
    short: 'accidents cost a third less',
    where: 'heart',
    season: 'all',
    fit: (c) => 0.2 + 0.6 * sat(c.hurt / 2.5) + 0.4 * sat(c.trade / 1800),
    effect: (fx) => {
      fx.accidents += 0.33;
    },
  },
  guides: {
    id: 'guides',
    name: 'Mountain guides',
    word: 'a mountain guides’ office',
    named: (f) => `Bergführer ${f}`,
    does: 'experts come for a day out with a guide, and in summer more walkers',
    short: 'more experts; more walkers in summer',
    where: 'any',
    season: 'all',
    fit: (c) => 0.1 + 0.9 * sat(c.steep * 4) + 0.35 * sat((c.rise - 500) / 700) + 0.3 * sat(c.paths / 8),
    effect: (fx) => {
      fx.skiers[3] += 0.1;
      fx.skiers[2] += 0.02;
      fx.walkers += 0.08;
    },
  },
  sleighs: {
    id: 'sleighs',
    name: 'Horse sleighs',
    word: 'a sleigh-ride business',
    named: (f) => `Pferdeschlitten ${f}`,
    does: 'a sleigh ride through the valley at dusk is one more reason to stay the night',
    short: 'more guests stay the night in winter',
    where: 'farm',
    season: 'winter',
    fit: (c) => 0.25 + 0.6 * sat(c.beds / 300) + 0.2 * c.gentle,
    effect: (fx) => {
      fx.lifeWinter += 0.04;
    },
  },
  toboggans: {
    id: 'toboggans',
    name: 'Toboggan hire',
    word: 'a toboggan hire',
    named: (f) => `Rodelverleih ${f}`,
    does: 'sledges for the children and for the evening, and a few more beginners for it',
    short: 'more beginners; a little evening life',
    where: 'any',
    season: 'winter',
    fit: (c) => 0.2 + 0.5 * c.gentle + 0.25 * sat(c.nightRuns / 2) + 0.2 * sat(c.beds / 300),
    effect: (fx) => {
      fx.skiers[0] += 0.04;
      fx.lifeWinter += 0.02;
    },
  },
  museum: {
    id: 'museum',
    name: 'Village museum',
    word: 'a village museum',
    named: (f) => `Heimatmuseum ${f}`,
    does: 'the valley’s story in three rooms brings walkers in summer, and is somewhere to go when it rains',
    short: 'more walkers in summer',
    where: 'heart',
    season: 'all',
    fit: (c) => 0.15 + 0.7 * sat(c.summer / 350) + 0.25 * sat(c.paths / 8),
    effect: (fx) => {
      fx.walkers += 0.06;
      fx.lifeSummer += 0.03;
    },
  },
  cinema: {
    id: 'cinema',
    name: 'Cinema',
    word: 'a small cinema',
    named: (f) => `Lichtspiele ${f}`,
    does: 'a film in the evening is one more reason to stay the night, winter and summer',
    short: 'more guests stay the night',
    where: 'heart',
    season: 'all',
    fit: (c) => 0.1 + 0.9 * sat(c.beds / 380),
    effect: (fx) => {
      fx.lifeWinter += 0.03;
      fx.lifeSummer += 0.03;
    },
  },
  pool: {
    id: 'pool',
    name: 'Indoor pool',
    word: 'an indoor pool',
    named: (f) => `Hallenbad ${f}`,
    does: 'guests in the beds have somewhere to go after skiing, and stay the night more readily',
    short: 'more guests stay the night',
    where: 'edge',
    season: 'all',
    // (nobody builds a pool beside the resort's own baths)
    fit: (c) => (c.baths ? 0 : 0.05 + 0.8 * sat(c.beds / 420) + 0.2 * c.gentle),
    effect: (fx, c) => {
      if (c.baths) return;
      fx.lifeWinter += 0.05;
      fx.lifeSummer += 0.03;
    },
  },
  grouphouse: {
    id: 'grouphouse',
    name: 'Youth lodge',
    word: 'a lodge for school classes and clubs',
    named: (f) => `Jugendhaus ${f}`,
    does: 'forty-eight bunks for school classes, whose skiers need no parking',
    short: '48 beds in winter',
    where: 'edge',
    season: 'winter',
    fit: (c) => 0.15 + 0.55 * c.gentle + (c.school ? 0.35 : 0) + 0.2 * sat(c.trade / 1500),
    effect: (fx) => {
      fx.bedsWinter += 48;
    },
  },
  campsite: {
    id: 'campsite',
    name: 'Campsite',
    word: 'a campsite',
    named: (f) => `Camping ${f}`,
    does: 'tents and caravans on the meadow in summer: seventy walkers who are already here in the morning',
    short: '70 places in summer',
    where: 'farm',
    season: 'summer',
    fit: (c) => 0.05 + 0.75 * sat(c.summer / 300) + 0.3 * sat(c.paths / 6) + (c.lake ? 0.2 : 0) + 0.2 * sat(c.summerThings / 3),
    effect: (fx) => {
      fx.bedsSummer += 70;
    },
  },
  disco: {
    id: 'disco',
    name: 'Dance bar',
    word: 'a dance bar',
    named: (f) => `Tenne ${f}`,
    does: 'dancing till two keeps the young in the village overnight',
    short: 'more guests stay the night in winter',
    where: 'edge',
    season: 'winter',
    fit: (c) => 0.5 * sat(c.bars / 2) + 0.3 * sat(c.nightRuns / 2) + 0.4 * sat(c.beds / 450) - 0.25 * c.gentle,
    effect: (fx) => {
      fx.lifeWinter += 0.06;
    },
  },
  buses: {
    id: 'buses',
    name: 'Bus firm',
    word: 'a bus firm',
    named: (f) => `Busreisen ${f}`,
    does: 'a local firm drives your buses, and the ski bus and the bus from the valley towns cost a quarter less',
    short: 'buses cost a quarter less',
    where: 'edge',
    season: 'all',
    fit: (c) => 0.75 * sat(c.buses / 2) + 0.2 * sat(c.trade / 2000),
    effect: (fx) => {
      fx.buses += 0.25;
    },
  },
};

export const TRADE_KINDS = Object.keys(TRADES) as TradeKind[];

/** Visitors a day past the villagers' doors that the first, second, third… trade waits for. */
export const TRADE_LADDER = [220, 380, 560, 760, 1000, 1300, 1650, 2050, 2500, 3000];

/** The most the trades together can add to the evening life that fills beds. */
const LIFE_CAP = 0.12;

/** What the open trades add up to. */
export function tradeEffects(trades: Trade[], c: { baths: boolean }): TradeEffects {
  const fx = noTrades();
  for (const t of trades) if (t.open) TRADES[t.kind].effect(fx, c);
  fx.lifeWinter = Math.min(LIFE_CAP, fx.lifeWinter);
  fx.lifeSummer = Math.min(LIFE_CAP, fx.lifeSummer);
  return fx;
}

/** Whether a trade's door is open in this season. */
export function tradeInSeason(kind: TradeKind, winter: boolean): boolean {
  const s = TRADES[kind].season;
  return s === 'all' || (s === 'winter') === winter;
}
