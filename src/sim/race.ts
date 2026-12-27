import { mulberry32 } from '../core/rng';
import { SECONDS_PER_HOUR } from './clock';

/**
 * A race day on a run with a race course: a field of racers, two runs against the clock with the
 * best of the first starting again in reverse order, and what is said over the loudspeakers.
 *
 * Everything about the day is worked out in the morning from the mountain, the day and the state
 * of the piste, so the race is the same however fast the clock runs and comes back as it was
 * from a save: where each racer is at a given hour is a matter of asking.
 */

const RUN_STEP = 6;
/** Metres between two gates, and how far outside a gate's panel the racing line passes. */
export const GATE_STEP = 21;
const LINE_OUT = 1.9;

export interface Course {
  /** metres down the run: the start hut's wand, the finish line */
  top: number;
  finish: number;
  /** the course's middle, metres to the left of the run's (looking down it), and how far the gates swing from it */
  mid: number;
  swing: number;
  /** each gate: metres down the run, and which side of the middle its panel stands on */
  gates: { s: number; side: 1 | -1 }[];
}

/** Where the course lies on a run of so many samples and such a width: the same figures the gates are drawn from. */
export function raceCourse(count: number, width: number): Course {
  const len = (count - 1) * RUN_STEP;
  const top = Math.max(8, len * 0.04);
  // (a giant slalom is a kilometre at the most: on a long run the finish stands part-way down)
  const finish = Math.min(len - 25, top + Math.min(1050, Math.max(220, len * 0.62)));
  const gates: Course['gates'] = [];
  let k = 0;
  for (let s = top + 16; s < finish - 14; s += GATE_STEP, k++) gates.push({ s, side: k % 2 ? 1 : -1 });
  return { top, finish, mid: width * 0.2, swing: Math.max(2.6, Math.min(5.5, width * 0.11)), gates };
}

/** How steep a run's race course is from its start to its finish: metres fallen for each metre along it. */
export function courseGrade(run: { line: ArrayLike<number>; count: number; width: number }): number {
  const c = raceCourse(run.count, run.width);
  const yAt = (s: number) => run.line[Math.min(run.count - 1, Math.max(0, Math.round(s / RUN_STEP))) * 3 + 1];
  return Math.max(0, (yAt(c.top) - yAt(c.finish)) / Math.max(1, c.finish - c.top));
}
/** The swing grows from nothing out of the start hut, and dies away into the finish. */
function ease(c: Course, s: number, first: number, last: number): number {
  const ramp = Math.min(1, Math.max(0, (s - c.top) / Math.max(1, first - c.top)), Math.max(0, (c.finish - s) / Math.max(1, c.finish - last)));
  return ramp * ramp * (3 - 2 * ramp);
}
/** Which way the racing line bends at `s`, and how hard: −1..1, positive to the left looking down the run. */
export function racingLean(c: Course, s: number): number {
  if (!c.gates.length || s <= c.top || s >= c.finish) return 0;
  const first = c.gates[0].s;
  return ease(c, s, first, c.gates[c.gates.length - 1].s) * Math.cos((Math.PI * (s - first)) / GATE_STEP);
}
/** The racing line: metres to the left of the run's middle at `s` metres down it, round every gate on its outside. */
export function racingLine(c: Course, s: number): number {
  if (!c.gates.length) return c.mid;
  const first = c.gates[0].s;
  const last = c.gates[c.gates.length - 1].s;
  // out of the hut and into the finish it runs straight; between, from gate to gate
  return c.mid - (c.swing + LINE_OUT) * ease(c, s, first, last) * Math.cos((Math.PI * (s - first)) / GATE_STEP);
}

