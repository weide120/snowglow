import { DayBook, Economy, sumOf } from './economy';
import { DayStats } from './people';
import { BUILDING_TYPES, Resort } from './resort';

/**
 * Things to aim for. The valley's tourism board pays a grant for each one reached, so the first
 * goals also help pay for the next thing to build. They can be reached in any order; the panel
 * shows the next few that are still open, with how far along each is.
 */
export interface GoalDef {
  id: string;
  title: string;
  /** one line on what counts and why it is worth doing */
  why: string;
  /** euros granted */
  reward: number;
  /** how far along, 0..1, and the same in words */
  measure(g: Goals): [number, string];
}

export interface GoalView extends GoalDef {
  done: boolean;
  /** the game day it was reached; 0 for something already there when goals began */
  day: number;
  progress: number;
  text: string;
}

/** A year's accounts, from the first of December to the end of November. */
export interface SeasonReport {
  /** only in a game saved when the accounts were closed twice a year: which half this was */
  winter?: boolean;
  year: number;
  days: number;
  visitors: number;
  /** of them, those who came to ski; the rest came on foot or with a bike */
  skiers?: number;
  /** what skiers paid for passes, and what those on foot or with a bike paid for tickets and hire */
  skiTickets?: number;
  footTickets?: number;
  profit: number;
  /** mean mood of the days that had visitors, 0..100 */
  mood: number;
  /** most visitors in one day */
  best: number;
}

export interface GoalsSave {
  done: Record<string, number>;
  baseId: number;
  best: number;
  bestMood: number;
  summerDay: boolean;
  /** most skiers on one evening under the floodlights */
  bestEvening?: number;
  seasons: SeasonReport[];
  running: SeasonReport & { moodN: number };
}

const num = (v: number) => Math.round(v).toLocaleString('en');
const euro = (v: number) => `€ ${num(v)}`;
const yes = (ok: boolean, not: string): [number, string] => [ok ? 1 : 0, ok ? 'done' : not];
const upTo = (have: number, want: number, text: string): [number, string] => [Math.min(1, Math.max(0, have / want)), text];
const CLASS_NAMES = ['green', 'blue', 'red', 'black'];

const visitors = (n: number, reward: number): GoalDef => ({
  id: `v${n}`,
  title: `${num(n)} visitors in one day`,
  why: 'More people come for more runs to ski, lifts without long queues, a fair price and a good name.',
  reward,
  measure: (g) => upTo(g.best, n, `best day so far: ${num(g.best)}`),
});
const pistes = (km: number, reward: number): GoalDef => ({
  id: `km${km}`,
  title: `${km} km of pistes`,
  why: 'Length is what good skiers count. Long runs from high up are worth more than many short ones.',
  reward,
  measure: (g) => upTo(g.km, km, `${g.km.toFixed(1)} km now`),
});
const winterProfit = (amount: number, reward: number): GoalDef => ({
  id: `w${amount / 1000}`,
  title: `A year that earns ${euro(amount)}`,
  why: 'Profit over one year, December to November, before loans are repaid: it counts from the day the year so far has earned it. Building does not count against it.',
  reward,
  measure: (g) => {
    const best = Math.max(0, ...g.seasons.map((s) => s.profit), g.running.profit);
    return upTo(best, amount, g.running.days ? `this year so far: ${euro(g.running.profit)}` : `best year: ${euro(best)}`);
  },
});

