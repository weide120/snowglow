import { onSnow } from './liftTypes';
import type { House } from '../gen/houses';
import { Character, TRADES, TRADE_KINDS, TRADE_LADDER, Trade, TradeEffects, TradeKind, tradeEffects } from './trades';
import { mulberry32 } from '../core/rng';
import { Network } from './network';
import { BUILDING_TYPES, Building, BuildingKind, PARKING_MAIN, PARKING_MORE, PER_CAR, PER_CAR_SHARED, Resort, TRANSPORT } from './resort';

/**
 * The village beside the resort, and the one up on the mountain where a map has it.
 *
 * The villagers are not the resort's staff. When visitors come in numbers they open businesses
 * of their own on their own ground: a guesthouse first, then a snack bar, a sports shop, holiday
 * chalets, an inn. Each is a real building on the map that guests use like any other, but its
 * money is the family's, not the resort's. What the resort gets from them is skiers who slept in
 * the village (they need no parking and ski whatever the weather), life in the lanes after the
 * lifts close, and something to answer for when it has no rental or no bar of its own.
 * A run of poor days closes the youngest of them again; the house stays, shuttered, for the
 * next family to try.
 */

/** Day visitors the village's own car park and lanes take: beyond that, people who drove up turn round. */
export const VILLAGE_PARKING = PARKING_MAIN;
/** And each car park the resort builds by the road. */
export const CAR_PARK_PLACES = PARKING_MORE;

/**
 * How many day visitors can leave a car today, if every car park leads somewhere. Those who slept
 * here need no place. (Where the car park is the way in, the first one is the resort's own big lot.)
 */
export function parkingPlaces(resort: Resort): number {
  const t = resort.transport;
  let n = t.parkRide ? TRANSPORT.parkRide.places : 0;
  for (const w of resort.waysIn()) n += w.places;
  return Math.round(n * (t.fullFree ? PER_CAR_SHARED / PER_CAR : 1));
}

/**
 * How well each way in is joined to the village, 0..1: the village itself and a car park within a
 * walk of it count in full; one joined by the ski bus by how long the wait and the ride take;
 * one with neither not at all. People who arrive by a way in that is joined pass the villagers'
 * doors, and it is on those people that the villagers build.
 */
export function villageLinks(net: Network): number[] {
  return net.gates.map((g, gi) => {
    if (gi === 0) return 1;
    let best = 0;
    for (const e of net.nodes[g.node].out) {
      if (e.to !== net.village) continue;
      if (e.kind === 'walk') best = 1;
      else if (e.kind === 'bus') best = Math.max(best, Math.max(0.35, Math.min(0.9, 1.15 - e.time / 900)));
    }
    return best;
  });
}

/**
 * The village on the mountain: how well the way up to it serves, 0.5..1.15. A cabin straight to
 * the square is worth more than three lifts and a traverse.
 */
export function hamletLink(net: Network): number {
  if (net.square < 0) return 0;
  let t = Infinity;
  for (const g of net.gates) t = Math.min(t, net.sight[1]?.[g.node] ?? Infinity);
  return isFinite(t) ? Math.max(0.5, Math.min(1.15, 1.3 - t / 1500)) : 0;
}

/** A lift that carries people on foot ends by the village on the mountain. */
export function hamletReached(resort: Resort): boolean {
  const h = resort.world.hamlet;
  return !!h && resort.lifts.some((l) => !onSnow(l.type) && Math.hypot(l.top.x - h.x, l.top.z - h.z) < h.r + 320);
}

/** What it costs the resort to buy a villager's business out. The sports shop is not for sale: open a rental instead. */
export function buyPrice(b: Building): number {
  if (b.owner !== 'village' || b.kind === 'shop' || (b.site ?? 0) > 0) return 0;
  return Math.round((BUILDING_TYPES[b.kind].cost * 1.3) / 1000) * 1000;
}

type Place = 'valley' | 'hamlet';