/** The place `s` metres down a run and `off` metres to the left of its middle (looking down it, as the run's features are laid out), and the way the run goes there. */
export function courseSpot(run: { line: ArrayLike<number>; count: number }, s: number, off: number): { x: number; z: number; dx: number; dz: number } {
  const f = Math.max(0, Math.min(run.count - 1.001, s / RUN_STEP));
  const i = Math.floor(f);
  const t = f - i;
  const a = Math.max(0, i - 1);
  const c = Math.min(run.count - 1, i + 2);
  let dx = run.line[c * 3] - run.line[a * 3];
  let dz = run.line[c * 3 + 2] - run.line[a * 3 + 2];
  const l = Math.hypot(dx, dz) || 1;
  dx /= l;
  dz /= l;
  return { x: run.line[i * 3] + (run.line[i * 3 + 3] - run.line[i * 3]) * t + dz * off, z: run.line[i * 3 + 2] + (run.line[i * 3 + 5] - run.line[i * 3 + 2]) * t - dx * off, dx, dz };
}

export interface Racer {
  bib: number;
  name: string;
  /** the team: three letters */
  team: string;
  /** from the valley's own ski club */
  local: boolean;
  /** 0..1: how fast, before the day's luck */
  skill: number;
  /** which racing suit */
  look: number;
}

export interface Entry {
  racer: Racer;
  /** each run: the hour of the start, the time in seconds (null: did not finish), and where on the course a racer who went out did so (0..1) */
  start: [number, number | null];
  time: [number | null, number | null];
  out: [number, number];
  /** both runs together; null for those who did not finish one, or did not start the second */
  total: number | null;
  /** place at the end, from 1; those who went out share the last */
  place: number;
}

export type RacePhase = 'before' | 'inspection' | 'run1' | 'break' | 'run2' | 'ceremony' | 'over';
export const PHASE_WORD: Record<RacePhase, string> = { before: 'this morning', inspection: 'course inspection', run1: 'first run', break: 'between the runs', run2: 'second run', ceremony: 'prize-giving', over: 'over' };

export interface RaceEvent {
  hour: number;
  text: string;
  tone: '' | 'good' | 'warn';
  /** one of the few lines that are still said when the clock is running fast */
  key?: boolean;
}

export interface OnCourse {
  entry: Entry;
  run: 0 | 1;
  /** metres down the run, metres to the left of its middle */
  s: number;
  off: number;
  /** seconds since the start, stopped at the finish line */
  clock: number;
  /** how hard the line is bending, −1..1: to the right or to the left, looking down the run. Hardest at a gate, nothing between two; the racer leans that way */
  turn: number;
  /** through the finish and braking, or stood beside a gate after going out */
  state: 'racing' | 'braking' | 'out';
}

export interface BoardRow {
  entry: Entry;
  /** place so far, 0 for those with no time */
  rank: number;
  /** the time that counts so far, and how far behind the leader */
  time: number | null;
  gap: number;
  note: '' | 'out' | 'to come' | 'on course' | 'did not qualify';
}

const FIRST_M = ['Jonas', 'Elias', 'Matteo', 'Luc', 'Felix', 'Sander', 'Oskar', 'Jakob', 'Tobias', 'Nils', 'Raphael', 'Simon', 'Aleksander', 'Dario', 'Noel', 'Valentin', 'Emil', 'Tine', 'Cole', 'Mathis', 'Lars', 'Henrik', 'Anton', 'Kilian', 'Gabriel', 'Rok'];
const FIRST_W = ['Lea', 'Elena', 'Chiara', 'Camille', 'Hanna', 'Ingrid', 'Maja', 'Katja', 'Lena', 'Elin', 'Nadine', 'Sofia', 'Marit', 'Giulia', 'Zoe', 'Franziska', 'Emma', 'Neža', 'Avery', 'Clara', 'Selma', 'Tessa', 'Alina', 'Romy', 'Vera', 'Ida'];
// (made up: none of these is meant for anybody who races)
const SURNAMES: [string, string][] = [
  ['Aichwalder', 'AUT'], ['Brunnthaler', 'AUT'], ['Kaserbacher', 'AUT'], ['Steinlechner', 'AUT'], ['Oberhauser', 'AUT'], ['Wieshofer', 'GER'], ['Tschenett', 'GER'],
  ['Zurfluh', 'SUI'], ['Gantenbein', 'SUI'], ['Imboden', 'SUI'], ['Furgler', 'SUI'], ['Riedmatter', 'SUI'],
  ['Marchetto', 'ITA'], ['Valbusa', 'ITA'], ['Dalpiaz', 'ITA'], ['Charvoz', 'FRA'], ['Perrollaz', 'FRA'], ['Combaz', 'FRA'],
  ['Haugland', 'NOR'], ['Solbakken', 'NOR'], ['Kvalheim', 'NOR'], ['Lindqvist', 'SWE'], ['Nordahl', 'SWE'], ['Rosenlund', 'SWE'], ['Bergström', 'SWE'],
  ['Zupanc', 'SLO'], ['Hribernik', 'SLO'], ['Pogorelc', 'SLO'], ['Whitcombe', 'USA'], ['Ellery', 'USA'], ['Hargrave', 'CAN'], ['Lachance', 'CAN'],
];
const LOCAL_SURNAMES = ['Brandner', 'Egger', 'Tanner', 'Gruber', 'Leitner'];