export const GOALS: GoalDef[] = [
  {
    id: 'own',
    title: 'Cut a run of your own',
    why: 'Pick the run tool and click down the mountain from a lift’s top station. Its colour comes from how steep the ground really is.',
    reward: 10_000,
    measure: (g) => yes(g.resort.runs.some((r) => r.id > g.baseId), 'not yet'),
  },
  {
    id: 'eat',
    title: 'Somewhere to eat on the mountain',
    why: 'A snack bar or a hut beside a run. People who can sit down and warm up stay longer and leave happier.',
    reward: 15_000,
    measure: (g) => yes(g.resort.buildings.some((b) => b.open && !b.owner && BUILDING_TYPES[b.kind].role === 'food'), 'nothing open yet'),
  },
  visitors(1000, 20_000),
  {
    id: 'lift',
    title: 'Build a new lift',
    why: 'A second way up opens new ground and takes the queue off the first. The wind map shows where a line would stand still.',
    reward: 25_000,
    measure: (g) => yes(g.resort.lifts.some((l) => l.id > g.baseId), 'not yet'),
  },
  pistes(8, 25_000),
  {
    id: 'happy',
    title: 'A day that sends people home happy',
    why: 'A mood of 70 or more on a day with at least 300 visitors. Short queues, groomed runs and a place to eat do it.',
    reward: 20_000,
    measure: (g) => upTo(g.bestMood, 70, g.bestMood ? `best so far: ${Math.round(g.bestMood)} of 100` : 'no busy day yet'),
  },
  {
    id: 'colours',
    title: 'A run of every colour',
    why: 'Green, blue, red and black: each kind of skier wants ground of their own, and stays away without it.',
    reward: 30_000,
    measure: (g) => {
      const missing = CLASS_NAMES.filter((_, c) => !g.resort.runs.some((r) => r.cls === c));
      return [(4 - missing.length) / 4, missing.length ? `missing: ${missing.join(', ')}` : 'done'];
    },
  },
  {
    id: 'cannons',
    title: 'Snow you can count on',
    why: 'Fit snowmaking on 500 m of run or more, from a run’s card: all of a run, or just the low stretch that goes bare first. In a thin winter the low runs shut without it.',
    reward: 20_000,
    measure: (g) => {
      const metres = g.resort.runs.reduce((a, r) => a + (r.cannons ? r.gunTo - r.gunFrom : 0), 0);
      return [Math.min(1, metres / 500), metres >= 500 ? 'done' : metres > 0 ? `${Math.round(metres)} of 500 m` : 'no run has cannons'];
    },
  },
  visitors(1500, 40_000),
  {
    id: 'beds',
    title: 'Beds in the village',
    why: 'A guesthouse or a hotel. Its guests ski every day of their stay, whatever the weather does.',
    reward: 30_000,
    measure: (g) => yes(g.resort.buildings.some((b) => b.open && !b.owner && BUILDING_TYPES[b.kind].role === 'beds'), 'nowhere to stay yet'),
  },
  {
    id: 'fun',
    title: 'Something to do after skiing',
    why: 'An après-ski bar where the runs end, an ice rink, thermal baths or a viewing platform, from the house tool under Fun. They earn a little themselves and keep your beds fuller.',
    reward: 20_000,
    measure: (g) => yes(g.resort.buildings.some((b) => b.open && !b.owner && BUILDING_TYPES[b.kind].role === 'fun'), 'nothing yet'),
  },
  {
    id: 'night',
    title: 'An evening under the lights',
    why: 'Floodlights along a run, from its card, open it again from a quarter to six until nine. Two hundred skiers in one evening earns the grant; guests in your own beds come out for free.',
    reward: 25_000,
    measure: (g) => upTo(g.bestEvening, 200, g.bestEvening > 0 ? `best evening so far: ${num(g.bestEvening)}` : g.resort.litLength > 0 ? 'no evening yet' : 'no run has floodlights'),
  },
  winterProfit(300_000, 30_000),
  {
    id: 'high',
    title: 'Up into the high snow',
    why: 'A lift whose top station stands high on the mountain. Up there the snow comes earlier and stays, but so does the wind.',
    reward: 50_000,
    measure: (g) => {
      const top = Math.max(0, ...g.resort.lifts.map((l) => l.top.y));
      return [Math.min(1, Math.max(0, (top - g.valley) / (g.highLine - g.valley))), `${num(g.highLine)} m to reach · highest station now ${num(top)} m`];
    },
  },
  {
    id: 'summer',
    title: 'A walkers’ day in profit',
    why: 'A day on which most who came were on foot or on a bike, and which ended in profit. They pay less than skiers: chairs and gondolas that reach high, long paths and huts along them bring enough of them.',
    reward: 25_000,
    measure: (g) => yes(g.summerDay, 'not yet'),
  },
  {
    id: 'rescue',
    title: 'Help within reach',
    why: 'A rescue station up on the mountain, from the house tool under Service. Someone hurt far from the village is then reached by the patrol in minutes, not by helicopter.',
    reward: 20_000,
    measure: (g) => yes(g.resort.buildings.some((b) => b.open && b.kind === 'patrol'), 'no rescue station yet'),
  },
  pistes(15, 50_000),
  {
    id: 'loan',
    title: 'Pay off the founding loan',
    why: 'It is repaid a quarter each spring, or sooner from the money panel. Without it the interest stays in the till.',
    reward: 25_000,
    measure: (g) => {
      const loan = g.economy.loans.find((l) => l.id === 1);
      return loan ? upTo(400_000 - loan.principal, 400_000, `${euro(loan.principal)} still owed`) : [1, 'done'];
    },
  },
  visitors(2200, 80_000),
  winterProfit(800_000, 80_000),
  pistes(30, 100_000),
  visitors(3000, 150_000),
  {
    id: 'million',
    title: 'A million in the bank',
    why: 'No grant for this one: by now the mountain pays for itself.',
    reward: 0,
    // (the founders' money on a bare mountain is not the mountain paying for itself: it counts once a lift runs and a winter has been played)
    measure: (g) => upTo(g.resort.world.arrival === 'carpark' && !g.seasons.length && g.running.days < 20 ? 0 : g.economy.cash, 1_000_000, `${euro(Math.max(0, g.economy.cash))} now`),
  },
];