/** What the villagers build, in the order they think of it, and the visitors a day that each needs before anyone dares. */
const WISHES: Record<Place, { kind: BuildingKind; at: number }[]> = {
  valley: [
    { kind: 'guesthouse', at: 250 },
    { kind: 'kiosk', at: 450 },
    { kind: 'shop', at: 650 },
    { kind: 'chalets', at: 900 },
    { kind: 'hut', at: 1200 },
    { kind: 'guesthouse', at: 1550 },
    { kind: 'apres', at: 1950 },
    { kind: 'chalets', at: 2400 },
    { kind: 'guesthouse', at: 3000 },
    { kind: 'hotel', at: 3800 },
  ],
  hamlet: [
    { kind: 'hut', at: 120 },
    { kind: 'chalets', at: 500 },
    { kind: 'guesthouse', at: 1000 },
    { kind: 'kiosk', at: 1800 },
  ],
};

const FAMILIES = ['Moser', 'Huber', 'Gruber', 'Pichler', 'Steiner', 'Hofer', 'Leitner', 'Egger', 'Aigner', 'Wallner', 'Lechner', 'Kogler', 'Rainer', 'Thaler', 'Unterberger', 'Brandstätter'];
/** families who keep to their old houses and take up a trade there (the ones above build new) */
const OLD_FAMILIES = ['Berger', 'Fuchs', 'Winkler', 'Haas', 'Lang', 'Mair', 'Kofler', 'Schwaiger', 'Oberhofer', 'Hörmann', 'Feichtner', 'Strasser', 'Angerer', 'Kirchner', 'Stadler', 'Riedl'];
const NAMED: Partial<Record<BuildingKind, (f: string) => string>> = {
  guesthouse: (f) => `Pension ${f}`,
  chalets: (f) => `Ferienhäuser ${f}`,
  kiosk: (f) => `Imbiss ${f}`,
  hut: (f) => `Gasthaus ${f}`,
  apres: (f) => `${f}s Stadl`,
  shop: (f) => `Sport ${f}`,
  hotel: (f) => `Hotel ${f}`,
};
export const VENUE_WORD: Partial<Record<BuildingKind, string>> = { guesthouse: 'a guesthouse', chalets: 'holiday chalets', kiosk: 'a snack bar', hut: 'an inn', apres: 'a bar', shop: 'a sports shop', hotel: 'a hotel' };
const BUILD_DAYS: Partial<Record<BuildingKind, number>> = { guesthouse: 4, chalets: 3, kiosk: 2, hut: 4, apres: 3, shop: 3, hotel: 6 };

export interface VillageSave {
  recent: number[];
  lastStart: number;
  slack: [number, number];
  trades?: Trade[];
  summers?: number[];
  lastTrade?: number;
  tradeSlack?: number;
}

export interface VillageDay {
  /** the day that has just ended, counted from the start of the game */
  day: number;
  visitors: number;
  winter: boolean;
  /** of those visitors, how many came by a way that leads past the villagers' doors (all of them, where nothing says otherwise) */
  through?: number;
  /** the resort has a ski rental of its own */
  rental: boolean;
  /** what the resort has become: with it the villagers think about trades in their old houses */
  character?: Character;
  say: (text: string, tone?: 'good' | 'warn' | '') => void;
}

export class Village {
  /** visitors who came past the villagers' doors on the last few winter days: the trade they judge by */
  recent: number[] = [];
  /** the day somebody last started building, reopened or gave up */
  lastStart = -99;
  /** days running with more businesses open than the trade carries, in the valley and on the mountain */
  slack: [number, number] = [0, 0];
  /** the trades taken up in the old houses, in the order they opened */
  trades: Trade[] = [];
  /** visitors on the last few summer days */
  summers: number[] = [];
  /** the day a trade last opened, reopened or shut */
  lastTrade = -99;
  /** days running with more trades open than the visitors carry */
  tradeSlack = 0;
  /** called when a trade opens or shuts */
  onTrades: (() => void) | null = null;

  constructor(
    private readonly resort: Resort,
    private readonly seed: number,
  ) {}