const secs = (t: number): string => (t >= 60 ? `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}` : t.toFixed(2));
const ORDINAL = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const nth = (n: number): string => ORDINAL[n] ?? `${n}th`;
const who = (r: Racer): string => `${r.name} (${r.local ? 'of the valley’s own ski club' : r.team})`;

/** Hours on the clock. */
const INSPECTION = 9.25;
const FIRST_RUN = 10;
const SECOND_RUN = 13;

export class Race {
  readonly title: string;
  readonly runId: number;
  readonly runName: string;
  readonly course: Course;
  readonly women: boolean;
  /** how many came to watch, as counted in the morning */
  readonly watched: number;
  readonly entries: Entry[];
  /** who starts the second run, slowest of them first */
  readonly second: Entry[];
  readonly events: RaceEvent[];
  /** seconds between two starts, and the hours at which the runs end, the prizes are given and the crowd has gone */
  readonly interval: number;
  readonly end1: number;
  readonly end2: number;
  readonly prizes: number;
  readonly over: number;

  /** `grade`: how steep the course is, as read in the morning. Given, the race is the same race to the hundredth however the run's line has been rounded since (a save keeps less of it). */
  constructor(o: { seed: number; day: number; run: { id: number; name: string; line: ArrayLike<number>; count: number; width: number }; surface: number; watched: number; organiser: string; grade?: number }) {
    const rnd = mulberry32((o.seed * 9176 + o.day * 131 + o.run.id * 17) >>> 0);
    this.runId = o.run.id;
    this.runName = o.run.name;
    this.watched = o.watched;
    this.course = raceCourse(o.run.count, o.run.width);
    this.women = rnd() < 0.5;
    const cup = /schools/i.test(o.organiser) ? 'Schools’ League final' : /valley/i.test(o.organiser) ? 'Valley Cup' : 'Regional Cup';
    this.title = `${cup}: ${this.women ? 'women’s' : 'men’s'} giant slalom`;

    // how long the course takes: steeper is faster
    const c = this.course;
    const metres = c.finish - c.top;
    const grade = o.grade ?? courseGrade(o.run);
    const par = metres / (13.5 + 6.5 * Math.min(1, grade / 0.42));
    this.interval = Math.min(80, Math.max(28, par * 0.8));
    const n1 = Math.min(24, Math.max(10, Math.floor((1.75 * SECONDS_PER_HOUR) / this.interval)));
    const n2 = Math.min(15, Math.max(8, Math.round(n1 * 0.6)));
    // a rough piste is worse for whoever starts late
    const rough = Math.min(1, Math.max(0, (0.9 - o.surface) / 0.25));

    // the field: the best carry the low numbers, more or less
    const firsts = [...(this.women ? FIRST_W : FIRST_M)];
    const lasts = [...SURNAMES];
    const take = <T>(list: T[]): T => list.splice(Math.floor(rnd() * list.length), 1)[0];
    const localAt = 3 + Math.floor(rnd() * (n1 - 4));
    const racers: Racer[] = [];
    for (let k = 0; k < n1; k++) {
      const local = k === localAt;
      const skill = Math.min(1, Math.max(0, 1 - (k / (n1 - 1)) * 0.75 + (rnd() - 0.5) * 0.3 + (local ? 0.12 : 0)));
      const first = take(firsts);
      const [last, team] = local ? [LOCAL_SURNAMES[Math.floor(rnd() * LOCAL_SURNAMES.length)], 'SC'] : take(lasts);
      racers.push({ bib: k + 1, name: `${first} ${last}`, team, local, skill, look: Math.floor(rnd() * 11) });
    }
    const clocked = (r: Racer, order: number, of: number): { time: number | null; out: number } => {
      const fell = rnd() < 0.045 + 0.05 * rough + (1 - r.skill) * 0.03;
      const out = 0.25 + rnd() * 0.6;
      const t = par * (1 + (1 - r.skill) * 0.07 + (rnd() - 0.5) * 0.026 + rough * (order / Math.max(1, of - 1)) * 0.022);
      return { time: fell ? null : Math.round(t * 100) / 100, out };
    };
    const perHour = this.interval / SECONDS_PER_HOUR;
    this.entries = racers.map((racer, k) => {
      const a = clocked(racer, k, n1);
      return { racer, start: [FIRST_RUN + k * perHour, null], time: [a.time, null], out: [a.out, 0], total: null, place: 0 } as Entry;
    });
    this.end1 = FIRST_RUN + (n1 - 1) * perHour + (par + 6) / SECONDS_PER_HOUR;
    // the second run: the best of the first, the slowest of them first and the leader last
    const through = this.entries.filter((e) => e.time[0] !== null).sort((x, y) => x.time[0]! - y.time[0]!);
    this.second = through.slice(0, n2).reverse();
    this.second.forEach((e, k) => {
      const b = clocked(e.racer, k, this.second.length);
      e.start[1] = SECOND_RUN + k * perHour;
      e.time[1] = b.time;
      e.out[1] = b.out;
      e.total = b.time === null ? null : Math.round((e.time[0]! + b.time) * 100) / 100;
    });
    this.end2 = SECOND_RUN + Math.max(0, this.second.length - 1) * perHour + (par + 6) / SECONDS_PER_HOUR;
    this.prizes = this.end2 + 0.2;
    this.over = this.prizes + 0.55;
    // the places: those with two runs by their total, then those who missed the second run by their first, then the rest
    // (a dead heat shares its place, and the next place is left out, as in a real result)
    for (const e of this.entries) {
      const w = Math.min(3e6, this.worth(e));
      e.place = 1 + this.entries.filter((x) => Math.min(3e6, this.worth(x)) < w).length;
    }
    this.events = this.announce(n2);
  }

