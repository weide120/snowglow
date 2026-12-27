import { Economy, GROOMER_AREA } from './economy';
import { Resort, Run } from './resort';

/**
 * The snowcats. Every night they groom the runs set to be groomed, easiest first, as far as
 * the fleet reaches: a run set to "every night" always, a run set to a mark (80 % or 70 %) only
 * once its surface has worn below that or fresh snow lies on it. A run left alone keeps whatever
 * the day's skiers made of it: fine for a powder field after a snowfall, hard on beginners after
 * a busy day. A run the owner has shut is not groomed.
 */

/** The marks a run can be set to: every night, or only once it has worn below 80 % or 70 %. */
export const GROOM_MARKS = [1, 0.8, 0.7];
/** Fresh snow, cm, that sends the machines to a run groomed by need whatever its surface. */
export const GROOM_FRESH = 5;

/** Is this run on tonight's list as things stand? */
export function groomDue(r: Run): boolean {
  if (!r.groom || r.closed || r.use !== 'ski') return false;
  return r.groomAt >= 1 || r.surface < r.groomAt || r.powder > GROOM_FRESH;
}

export interface GroomPlan {
  /** hectares that want grooming, weighted for steepness */
  wanted: number;
  /** hectares the fleet can do */
  capacity: number;
  /** machines that go out */
  machines: number;
  cost: number;
  /** hectares' worth of the night that go on driving from the depot to runs far from it */
  travel: number;
  /** each run on the list and the share of it that gets done */
  runs: { run: Run; area: number; share: number }[];
}

/** A night's wages for one driver, and fuel per hectare. */
export const DRIVER_NIGHT = 260;
export const FUEL_PER_HA = 9;

/** Work a run takes, in hectares: steep ground is slow, and black runs need the winch. The drive to it comes on top. */
export function groomArea(r: Run): number {
  return ((r.length * r.width) / 10_000) * (r.cls === 3 ? 1.6 : r.cls === 2 ? 1.2 : 1);
}

export class Grooming {
  lastNight: GroomPlan | null = null;
  private readonly resort: Resort;
  private readonly economy: Economy;

  constructor(resort: Resort, economy: Economy) {
    this.resort = resort;
    this.economy = economy;
  }

  /** What tonight's shift would do as things stand. `share` is how much of the night is left to it: less after night skiing. */
  plan(share = 1): GroomPlan {
    const capacity = this.economy.groomers * GROOMER_AREA * share;
    // easy runs first: they are the ones that suffer most from a rough surface
    const list = this.resort.runs.filter(groomDue).sort((a, b) => a.cls - b.cls || a.surface - b.surface);
    let left = capacity;
    let wanted = 0;
    let done = 0;
    let travel = 0;
    const runs: GroomPlan['runs'] = [];
    for (const run of list) {
      // a run far from the village or a garage costs the machines part of the night on the way
      const far = this.resort.groomFactor(run);
      const area = groomArea(run) * far;
      travel += ((run.length * run.width) / 10_000) * (far - 1);
      wanted += area;
      const share = area > 0 ? Math.min(1, left / area) : 1;
      left -= area * share;
      done += area * share;
      runs.push({ run, area, share: Math.max(0, share) });
    }
    const machines = Math.min(this.economy.groomers, Math.ceil(done / GROOMER_AREA - 1e-6));
    return { wanted, capacity, machines, cost: machines * DRIVER_NIGHT + done * FUEL_PER_HA, travel, runs };
  }

  /** The night shift: groom, and pay for it. */
  night(share = 1): GroomPlan {
    const plan = this.plan(share);
    for (const { run, share } of plan.runs) {
      run.surface = run.surface + (1 - run.surface) * share;
      // the tiller turns fresh snow into corduroy
      run.powder *= 1 - share;
    }
    this.economy.pay('grooming', plan.cost);
    this.lastNight = plan;
    return plan;
  }
}