  /** The villagers' businesses, building sites and shuttered houses included. */
  get venues(): Building[] {
    return this.resort.buildings.filter((b) => b.owner === 'village');
  }

  /** Mean visitors a day over the last winter days. */
  get trade(): number {
    if (!this.recent.length) return 0;
    return this.recent.reduce((a, v) => a + v, 0) / this.recent.length;
  }

  /** Mean visitors a day over the last summer days. */
  get summerTrade(): number {
    if (!this.summers.length) return 0;
    return this.summers.reduce((a, v) => a + v, 0) / this.summers.length;
  }

  /** What the open trades do for the resort, added up. */
  effects(): TradeEffects {
    return tradeEffects(this.trades, { baths: this.resort.buildings.some((b) => b.kind === 'spa' && b.open && !b.owner) });
  }

  /** The trade in one of the old houses, if it has one. */
  tradeIn(house: number): Trade | null {
    return this.trades.find((t) => t.house === house) ?? null;
  }

  /** A line about the trade in one of the old houses; null when it has none. */
  tradeNote(house: number): string | null {
    const tr = this.tradeIn(house);
    const h = this.resort.world.houses[house];
    if (!tr || !h) return null;
    const ty = TRADES[tr.kind];
    if (!tr.open) return `${tr.name}: the ${tr.family} family shut their ${ty.name.toLowerCase()} when the visitors stayed away. It opens again when they come back`;
    return `${tr.name}, the ${tr.family} family’s ${ty.name.toLowerCase()} ${this.whereWords(h)}: ${ty.does}`;
  }

  /** Where one of the old houses stands, in words. */
  whereWords(h: House): string {
    if (h.place === 'hamlet') return h.fromHeart < 50 ? 'by the church up in the village on the mountain' : 'up in the village on the mountain';
    if (h.place === 'lone') return 'on their farm down the valley';
    return h.fromHeart < 62 ? 'by the church' : h.fromHeart < 120 ? 'in the village' : 'at the edge of the village';
  }

  /** The trade that would open next, and the visitors a day it waits for; null when the villagers have none in mind. */
  nextTrade(c: Character): { kind: TradeKind; at: number; house: House } | null {
    if (this.trades.length >= TRADE_LADDER.length) return null;
    const open = this.trades.filter((t) => t.open).length;
    const at = TRADE_LADDER[Math.min(open, TRADE_LADDER.length - 1)];
    const pick = this.pickTrade(c);
    return pick ? { ...pick, at } : null;
  }

  /** Houses whose people may take up a trade: where the villagers build at all, and no trade in them yet. */
  private freeHouses(): House[] {
    const w = this.resort.world;
    const taken = new Set(this.trades.map((t) => t.house));
    return w.houses.filter((h) => {
      if (h.role === 'church' || h.role === 'lodge' || taken.has(h.id)) return false;
      if (h.place === 'hamlet') return hamletReached(this.resort);
      // (down in the valley: wherever visitors pass)
      return w.arrival === 'village' || h.place === 'lone';
    });
  }

  /** The trade that suits the resort best among those nobody has taken up, and the house for it. */
  private pickTrade(c: Character): { kind: TradeKind; house: House } | null {
    const free = this.freeHouses();
    if (!free.length) return null;
    const have = new Set(this.trades.map((t) => t.kind));
    // (no two mountains quite alike: each has its own leanings)
    const lean = mulberry32(this.seed * 311 + 7);
    let best: { kind: TradeKind; house: House } | null = null;
    let bestFit = 0.3;
    for (const kind of TRADE_KINDS) {
      const bias = 0.85 + lean() * 0.3;
      if (have.has(kind)) continue;
      const t = TRADES[kind];
      const fit = t.fit(c) * bias;
      if (fit <= bestFit) continue;
      const house = this.houseFor(t.where, free);
      if (!house) continue;
      bestFit = fit;
      best = { kind, house };
    }
    return best;
  }