  /** What an entry's day is worth for the order: a total, then a first run alone, then nothing. */
  private worth(e: Entry): number {
    if (e.total !== null) return e.total;
    if (e.time[0] !== null && e.start[1] === null) return 1e6 + e.time[0];
    return 3e6 + e.racer.bib;
  }

  /** The hour at which an entry's run ends: across the line, or out beside a gate. */
  private ends(e: Entry, run: 0 | 1): number {
    const t = e.time[run] ?? this.par(e, run) * e.out[run];
    return (e.start[run] ?? 0) + t / SECONDS_PER_HOUR;
  }
  /** The seconds a run takes or would have taken. */
  private par(e: Entry, run: 0 | 1): number {
    if (e.time[run] !== null) return e.time[run]!;
    // (a racer who goes out was on about the pace of the rest)
    const done = this.entries.map((x) => x.time[0]).filter((t): t is number => t !== null);
    return done.length ? done.reduce((a, b) => a + b, 0) / done.length : 40;
  }

  /** The winner, the second and the third. */
  get podium(): Entry[] {
    return [...this.entries].filter((e) => e.total !== null).sort((a, b) => a.total! - b.total! || a.racer.bib - b.racer.bib).slice(0, 3);
  }
  get local(): Entry | null {
    return this.entries.find((e) => e.racer.local) ?? null;
  }

