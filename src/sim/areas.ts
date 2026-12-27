import { Building, Lift, Resort, Run } from './resort';

/**
 * A part of the resort that opens and shuts together: a lift, the runs and trails it sets
 * people down at the top of, and the houses that stand by its stations. What no lift serves
 * is "The village" (by the way in) or "Elsewhere".
 */
export interface Area {
  key: string;
  name: string;
  lift: Lift | null;
  runs: Run[];
  trails: Run[];
  houses: Building[];
}

/** A run counts to the lift that sets people down this near its top, m; a house to a station this near. */
const RUN_NEAR = 320;
const RUN_FAR = 900;
const HOUSE_NEAR = 420;
const VILLAGE_NEAR = 520;

export function areasOf(resort: Resort): Area[] {
  const lifts = [...resort.lifts].sort((a, b) => a.base.y - b.base.y || a.id - b.id);
  const byLift = new Map<number, Area>();
  const areas: Area[] = lifts.map((l) => {
    const a: Area = { key: `l${l.id}`, name: l.name, lift: l, runs: [], trails: [], houses: [] };
    byLift.set(l.id, a);
    return a;
  });
  const village: Area = { key: 'village', name: 'The village', lift: null, runs: [], trails: [], houses: [] };
  const rest: Area = { key: 'rest', name: 'Elsewhere', lift: null, runs: [], trails: [], houses: [] };
  /** the lift with a station nearest a place: `upper` leaves out each lift's lowest station (where nobody is set down to ski) */
  const nearest = (x: number, z: number, upper: boolean): { lift: Lift | null; d: number } => {
    let best: Lift | null = null;
    let d = Infinity;
    for (const l of lifts) {
      l.stations.forEach((s, k) => {
        if (upper && k === 0) return;
        const q = Math.hypot(s.x - x, s.z - z);
        if (q < d) {
          d = q;
          best = l;
        }
      });
    }
    return { lift: best, d };
  };
  const place = (r: Run, list: 'runs' | 'trails'): void => {
    const head: [number, number] = [r.line[0], r.line[2]];
    const foot: [number, number] = [r.line[(r.count - 1) * 3], r.line[(r.count - 1) * 3 + 2]];
    // (a trail is walked both ways: either end may be the one by a lift)
    const ways: [[number, number], [number, number]][] = r.trail ? [[head, foot], [foot, head]] : [[head, foot]];
    const ends = ways.map((w) => w[0]);
    let pick: Lift | null = null;
    let d = Infinity;
    // the lift that sets people down by its top; of several, the one that also picks them up again nearest its foot
    let score = Infinity;
    for (const [top, end] of ways) {
      for (const l of lifts) {
        l.stations.forEach((s, k) => {
          if (k === 0) return;
          const up = Math.hypot(s.x - top[0], s.z - top[1]);
          if (up > RUN_NEAR) return;
          let back = Infinity;
          for (let j = 0; j < k; j++) back = Math.min(back, Math.hypot(l.stations[j].x - end[0], l.stations[j].z - end[1]));
          // (two lifts side by side share the runs between them: each run already counted to a lift tells a little against it)
          const sc = up + back * 0.5 + 12 * (byLift.get(l.id)!.runs.length + byLift.get(l.id)!.trails.length);
          if (sc < score) {
            score = sc;
            d = up;
            pick = l;
          }
        });
      }
    }
    if (!pick) {
      // a run that begins on another run, away from any top station: the lift whose line or station is nearest at all
      for (const [x, z] of ends) {
        const any = nearest(x, z, false);
        if (any.lift && any.d < d) {
          d = any.d;
          pick = any.lift;
        }
      }
    }
    (pick && d <= RUN_FAR ? byLift.get((pick as Lift).id)! : rest)[list].push(r);
  };
  for (const r of resort.runs) place(r, 'runs');
  for (const t of resort.trails) place(t, 'trails');
  const v = resort.world.village;
  for (const b of resort.buildings) {
    if (b.owner || b.kind === 'parking') continue;
    const near = nearest(b.x, b.z, false);
    const home = Math.hypot(b.x - v.x, b.z - v.z);
    if (near.lift && near.d <= HOUSE_NEAR && near.d <= home) byLift.get((near.lift as Lift).id)!.houses.push(b);
    else if (home <= VILLAGE_NEAR) village.houses.push(b);
    else if (near.lift && near.d <= RUN_FAR) byLift.get((near.lift as Lift).id)!.houses.push(b);
    else rest.houses.push(b);
  }
  const some = (a: Area) => a.runs.length + a.trails.length + a.houses.length > 0;
  return [...(some(village) ? [village] : []), ...areas, ...(some(rest) ? [rest] : [])];
}