  /** A free house of the kind a trade wants. */
  private houseFor(where: 'heart' | 'any' | 'edge' | 'farm', free: House[]): House | null {
    const houses = free.filter((h) => h.role === 'house');
    const byHeart = houses.slice().sort((a, b) => a.fromHeart - b.fromHeart);
    if (where === 'heart') return byHeart[0] ?? null;
    if (where === 'edge') return byHeart[byHeart.length - 1] ?? null;
    if (where === 'farm') return free.find((h) => h.role === 'farm') ?? byHeart.filter((h) => h.barn).pop() ?? byHeart[byHeart.length - 1] ?? null;
    // anywhere: a house in the middle of the list, neither on the square nor out by the fields
    return byHeart[Math.floor(byHeart.length / 2)] ?? null;
  }

  /** The day's thinking about trades: with enough people passing, the best-suited one opens; after a poor stretch the youngest shuts. */
  private tradeDay(c: VillageDay, ch: Character): void {
    if (this.recent.length < 3) return;
    const open = this.trades.filter((t) => t.open).length;
    const want = TRADE_LADDER.filter((v) => this.trade >= v).length;
    if (open < want) {
      this.tradeSlack = 0;
      if (c.day - this.lastTrade < 4 || c.day - this.lastStart < 2) return;
      const shut = this.trades.find((t) => !t.open);
      if (shut) {
        shut.open = true;
        this.lastTrade = c.day;
        c.say(`${shut.name} is open again: the visitors are back`, 'good');
        this.onTrades?.();
        return;
      }
      const pick = this.pickTrade(ch);
      if (!pick) return;
      const t = TRADES[pick.kind];
      const family = this.oldFamily();
      const name = t.named(family);
      this.trades.push({ kind: pick.kind, house: pick.house.id, family, name, since: c.day, open: true });
      this.lastTrade = c.day;
      c.say(`The ${family} family has opened ${t.word} in their house ${this.whereWords(pick.house)}. ${name}: ${t.does}`, 'good');
      this.onTrades?.();
    } else if (c.winter && open > want + 1) {
      if (++this.tradeSlack < 8) return;
      this.tradeSlack = 0;
      const last = this.trades.filter((t) => t.open).pop();
      if (!last) return;
      last.open = false;
      this.lastTrade = c.day;
      c.say(`${last.name} has shut: too few people came past these last days. The sign stays over the door until trade comes back`, 'warn');
      this.onTrades?.();
    } else this.tradeSlack = 0;
  }

  /** A family of the old houses that has no trade yet (the same ones in the same order for a given map). */
  private oldFamily(): string {
    const taken = new Set(this.trades.map((t) => t.family));
    const rnd = mulberry32(this.seed * 173 + 11);
    const order = OLD_FAMILIES.map((f) => ({ f, k: rnd() })).sort((a, b) => a.k - b.k);
    return (order.find((o) => !taken.has(o.f)) ?? order[0]).f;
  }

  /** Whether a villager's house stands in the valley or up in the village on the mountain. */
  placeOf(b: { x: number; z: number }): Place {
    const h = this.resort.world.hamlet;
    return h && Math.hypot(b.x - h.x, b.z - h.z) < h.r + 260 ? 'hamlet' : 'valley';
  }

  /** The next business the trade would carry and nobody has yet opened, with the visitors a day it waits for. */
  next(place: Place): { kind: BuildingKind; at: number } | null {
    if (!this.builds(place)) return null;
    const have = this.venues.filter((b) => this.placeOf(b) === place);
    const shut = have.find((b) => !b.open && !(b.site ?? 0));
    const open = have.filter((b) => b.open || (b.site ?? 0) > 0).length;
    const list = WISHES[place];
    if (shut) return { kind: shut.kind, at: list[Math.min(open, list.length - 1)].at };
    return have.length < list.length ? list[have.length] : null;
  }

  /** Villagers build in the valley where the village is; up on the mountain once a lift brings people there. */
  private builds(place: Place): boolean {
    const w = this.resort.world;
    return place === 'valley' ? w.arrival === 'village' : hamletReached(this.resort);
  }