  phase(hour: number): RacePhase {
    if (hour < INSPECTION) return 'before';
    if (hour < FIRST_RUN) return 'inspection';
    if (hour < this.end1) return 'run1';
    if (hour < SECOND_RUN) return 'break';
    if (hour < this.end2) return 'run2';
    if (hour < this.over) return hour < this.prizes ? 'run2' : 'ceremony';
    return 'over';
  }

  /** How much of the crowd is there: it gathers before the first run and drifts off after the prizes. */
  crowd(hour: number): number {
    if (hour < INSPECTION - 0.5 || hour > this.over + 0.4) return 0;
    if (hour < FIRST_RUN) return Math.min(1, 0.15 + ((hour - (INSPECTION - 0.5)) / (FIRST_RUN - INSPECTION + 0.5)) * 0.85);
    if (hour > this.over) return Math.max(0, 1 - (hour - this.over) / 0.4);
    // (a good part of it goes for lunch between the runs)
    if (hour > this.end1 + 0.1 && hour < SECOND_RUN - 0.25) return 0.6;
    return 1;
  }

  /** Who is on the course at this hour, and where. */
  onCourse(hour: number): OnCourse[] {
    const out: OnCourse[] = [];
    const c = this.course;
    const metres = c.finish - c.top;
    for (const run of [0, 1] as const) {
      for (const e of run ? this.second : this.entries) {
        const st = e.start[run];
        if (st === null || hour < st) continue;
        const el = (hour - st) * SECONDS_PER_HOUR;
        const full = this.par(e, run);
        const fell = e.time[run] === null;
        const stop = fell ? full * e.out[run] : full;
        // out of the gate slowly, fastest at the bottom
        const at = (sec: number) => {
          const u = Math.min(1, sec / full);
          return c.top + metres * (0.8 * u + 0.2 * u * u);
        };
        if (el <= stop) {
          const s = at(el);
          out.push({ entry: e, run, s, off: racingLine(c, s), clock: el, turn: racingLean(c, s), state: 'racing' });
        } else if (fell) {
          // stands beside the course a while, then skis off
          if (el < stop + 22) {
            const s = at(stop);
            out.push({ entry: e, run, s, off: racingLine(c, s) + (racingLine(c, s) > c.mid ? 3 : -3), clock: stop, turn: 0, state: 'out' });
          }
        } else if (el < stop + 4) {
          const v = (el - stop) / 4;
          out.push({ entry: e, run, s: c.finish + 15 * (1 - (1 - v) * (1 - v)), off: c.mid + 2.2 * v, clock: stop, turn: v > 0.5 ? 1 : 0, state: 'braking' });
        }
      }
    }
    return out;
  }

  /** How many of this run's starters have not gone yet, and who has come through the finish of it. */
  waiting(hour: number): number {
    const ph = this.phase(hour);
    if (ph === 'inspection' || ph === 'run1') return this.entries.filter((e) => e.start[0]! > hour).length;
    if (ph === 'break' || ph === 'run2') return this.second.filter((e) => e.start[1]! > hour).length;
    return 0;
  }
  finished(hour: number): Entry[] {
    const run: 0 | 1 = hour >= SECOND_RUN ? 1 : 0;
    const list = run ? this.second : this.entries;
    return list.filter((e) => e.time[run] !== null && this.ends(e, run) + 4 / SECONDS_PER_HOUR <= hour);
  }