const STANDING: [number, string][] = [
  [0, 'A village hill'],
  [3, 'A local favourite'],
  [7, 'A regional resort'],
  [12, 'An alpine destination'],
  [17, 'One of the great resorts'],
];

const blankSeason = (year: number): SeasonReport & { moodN: number } => ({ year, days: 0, visitors: 0, skiers: 0, skiTickets: 0, footTickets: 0, profit: 0, mood: 0, best: 0, moodN: 0 });

/** Two halves of one year, as they were kept before the accounts went by the year, made one. */
function joinHalves<T extends SeasonReport>(a: T, b: SeasonReport): T {
  const seen = a.visitors + b.visitors;
  const skiers = (h: SeasonReport) => h.skiers ?? (h.winter ? h.visitors : 0);
  return { ...a, days: a.days + b.days, visitors: seen, skiers: skiers(a) + skiers(b), skiTickets: (a.skiTickets ?? 0) + (b.skiTickets ?? 0), footTickets: (a.footTickets ?? 0) + (b.footTickets ?? 0), profit: a.profit + b.profit, mood: seen ? (a.mood * a.visitors + b.mood * b.visitors) / seen : 0, best: Math.max(a.best, b.best) };
}

export class Goals {
  readonly resort: Resort;
  readonly economy: Economy;
  /** game day each goal was reached */
  done: Record<string, number> = {};
  /** everything with a higher id was built by the player */
  baseId = 0;
  /** most visitors in a day, today included */
  best = 0;
  /** best mood on a day with at least 300 visitors */
  bestMood = 0;
  /** a day on which most came on foot has ended in profit */
  summerDay = false;
  /** most skiers on one evening under the floodlights */
  bestEvening = 0;
  seasons: SeasonReport[] = [];
  running = blankSeason(1);
  readonly valley: number;
  /** the altitude a lift has to reach for the "high snow" goal */
  readonly highLine: number;

  constructor(resort: Resort, economy: Economy) {
    this.resort = resort;
    this.economy = economy;
    this.valley = resort.world.village.y;
    this.highLine = Math.round((this.valley + (resort.world.summit.y - this.valley) * 0.62) / 50) * 50;
    this.baseId = Math.max(0, ...resort.runs.map((r) => r.id), ...resort.lifts.map((l) => l.id), ...resort.buildings.map((b) => b.id));
  }

  get km(): number {
    let m = 0;
    for (const r of this.resort.runs) m += r.length;
    return m / 1000;
  }

  /** How the resort is spoken of, by how much has been reached. */
  get standing(): string {
    const n = this.count;
    let name = STANDING[0][1];
    for (const [from, title] of STANDING) if (n >= from) name = title;
    return name;
  }

  get count(): number {
    let n = 0;
    for (const g of GOALS) if (g.id in this.done) n++;
    return n;
  }

  view(): GoalView[] {
    return GOALS.map((g) => {
      const done = g.id in this.done;
      const [progress, text] = done ? [1, 'done'] : g.measure(this);
      return { ...g, done, day: this.done[g.id] ?? 0, progress, text };
    });
  }

  /** The goals still open, in the order they are suggested. */
  next(count: number): GoalView[] {
    return this.view()
      .filter((g) => !g.done)
      .slice(0, count);
  }

