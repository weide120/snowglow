/**
 * Where people were making for.
 *
 * Nobody on the mountain carries a plan for the day: at every junction each of them chooses the
 * next thing to do, by what it is worth and what lies beyond it. What a ride was for shows in
 * what they got on the lift for and what they did next: the run they skied after getting off,
 * the table they rode up hungry for, the village they came to look round, the view at the end of
 * the path they walked out on, the way home. This keeps the tally of it: for every lift where
 * its riders went on to, for every such place how many came, by which lifts and after how long
 * in the queues, and how often a queue sent somebody elsewhere.
 */

/** What somebody got on a lift for. */
export const enum Motive {
  /** the runs at the top (in summer the paths) */
  Ski,
  /** a table: they were hungry, and the lift brought lunch nearer */
  Eat,
  /** a look round the village on the mountain */
  Village,
  Home,
}

export type AimKind = 'run' | 'trail' | 'eat' | 'village' | 'view' | 'fun' | 'home';

/** Somewhere people set out for. */
export interface Aim {
  /** 'run:12', 'eat:31', 'village', 'view:7:40', 'see:44', 'home' */
  key: string;
  kind: AimKind;
  name: string;
  x: number;
  z: number;
}

export interface AimTally {
  aim: Aim;
  /** how many came; someone who comes twice counts twice */
  came: number;
  /** of those, how many rode at least one lift to get there */
  rode: number;
  /** seconds in queues on the way, and from joining the first queue to arriving, summed over those who rode */
  queued: number;
  way: number;
  /** lifts ridden on the way, summed */
  legs: number;
  /** how many of those who rode used each lift */
  lifts: Map<number, number>;
  /** metres on foot (or pushing on skis) between getting off the last lift and the place, summed over those who rode */
  afoot: number;
  /** of those who rode, how many came onto the run part-way down it and not at its top */
  part: number;
}

/** People who boarded at one station and went on to one place. */
export interface Flow {
  lift: number;
  station: number;
  key: string;
  n: number;
}

/** What a guest keeps of each lift ridden since the last place they were making for: the lift, the station boarded at, the seconds queued, the clock when they boarded. */
export const LEG = 4;
/** No more than this many rides are remembered: a longer chain is somebody wandering, not somebody on their way. */
export const LEGS_KEPT = 5;

/** Note a ride in a guest's list of legs; true when the oldest had to be let go to make room. */
export function addLeg(legs: number[], lift: number, station: number, queued: number, now: number): boolean {
  const full = legs.length >= LEGS_KEPT * LEG;
  if (full) legs.splice(0, LEG);
  legs.push(lift, station, queued, now);
  return full;
}

/** A journey as it was counted, kept only while somebody is checking the tally (`WishDay.log`). */
export interface Journey {
  guest: number;
  key: string;
  /** the lifts ridden, in order, and the station the first was boarded at */
  lifts: number[];
  from: number;
  /** the clock when they got there */
  at: number;
}

/** One day's journeys. */
export class WishDay {
  /** set to an array to have every journey written down as well as counted */
  log: Journey[] | null = null;
  /** lift → place → riders who went on to it */
  readonly byLift = new Map<number, Map<string, number>>();
  readonly aims = new Map<string, AimTally>();
  readonly flows = new Map<string, Flow>();
  /** lift → how often somebody who would have taken it chose something else because of its queue */
  readonly shied = new Map<number, number>();
  /** journeys that used a lift */
  journeys = 0;

  private tally(aim: Aim): AimTally {
    let t = this.aims.get(aim.key);
    if (!t) this.aims.set(aim.key, (t = { aim, came: 0, rode: 0, queued: 0, way: 0, legs: 0, lifts: new Map(), afoot: 0, part: 0 }));
    return t;
  }

  /** Someone has come to a place people make for. */
  arrive(aim: Aim): void {
    this.tally(aim).came++;
  }