  /** The board as it stands at this hour. */
  board(hour: number): BoardRow[] {
    const second = hour >= SECOND_RUN;
    const rows: BoardRow[] = [];
    const done = (e: Entry, run: 0 | 1) => e.start[run] !== null && this.ends(e, run) <= hour;
    const going = (e: Entry, run: 0 | 1) => e.start[run] !== null && e.start[run]! <= hour && !done(e, run);
    if (!second) {
      const timed = this.entries.filter((e) => done(e, 0) && e.time[0] !== null).sort((a, b) => a.time[0]! - b.time[0]! || a.racer.bib - b.racer.bib);
      const best = timed[0]?.time[0] ?? 0;
      for (const e of timed) rows.push({ entry: e, rank: 1 + timed.filter((x) => x.time[0]! < e.time[0]!).length, time: e.time[0], gap: e.time[0]! - best, note: '' });
      for (const e of this.entries) if (going(e, 0)) rows.push({ entry: e, rank: 0, time: null, gap: 0, note: 'on course' });
      for (const e of this.entries) if (done(e, 0) && e.time[0] === null) rows.push({ entry: e, rank: 0, time: null, gap: 0, note: 'out' });
      for (const e of this.entries) if (e.start[0]! > hour) rows.push({ entry: e, rank: 0, time: null, gap: 0, note: 'to come' });
      return rows;
    }
    const timed = this.second.filter((e) => done(e, 1) && e.total !== null).sort((a, b) => a.total! - b.total! || a.racer.bib - b.racer.bib);
    const best = timed[0]?.total ?? 0;
    for (const e of timed) rows.push({ entry: e, rank: 1 + timed.filter((x) => x.total! < e.total!).length, time: e.total, gap: e.total! - best, note: '' });
    for (const e of this.second) if (going(e, 1)) rows.push({ entry: e, rank: 0, time: e.time[0], gap: 0, note: 'on course' });
    // those still to come, the leader of the first run at the top of them
    for (const e of [...this.second].reverse()) if (e.start[1]! > hour) rows.push({ entry: e, rank: 0, time: e.time[0], gap: 0, note: 'to come' });
    for (const e of this.second) if (done(e, 1) && e.total === null) rows.push({ entry: e, rank: 0, time: null, gap: 0, note: 'out' });
    const rest = this.entries.filter((e) => e.start[1] === null && e.time[0] !== null).sort((a, b) => a.time[0]! - b.time[0]!);
    for (const e of rest) rows.push({ entry: e, rank: 0, time: e.time[0], gap: 0, note: 'did not qualify' });
    for (const e of this.entries) if (e.time[0] === null) rows.push({ entry: e, rank: 0, time: null, gap: 0, note: 'out' });
    return rows;
  }