  /** The day is over: sites move on a day; with the trade there, somebody builds or reopens; after a poor stretch, somebody gives up. */
  endDay(c: VillageDay): void {
    const r = this.resort;
    if (c.winter) {
      this.recent.push(c.through ?? c.visitors);
      if (this.recent.length > 5) this.recent.shift();
    } else {
      this.summers.push(c.visitors);
      if (this.summers.length > 5) this.summers.shift();
    }
    if (c.character) this.tradeDay(c, { ...c.character, trade: this.trade, summer: this.summerTrade });
    for (const b of this.venues) {
      if (!((b.site ?? 0) > 0)) continue;
      b.site = b.site! - 1;
      if (b.site > 0) continue;
      r.setBuilding(b.id, { open: true });
      const where = this.placeOf(b) === 'hamlet' ? 'up in the village on the mountain' : 'in the village';
      const t = BUILDING_TYPES[b.kind];
      const what =
        t.role === 'beds'
          ? `${t.places} beds that are not yours to fill, whose guests ski here every day and need nowhere to park`
          : b.kind === 'shop'
            ? c.rental
              ? 'it hires out skis, and takes a share of your rental\u2019s trade'
              : 'it hires out skis, since nobody else does'
            : 'somewhere to sit down that is not yours, and one more reason to come';
      c.say(`${b.name} has opened ${where}: ${what}`, 'good');
    }
    if (this.recent.length < 3) return;
    const trade = this.trade;
    (['valley', 'hamlet'] as Place[]).forEach((place, pi) => {
      if (!this.builds(place)) return;
      const list = WISHES[place];
      const have = this.venues.filter((b) => this.placeOf(b) === place);
      const want = list.filter((w) => trade >= w.at).length;
      const open = have.filter((b) => b.open).length;
      const building = have.some((b) => (b.site ?? 0) > 0);
      if (open + (building ? 1 : 0) < want) {
        this.slack[pi] = 0;
        if (c.day - this.lastStart < 3) return;
        const shut = have.find((b) => !b.open && !(b.site ?? 0));
        if (shut) {
          r.setBuilding(shut.id, { open: true });
          this.lastStart = c.day;
          c.say(`${shut.name} is open again: the visitors are back`, 'good');
          return;
        }
        if (have.length >= list.length) return;
        let kind = list[have.length].kind;
        // nobody opens a second ski hire beside the resort's own
        if (kind === 'shop' && c.rental) kind = 'chalets';
        const plan = this.findSite(kind, place, c.day);
        if (!plan) return;
        const family = this.family();
        const days = BUILD_DAYS[kind] ?? 3;
        r.addBuilding(plan, { name: (NAMED[kind] ?? ((f: string) => `Haus ${f}`))(family), record: false, owner: 'village', family, site: days });
        this.lastStart = c.day;
        c.say(`The ${family} family is building ${VENUE_WORD[kind] ?? 'a house'} ${place === 'hamlet' ? 'up in the village on the mountain' : 'at the edge of the village'}: it opens in ${days} days`, '');
      } else if (c.winter && open > want + 1) {
        // two more than the trade carries, for eight days running: the youngest gives up
        if (++this.slack[pi] < 8) return;
        this.slack[pi] = 0;
        const last = have.filter((b) => b.open).pop();
        if (!last) return;
        r.setBuilding(last.id, { open: false });
        this.lastStart = c.day;
        c.say(`${last.name} has closed its doors: too few visitors these last days. The house stands shuttered until trade comes back`, 'warn');
      } else this.slack[pi] = 0;
    });
  }

  /** A family that has no business yet (the same ones in the same order for a given map). */
  private family(): string {
    const taken = new Set(this.venues.map((b) => b.family));
    const rnd = mulberry32(this.seed * 71 + 3);
    const order = FAMILIES.map((f) => ({ f, k: rnd() })).sort((a, b) => a.k - b.k);
    return (order.find((o) => !taken.has(o.f)) ?? order[0]).f;
  }