  /**
   * The lifts in `legs` (see `LEG`) were ridden to get to this place, reached at `now` by the clock;
   * `afoot`: the metres walked from the last of them, `part`: they came onto the run part-way down.
   */
  journey(aim: Aim, legs: number[], now: number, guest = -1, afoot = 0, part = false): void {
    if (!legs.length) return;
    const t = this.tally(aim);
    t.afoot += afoot;
    if (part) t.part++;
    if (this.log) {
      const lifts: number[] = [];
      for (let k = 0; k < legs.length; k += LEG) lifts.push(legs[k]);
      this.log.push({ guest, key: aim.key, lifts, from: legs[1], at: now });
    }
    this.journeys++;
    t.rode++;
    t.legs += legs.length / LEG;
    // from joining the first queue to here
    t.way += Math.max(0, now - (legs[3] - legs[2]));
    const seen = new Set<number>();
    for (let k = 0; k < legs.length; k += LEG) {
      const lift = legs[k];
      t.queued += legs[k + 2];
      // (a lift ridden twice on the way is one way of getting there, not two)
      if (seen.has(lift)) continue;
      seen.add(lift);
      t.lifts.set(lift, (t.lifts.get(lift) ?? 0) + 1);
      let m = this.byLift.get(lift);
      if (!m) this.byLift.set(lift, (m = new Map()));
      m.set(aim.key, (m.get(aim.key) ?? 0) + 1);
    }
    // the line on the map: from where they first got on
    const fk = `${legs[0]}:${legs[1]}>${aim.key}`;
    const f = this.flows.get(fk);
    if (f) f.n++;
    else this.flows.set(fk, { lift: legs[0], station: legs[1], key: aim.key, n: 1 });
  }

  /** Somebody would have taken this lift, and its queue sent them elsewhere. */
  shy(lift: number): void {
    this.shied.set(lift, (this.shied.get(lift) ?? 0) + 1);
  }
}

export interface LiftAims {
  /** riders whose next place is known */
  riders: number;
  /** where they went on to, the most first; the shares add up to 1 */
  rows: { aim: Aim; n: number; share: number }[];
  /** how often its queue sent somebody elsewhere */
  shied: number;
}

/** Where a lift's riders went on to. */
export function liftAims(day: WishDay, lift: number): LiftAims {
  const m = day.byLift.get(lift);
  const rows: LiftAims['rows'] = [];
  let riders = 0;
  if (m) for (const n of m.values()) riders += n;
  if (m) for (const [key, n] of m) rows.push({ aim: day.aims.get(key)!.aim, n, share: n / riders });
  rows.sort((a, b) => b.n - a.n || (a.aim.key < b.aim.key ? -1 : 1));
  return { riders, rows, shied: day.shied.get(lift) ?? 0 };
}

export interface HardAim {
  aim: Aim;
  /** how many rode a lift to get there */
  rode: number;
  /** mean seconds in queues on the way, mean seconds from the first queue to arriving, mean lifts ridden */
  queue: number;
  way: number;
  legs: number;
  /** the lift most of them used, and the share of them that did */
  lift: number;
  liftShare: number;
  /** people-minutes spent in queues on the way: what a better connection would win back */
  lost: number;
  /** mean metres on foot from the last lift, and the share who came onto the run part-way down */
  afoot: number;
  part: number;
}

/** A place counts as hard to reach from this many seconds in queues on the way, or this many from the first queue to arriving. */
export const HARD_QUEUE = 180;
export const HARD_WAY = 1080;
const HARD_LEAST = 12;

/** Places many people make for that cost them a long queue or a long way round: where a new connection pays most. The worst first. */
export function hardToReach(day: WishDay): HardAim[] {
  const out: HardAim[] = [];
  for (const t of day.aims.values()) {
    if (t.aim.kind === 'home' || t.rode < HARD_LEAST) continue;
    const queue = t.queued / t.rode;
    const way = t.way / t.rode;
    if (queue < HARD_QUEUE && way < HARD_WAY) continue;
    let lift = -1;
    let most = 0;
    for (const [id, n] of t.lifts) {
      if (n > most) {
        most = n;
        lift = id;
      }
    }
    out.push({ aim: t.aim, rode: t.rode, queue, way, legs: t.legs / t.rode, lift, liftShare: most / t.rode, lost: (t.queued + Math.max(0, t.way - t.rode * 600) * 0.3) / 60, afoot: t.afoot / t.rode, part: t.part / t.rode });
  }
  return out.sort((a, b) => b.lost - a.lost);
}

/** The places people came to, the most sought first (the way home left out). */
export function soughtAims(day: WishDay): AimTally[] {
  return [...day.aims.values()].filter((t) => t.aim.kind !== 'home').sort((a, b) => b.came - a.came);
}