  /** What the loudspeakers say through the day, in order. */
  private announce(n2: number): RaceEvent[] {
    const ev: RaceEvent[] = [];
    const say = (hour: number, text: string, tone: RaceEvent['tone'] = '', key = false) => ev.push(key ? { hour, text, tone, key } : { hour, text, tone });
    const n = this.entries.length;
    say(INSPECTION, `${this.title} on ${this.runName}: ${n} racers are sliding down beside the gates to learn the course. The first run starts at ten; the best ${n2} go again at one`, '', true);
    say(FIRST_RUN, `The first run is under way: number 1, ${who(this.entries[0].racer)}, is out of the start hut`);
    // the first run: who takes the lead, said when it is somebody down the start list, and not too often
    let lead: Entry | null = null;
    let said = -1;
    const order1 = [...this.entries].sort((a, b) => this.ends(a, 0) - this.ends(b, 0));
    order1.forEach((e, k) => {
      const at = this.ends(e, 0);
      if (e.time[0] === null) {
        if (e.racer.bib <= 4 || e.racer.local) say(at, `${who(e.racer)} straddles a gate and is out of the race`, 'warn');
        return;
      }
      const leads = !lead || e.time[0]! < lead.time[0]!;
      const prev = lead;
      if (leads) lead = e;
      if (e.racer.local) say(at, leads ? `${e.racer.name}, of the valley’s own ski club, goes into the lead: ${secs(e.time[0]!)}. The finish is very loud` : `${e.racer.name}, of the valley’s own ski club, is down in ${secs(e.time[0]!)}: ${nth(order1.slice(0, k + 1).filter((x) => x.time[0] !== null && x.time[0]! < e.time[0]!).length + 1)} so far, to a great noise`, 'good');
      else if (leads && prev && k >= 3 && at - said > 0.3) {
        say(at, `${who(e.racer)}, number ${e.racer.bib}, takes the lead: ${secs(e.time[0]!)}, ${(prev.time[0]! - e.time[0]!).toFixed(2)} faster than ${prev.racer.name}`);
        said = at;
      }
    });
    const top = [...this.entries].filter((e) => e.time[0] !== null).sort((a, b) => a.time[0]! - b.time[0]!);
    if (top.length >= 3) say(this.end1, `After the first run: 1 ${top[0].racer.name} ${secs(top[0].time[0]!)}, 2 ${top[1].racer.name} +${(top[1].time[0]! - top[0].time[0]!).toFixed(2)}, 3 ${top[2].racer.name} +${(top[2].time[0]! - top[0].time[0]!).toFixed(2)}. ${n - top.length ? `${n - top.length} went out. ` : ''}The second run is at one, the slowest first and ${top[0].racer.name} last`, '', true);
    if (!this.second.length) {
      say(this.end1 + 0.05, 'Nobody finished the first run: there is no second', 'warn', true);
      return ev.sort((a, b) => a.hour - b.hour);
    }
    say(SECOND_RUN, `The second run: ${this.second.length} racers, and the course has been reset`);
    // the second run: the last three down decide it
    let best: Entry | null = null;
    this.second.forEach((e, k) => {
      const at = this.ends(e, 1);
      const left = this.second.length - 1 - k;
      if (e.total === null) {
        if (left <= 2 || e.racer.local) say(at, `${who(e.racer)}, ${nth(left + 1)} after the first run, is out in the second`, 'warn');
        return;
      }
      const leads = !best || e.total < best.total!;
      const margin = best ? Math.abs(e.total - best.total!).toFixed(2) : '';
      if (left > 0 && left <= 2 && leads) say(at, `${who(e.racer)} takes the lead with ${left === 1 ? 'one' : 'two'} to come: ${secs(e.total)}${margin ? (margin === '0.00' ? ', level to the hundredth' : `, ${margin} ahead`) : ''}`);
      else if (left > 2 && e.racer.local) say(at, leads ? `${e.racer.name} leads the race for the moment, and the valley with ${this.women ? 'her' : 'him'}` : `${e.racer.name} is down: ${margin} behind the lead`, 'good');
      if (leads) best = e;
    });
    const pod = this.podium;
    if (pod.length) {
      const w = pod[0];
      const lastDown = this.second[this.second.length - 1];
      const how = w === lastDown ? 'holds on to the lead' : `comes from ${nth(top.indexOf(w) + 1)} after the first run`;
      say(this.end2, `${who(w.racer)} wins the ${this.title.replace(/^.*: /, '')} on ${this.runName}: ${secs(w.total!)}. ${this.women ? 'She' : 'He'} ${how}${pod[1] ? (pod[1].total === w.total ? `; ${pod[1].racer.name} has the same time to the hundredth and shares the win` : `; ${pod[1].racer.name} is second, ${(pod[1].total! - w.total!).toFixed(2)} back`) : ''}${pod[2] ? `, ${pod[2].racer.name} third` : ''}`, 'good', true);
      const loc = this.local;
      if (loc && loc.total !== null && loc.place > 3 && loc.place <= 10) say(this.end2 + 0.04, `${loc.racer.name}, of the valley’s own ski club, is ${nth(loc.place)}`, '');
      say(this.prizes, `Prize-giving at the foot of ${this.runName}: ${pod.map((e) => e.racer.name).join(', ')} on the podium, and ${this.watched.toLocaleString('en')} people round it`, 'good');
    } else say(this.end2, 'Nobody finished both runs: there is no winner today', 'warn', true);
    return ev.sort((a, b) => a.hour - b.hour);
  }
}

export { secs as raceTime };