  /**
   * Ground for a new house: gentle, near the houses, clear of everything the resort has built
   * and of its pistes and stations by a good margin, so that it never stands in the resort's way.
   */
  private findSite(kind: BuildingKind, place: Place, day: number): ReturnType<Resort['planBuilding']> | null {
    const r = this.resort;
    const w = r.world;
    const t = BUILDING_TYPES[kind];
    const up = w.uphill;
    const c = place === 'hamlet' ? w.hamlet! : { x: w.village.x - up.x * 30, z: w.village.z - up.z * 30 };
    const rnd = mulberry32(this.seed * 131 + r.buildings.length * 17 + day * 7);
    const half = w.size / 2;
    let best: ReturnType<Resort['planBuilding']> | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < 320; i++) {
      const a = rnd() * Math.PI * 2;
      const rr = place === 'hamlet' ? 45 + rnd() * 190 : 80 + rnd() * 270;
      const x = c.x + Math.cos(a) * rr;
      const z = c.z + Math.sin(a) * rr;
      const jitter = rnd();
      if (Math.abs(x) > half - 60 || Math.abs(z) > half - 60) continue;
      if (w.slopeAt(x, z) > 0.2) continue;
      // the front looks to the middle of the village. Up on the mountain there is no room but among
      // the houses, on the village's own ground
      const plan = r.planBuilding(kind, x, z, Math.atan2(c.x - x, c.z - z), -1, place === 'hamlet');
      if (plan.issues.length) continue;
      let clear = true;
      // not across the way people walk from a station to the square
      if (place === 'hamlet') {
        for (const l of r.lifts) {
          for (const st of l.stations) {
            const dx = c.x - st.x;
            const dz = c.z - st.z;
            const len2 = dx * dx + dz * dz;
            if (len2 > (w.hamlet!.r + 320) ** 2 || len2 < 1) continue;
            const f = Math.max(0, Math.min(1, ((x - st.x) * dx + (z - st.z) * dz) / len2));
            if (Math.hypot(x - (st.x + dx * f), z - (st.z + dz * f)) < t.radius + 7) clear = false;
          }
        }
      }
      for (let q = 0; q < 8 && clear; q++) {
        const px = x + Math.cos((q * Math.PI) / 4) * (t.radius + 16);
        const pz = z + Math.sin((q * Math.PI) / 4) * (t.radius + 16);
        const k = Math.round((pz + half) / w.cell) * w.grid + Math.round((px + half) / w.cell);
        if (w.pisteCover[k] > 0.15) clear = false;
      }
      for (const l of r.lifts) for (const st of l.stations) if (Math.hypot(st.x - x, st.z - z) < t.radius + 48) clear = false;
      if (!clear) continue;
      // near the middle, and on open ground rather than in the trees
      const score = -rr / 120 - r.forestAt(x, z) * 2.5 + jitter * 0.6;
      if (score > bestScore) {
        bestScore = score;
        best = plan;
      }
    }
    return best;
  }

  serialize(): VillageSave {
    return { recent: this.recent.slice(), lastStart: this.lastStart, slack: [this.slack[0], this.slack[1]], trades: this.trades.map((t) => ({ ...t })), summers: this.summers.slice(), lastTrade: this.lastTrade, tradeSlack: this.tradeSlack };
  }

  restore(s: VillageSave | undefined): void {
    if (!s) return;
    this.recent = Array.isArray(s.recent) ? s.recent.slice(-5) : [];
    this.lastStart = s.lastStart ?? -99;
    this.slack = [s.slack?.[0] ?? 0, s.slack?.[1] ?? 0];
    // (a trade whose house or kind this version does not know is left out)
    const houses = this.resort.world.houses;
    this.trades = (s.trades ?? []).filter((t) => TRADES[t.kind] && houses[t.house] && houses[t.house].role !== 'church').map((t) => ({ ...t }));
    this.summers = Array.isArray(s.summers) ? s.summers.slice(-5) : [];
    this.lastTrade = s.lastTrade ?? -99;
    this.tradeSlack = s.tradeSlack ?? 0;
    this.onTrades?.();
  }
}