  /** Looks at how things stand; pays the grant for anything newly reached and returns those goals. */
  check(day: number, visitorsToday: number): GoalDef[] {
    if (visitorsToday > this.best) this.best = visitorsToday;
    const reached: GoalDef[] = [];
    for (const g of GOALS) {
      if (g.id in this.done) continue;
      if (g.measure(this)[0] >= 1) {
        this.done[g.id] = day;
        if (g.reward > 0) this.economy.earn('grants', g.reward);
        reached.push(g);
      }
    }
    return reached;
  }

  /** A save from before there were goals: whatever is already there counts as reached, without a grant. */
  adopt(): void {
    for (const g of GOALS) if (!(g.id in this.done) && g.measure(this)[0] >= 1) this.done[g.id] = 0;
  }

  /**
   * A day has ended. `year` is that of the day that ended, `turned` says it was the last of its
   * year; then the year's report is closed and returned. `skiDay`: most who came, came to ski.
   */
  dayEnded(book: DayBook | undefined, stats: DayStats | undefined, year: number, turned: boolean, skiDay: boolean): SeasonReport | null {
    if (this.running.year !== year) this.running = blankSeason(year);
    const s = this.running;
    const profit = book ? sumOf(book.inc) - (book.inc.grants ?? 0) - sumOf(book.cost) : 0;
    const seen = stats?.visitors ?? 0;
    s.days++;
    s.visitors += seen;
    s.skiers = (s.skiers ?? 0) + Math.min(seen, stats?.skiers ?? 0);
    s.skiTickets = (s.skiTickets ?? 0) + (book ? (book.inc.passes ?? 0) + (book.inc.evening ?? 0) + (book.inc.season ?? 0) : 0);
    s.footTickets = (s.footTickets ?? 0) + (book ? (book.inc.summer ?? 0) + (book.inc.bike ?? 0) : 0);
    s.profit += profit;
    s.best = Math.max(s.best, seen);
    if (seen > 0 && stats) {
      s.mood = (s.mood * s.moodN + stats.mood) / (s.moodN + 1);
      s.moodN++;
    }
    if (stats && seen >= 300 && stats.mood > this.bestMood) this.bestMood = stats.mood;
    if (!skiDay && seen > 0 && profit > 0) this.summerDay = true;
    if (!turned) return null;
    const { moodN: _n, ...report } = s;
    this.seasons.push(report);
    if (this.seasons.length > 24) this.seasons.shift();
    this.running = blankSeason(year + 1);
    return report;
  }

  serialize(): GoalsSave {
    return { done: { ...this.done }, baseId: this.baseId, best: this.best, bestMood: this.bestMood, summerDay: this.summerDay, bestEvening: this.bestEvening, seasons: this.seasons.slice(), running: { ...this.running } };
  }

  restore(s: GoalsSave | undefined): void {
    if (!s) return;
    this.done = { ...s.done };
    this.baseId = s.baseId ?? this.baseId;
    this.best = s.best ?? 0;
    this.bestMood = s.bestMood ?? 0;
    this.summerDay = !!s.summerDay;
    this.bestEvening = s.bestEvening ?? 0;
    // a game saved when the accounts were closed twice a year: the two halves of a year are made one
    this.seasons = [];
    for (const half of Array.isArray(s.seasons) ? s.seasons : []) {
      const last = this.seasons[this.seasons.length - 1];
      if (half.winter !== undefined && last && last.year === half.year && last.winter !== undefined) this.seasons[this.seasons.length - 1] = joinHalves(last, half);
      else this.seasons.push(half.winter === undefined ? { ...half } : { ...half, skiers: half.winter ? half.visitors : 0 });
    }
    if (s.running) {
      let r = { ...s.running };
      const first = this.seasons[this.seasons.length - 1];
      if (r.winter === false && first && first.winter === true && first.year === r.year) {
        // (the months from May: the winter before them is in the list already, as a year not yet over)
        this.seasons.pop();
        r = { ...joinHalves(r, first), moodN: (r.moodN ?? 0) + first.days };
      } else if (r.winter === true) r.skiers = r.visitors;
      delete r.winter;
      this.running = { ...blankSeason(r.year), ...r };
    }
    for (const y of this.seasons) delete y.winter;
  }
}
