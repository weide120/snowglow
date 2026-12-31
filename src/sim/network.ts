import { LIFT_TYPES, ropeSpeed, onSnow } from './liftTypes';
import { BUILDING_TYPES, Building, GATE_STROLL, GATE_WALK, Lift, RUN_STEP, Resort, Run, TRANSPORT, gradeClass, gradingPitch, sectionsRun, servesGuests, trackClass, trailClass, viewBonus } from './resort';
import { SIGHTS, isSight } from './sights';
import { VIEW_FINE } from './scenery';

/**
 * The resort as a network a skier moves through: lift stations, the places where runs start,
 * end and meet, and the village. Edges are lift rides, stretches of run, and short walks
 * between a station and the snow. Rebuilt whenever a run or a lift changes.
 */

/**
 * Who a stretch of run or a lift ride is for, as bits: people on foot, on bikes, on skis. A way
 * marked 0 is for anyone. A stretch for feet and skis both is a path: someone who came to ski
 * takes it with the skis on the shoulder, to get somewhere and not for itself.
 */
export const FEET = 1;
export const BIKE = 2;
export const SKI = 4;
/** on cross-country skis: on the tracks set for them, and nowhere else but on foot between them */
export const XC = 8;

/** `see`: a look round the village on the mountain, its square and its church; `bus`: the ski bus from one way in to another */
export type EdgeKind = 'lift' | 'run' | 'walk' | 'eat' | 'see' | 'bus';

/** How long a stop at each kind of place to eat takes, skiing seconds. */
export const MEAL_TIME: Record<string, number> = { kiosk: 170, hut: 400, restaurant: 500, apres: 330 };

export interface NetEdge {
  id: number;
  kind: EdgeKind;
  from: number;
  to: number;
  /** metres */
  length: number;
  /** seconds for a middling skier, without queueing */
  time: number;
  /** run stretches: seconds for each level of skier, who do not all come down a steep pitch at the same pace */
  by: number[] | null;
  /** run stretches: the run, its first and last sample, how hard the stretch is */
  run: Run | null;
  i0: number;
  i1: number;
  cls: number;
  /** run stretches: the hardest pitch someone setting off down this stretch cannot avoid, this one or below it */
  ahead: number;
  /** lift rides: the lift, and the stations boarded and left (riding down when s1 < s0); bus rides: the stops boarded and left, by their place on the line */
  lift: Lift | null;
  s0: number;
  s1: number;
  /** a stop to eat: where */
  hut: Building | null;
  /** run stretches: the lowest ground they cross, m; and whether too little snow lies there to ski */
  low: number;
  shut: boolean;
  /** run stretches: shut by the owner. Nobody takes it for pleasure; it still serves as the way out for anyone with no other */
  soft: boolean;
  /** 0 good cover .. 1 stones showing */
  thin: number;
  /** on a run the owner keeps open whatever lies on it: the share of this stretch that lies bare, and is walked with the skis carried (0 to 1) */
  carry: number;
  /** skied stretches: seconds to walk it in ski boots */
  foot: number[] | null;
  /** walks: where from and to; bus rides: the stop boarded at and the stop left at */
  ax: number;
  az: number;
  bx: number;
  bz: number;
  /** run stretches and lift rides: who may take it, as bits of `FEET`, `BIKE` and `SKI`; 0 anyone */
  who: number;
  /** run stretches: taken against the way the line was laid (up a trail that was drawn downhill, or down one drawn uphill): i0 is then the greater */
  back: boolean;
  /** summer: how fine the view is where this stretch brings a walker out at the end of a trail, 0 where it is nothing to walk out for */
  vista: number;
  /** skied stretches: the metres of it someone on a snowboard has to push along with one foot out (too flat to glide, and longer than the speed they bring carries them) */
  flat: number;
}

export interface NetNode {
  id: number;
  x: number;
  z: number;
  /** `gate`: a car park that is a way in of its own */
  kind: 'village' | 'station' | 'run' | 'hut' | 'gate';
  lift: Lift | null;
  station: number;
  out: NetEdge[];
}

export interface Network {
  nodes: NetNode[];
  edges: NetEdge[];
  /** scratch for `aheadWith`: every place's ways on laid end to end, per kind of visitor; thrown away when the tables are solved again */
  flat?: Record<number, FlatNet>;
  /** the village: the first of the places where visitors arrive and leave */
  village: number;
  /**
   * Every way in: the village first, then each open car park that stands on its own. A visitor
   * arrives at one of them and goes home by the same one, where the car is. `id` is the car
   * park's number, -1 for the village.
   */
  gates: { node: number; id: number }[];
  /** nothing is walked today: the tables of those on foot are there for the sake of what they ride up to see */
  strollOnly: boolean;
  /** per way in, per skill 0..3, per node: seconds to get back to that way in; Infinity where it cannot be done */
  homes: Float32Array[][];
  /** nothing is skied today: every run that is open is a path */
  summer: boolean;
  /** the tables for those on skis, on foot and on bikes: null where there is nothing for them (no run is skied, no path walked, no trail ridden) */
  ski: Tables | null;
  foot: Tables | null;
  /** per skill 0..3, per node: seconds to the nearest way in; Infinity where none can be reached */
  home: Float32Array[];
  /** per skill, per node: how much good skiing lies ahead from here */
  appeal: Float32Array[];
  /** per skill, per node: seconds to the nearest door of somewhere to eat; Infinity where there is none in reach */
  food: Float32Array[];
  /** per skill, per node: seconds to the square of the village on the mountain; Infinity where there is none in reach */
  sight: Float32Array[];
  /** per skill, per node, for someone on foot: what there is to see and do ahead */
  lure: Float32Array[];
  /** the square of the village on the mountain, where people go for a look round; -1 where the map has no such village or nothing leads to it */
  square: number;
  /** per node: the hardest grade of run that cannot be avoided on the way home from here (0 green .. 3 black); 4 where there is no way home */
  ease: Uint8Array;
  /** per node: the hardest grade that cannot be avoided on the way here from the village; 4 where nobody can get here */
  entry: Uint8Array;
  bike: Tables | null;
  /** and for those on cross-country skis: null while no track is set */
  xc: Tables | null;
  /** node of a lift's station */
  stationNode(lift: Lift, station: number): number;
  /** node where a run starts, or where it ends */
  runNode(run: Run, end: boolean): number;
}

/** The ways through the network for one kind of visitor: home, what lies ahead, lunch, the village on the mountain. */
export interface Tables {
  home: Float32Array[];
  homes: Float32Array[][];
  appeal: Float32Array[];
  food: Float32Array[];
  sight: Float32Array[];
  /** per level, for someone on foot: what there is to see and do ahead of each place (a table with a view, a platform, a bridge), worth less the further off */
  lure: Float32Array[];
  ease: Uint8Array;
  entry: Uint8Array;
}

/** The tables of one kind of visitor; where there is nothing for that kind, the network's own. */
export function tablesOf(net: Network, kind: number): Tables {
  return (kind === BIKE ? net.bike : kind === FEET ? net.foot : kind === XC ? net.xc : net.ski) ?? net;
}

/** Loose ends found in a first pass: runs and stations that stand near the rest of the resort without touching it. */
interface Mend {
  ends: Set<number>;
  starts: Set<number>;
  tops: Set<string>;
  bases: Set<string>;
}

/** How well a stretch of difficulty `cls` suits a skier of `skill` (both 0 green .. 3 black): 1 is just right. */
export function fit(skill: number, cls: number): number {
  const d = cls - skill;
  if (d === 0) return 1;
  if (d === -1) return 0.7;
  if (d === -2) return 0.42;
  if (d <= -3) return 0.28;
  // one grade too hard is survived, not enjoyed; two is refused
  return d === 1 ? 0.12 : 0;
}

/** What a stretch is worth to a skier choosing where to go: a run that is too hard is a cost, not a small pleasure. */
export function liking(skill: number, cls: number): number {
  // a run of their own grade is what people go looking for, and will ride another lift to find
  return cls > skill ? -0.45 : fit(skill, cls) * (cls === skill ? 1.25 : 1);
}

/** What a path of difficulty `cls` is worth to a walker of fitness `skill`: anything up to a grade above them is a pleasure. */
export function hikeLiking(skill: number, cls: number): number {
  return cls > skill + 1 ? -0.3 : 0.5 + 0.08 * cls;
}

/** Walking pace on a path that drops `along` (rise over run): a stroll on the level, careful steps where it is steep, m/s. */
export function hikeSpeed(along: number): number {
  return Math.max(1.1, 2 - Math.max(0, Math.abs(along) - 0.12) * 3.2);
}

/** What a cross-country track of difficulty `cls` is worth to someone of fitness `skill`: their own grade and the one below it are what they came for. */
export function trackLiking(skill: number, cls: number): number {
  return cls > skill + 1 ? -0.3 : cls > skill ? 0.35 : 0.75 + 0.1 * cls;
}

/** Pace on cross-country skis along a track that falls by `along` the way they are going (rise over run): a steady stride on the level, a glide where it drops, a slow climb where it rises, m/s. */
export function trackSpeed(along: number, skill: number): number {
  const level = [2.3, 3, 3.7, 4.4][skill];
  return along >= 0 ? level * (1 + Math.min(1.1, along * 9)) : Math.max(0.9, level * (1 + along * 5.5));
}

/** Walking pace up a path that climbs by `up` (rise over run), m/s. */
export function climbSpeed(up: number): number {
  return Math.max(0.75, 1.55 - Math.max(0, up - 0.05) * 3);
}

/** Pace along a trail that falls by `along` the way it is being walked (negative: it climbs). */
export function trailPace(along: number): number {
  return along >= -0.02 ? hikeSpeed(along) : climbSpeed(-along);
}

/** Speed on a bike down a trail that falls by `along`: quick where it drops, a grind where it rises, m/s. */
export function bikeSpeed(along: number, skill: number, cls: number): number {
  if (along < -0.03) return Math.max(1.3, 3.2 + along * 12);
  const cap = [6.5, 8.5, 11, 13.5][skill] * (cls > skill ? 0.6 : 1);
  return Math.min(4.2 + Math.max(0, along) * 42, cap);
}

/**
 * What a stretch of a run counts for by its length alone. The run as a whole is worth its length up to
 * 800 m and grows slowly beyond that (a run twice as long is not twice the pleasure), and a stretch
 * has its share of that by its metres. So a run is worth the same however many crossings and hut
 * doors cut it into stretches; counted stretch by stretch, a run that crossed two others used to be
 * worth twice an unbroken one of the same length, and took all the skiers.
 */
export function stretchWorth(e: NetEdge): number {
  const whole = Math.max(e.length, e.run?.length ?? 0);
  if (whole <= 0) return 0;
  const worth = whole <= 800 ? whole / 500 : 1.6 * Math.pow(whole / 800, 0.35);
  return worth * (e.length / whole);
}

/** What taking an edge is worth in itself, before anything it leads to (queues and novelty are the chooser's business). */
export function edgeGain(e: NetEdge, skill: number, kind = SKI): number {
  if (e.kind === 'run') {
    // a bike trail is ridden for itself, as a piste is skied; a footpath is the better for a view at its end
    if (kind === BIKE) return liking(skill, e.cls) * stretchWorth(e) * 1.3;
    if (kind === FEET) return hikeLiking(skill, e.cls) * stretchWorth(e) + 0.5 * e.vista;
    if (kind === XC) return trackLiking(skill, e.cls) * stretchWorth(e);
    // on skis: a piste is what they came for; a path, or bare ground, is a trudge with the skis on the shoulder
    // (where part of a piste lies bare and is walked, it is worth that much less, and the walk is a walk)
    if ((e.who === SKI || !e.who) && e.carry < 0.5) return liking(skill, e.ahead) * stretchWorth(e) * (1 - e.carry) - e.carry * 1.2;
    return -0.3 - timeOf(e, skill) / 240;
  }
  if (e.kind === 'lift') return -0.08 - e.time / 3000;
  // (a bus ride is not what anyone came for)
  if (e.kind === 'bus') return -0.35 - e.time / 1500;
  if (e.kind === 'eat') return 0;
  return -e.time / 600;
}

/** How long an edge takes someone of this level. */
export function timeOf(e: NetEdge, skill: number): number {
  const t = e.by ? e.by[skill] : e.time;
  return e.carry > 0 && e.foot ? t * (1 - e.carry) + e.foot[skill] * e.carry : t;
}

/** Seconds a ride of `length` m takes on a lift at the pace it is run at now, with getting on and off. */
export function rideTime(l: Lift, length: number): number {
  return length / ropeSpeed(LIFT_TYPES[l.type], l.paceNow) + 15;
}

/**
 * A lift is run at another pace: its rides take another time, and with them the ways home and what
 * lies ahead of every place. Nothing else of the network depends on the pace, so it is not drawn again.
 */
export function repaceNetwork(net: Network): void {
  for (const e of net.edges) if (e.kind === 'lift') e.time = rideTime(e.lift!, e.length);
  solveNetwork(net);
}

/** How much less something is worth for lying `seconds` away. */
export function later(seconds: number): number {
  return Math.pow(0.6, seconds / 600);
}

/** Speed a skier settles at on a pitch (rise over run along the run, positive downhill), m/s. */
export function skiSpeed(along: number, skill: number, cls: number): number {
  if (along < 0.035) {
    // too flat to glide: poling along, slower still on a rise
    return Math.max(0.9, 2.5 - Math.max(0, -along) * 28 - (3 - skill) * 0.12);
  }
  const glide = Math.sqrt((along - 0.03) * 560);
  const cap = [6.2, 9.2, 12.5, 16][skill] * (cls > skill ? 0.6 : 1);
  return Math.min(glide + 2.2, cap);
}

/** The pitch below which a snowboard stops gliding (skis, which can be poled along, keep going to 3.5 %); and how far the speed brought to a level stretch carries a board over it, m. */
export const BOARD_GLIDE = 0.055;
const BOARD_CARRIES = 40;
/** The metres of a run (or of a stretch of it, between two of its points) that someone on a snowboard pushes along with one foot out: each level stretch, less what the speed brought to it carries. */
export function boardFlat(r: Run, i0 = 0, i1 = r.count - 1): number {
  let flat = 0;
  let level = 0;
  for (let i = i0; i <= i1; i++) {
    if (i < i1 && r.along[i] < BOARD_GLIDE) level += RUN_STEP;
    else {
      flat += Math.max(0, level - BOARD_CARRIES);
      level = 0;
    }
  }
  return flat;
}

/** What a run is on the day the network is drawn for: skied, walked and ridden as a path, a cross-country track, or neither. */
type Use = 'ski' | 'path' | 'none' | 'track';
interface Layout {
  useOf: (r: Run) => Use;
  /** the runs and trails that are something today */
  paths: Run[];
  skiing: boolean;
  walking: boolean;
  /** people on foot are about: on the paths, or (on a skiing day) riding up for a table with a view, a platform, the village on the mountain */
  strolling: boolean;
  /** does this lift carry anyone today? */
  runs: (l: Lift) => boolean;
  /** does it carry people without skis? */
  foot: (l: Lift) => boolean;
}
/**
 * `as`: undefined for the mountain as it stands today (each run by what it is today); true for
 * a day of high summer (every piste a path unless it is rested, every trail open); false for a
 * day of deep winter (every piste skied, the trails under the snow).
 */
function layout(resort: Resort, as: boolean | undefined): Layout {
  const useOf = (r: Run): Use => (as === undefined ? resort.useOf(r) : as ? (r.trail || r.summerUse !== 'rest' ? 'path' : 'none') : r.trail ? (r.track ? 'track' : 'none') : 'ski');
  const paths = [...resort.runs, ...resort.trails].filter((r) => useOf(r) !== 'none');
  const skiing = as === false || paths.some((r) => useOf(r) === 'ski');
  const walking = paths.some((r) => useOf(r) === 'path');
  const foot = (l: Lift) => !onSnow(l.type) && l.summer;
  const strolling = walking || (skiing && (!!resort.world.hamlet || resort.buildings.some((b) => b.open && !b.site && (isSight(b) || lookout(b)))));
  return { useOf, paths, skiing, walking, strolling, foot, runs: (l) => skiing || foot(l) };
}

/** A table people ride up to for what is seen from it: the better the view, the more of them (a pleasant one brings a few, a grand one a crowd). */
export const lookout = (b: { kind: Building['kind']; view: number }): boolean => BUILDING_TYPES[b.kind].role === 'food' && viewBonus(b.view) >= 0.12;
/** How far from a run, a station and a way in a thing to see is walked to, m. */
const SIGHT_WALK = 90;
const SIGHT_STATION = 180;
const SIGHT_GATE = 480;

export function buildNetwork(resort: Resort, as?: boolean): Network {
  const lay = layout(resort, as);
  const first = assemble(resort, lay, null);
  // Things drawn close to each other look joined. Where a run or a station is cut off, a short
  // trudge to whatever stands near it joins them up; what stays cut off is said on its card.
  const mend: Mend = { ends: new Set(), starts: new Set(), tops: new Set(), bases: new Set() };
  for (const r of lay.paths) {
    if (r.count < 2) continue;
    if (first.ease[first.runNode(r, true)] > 3) mend.ends.add(r.id);
    if (first.entry[first.runNode(r, false)] > 3) mend.starts.add(r.id);
  }
  for (const l of resort.lifts) {
    if (!lay.runs(l)) continue;
    l.stations.forEach((_, k) => {
      const n = first.stationNode(l, k);
      if (first.ease[n] > 3) mend.tops.add(`${l.id}:${k}`);
      if (first.entry[n] > 3) mend.bases.add(`${l.id}:${k}`);
    });
  }
  if (!mend.ends.size && !mend.starts.size && !mend.tops.size && !mend.bases.size) return first;
  return assemble(resort, lay, mend);
}

function assemble(resort: Resort, lay: Layout, mend: Mend | null): Network {
  const { paths, useOf, runs, foot } = lay;
  /** does this lift carry anyone down as well as up? Skiers where its kind does; people on foot wherever they are carried at all */
  const bothWays = (l: Lift) => LIFT_TYPES[l.type].down > 0 || (lay.strolling && foot(l));
  const w = resort.world;
  const nodes: NetNode[] = [];
  const edges: NetEdge[] = [];
  const parent: number[] = [];
  const find = (a: number): number => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    // a station or the village keeps its identity when a run point merges into it
    if (ra === rb) return;
    if (nodes[ra].kind === 'run') parent[ra] = rb;
    else parent[rb] = ra;
  };
  const addNode = (x: number, z: number, kind: NetNode['kind'], lift: Lift | null = null, station = -1): number => {
    const id = nodes.length;
    nodes.push({ id, x, z, kind, lift, station, out: [] });
    parent.push(id);
    return id;
  };
  const addEdge = (e: Partial<NetEdge> & { kind: EdgeKind; from: number; to: number; length: number; time: number }): void => {
    edges.push({ id: edges.length, by: null, run: null, i0: 0, i1: 0, cls: 0, ahead: 0, lift: null, s0: 0, s1: 0, hut: null, low: 0, shut: false, soft: false, thin: 0, carry: 0, foot: null, ax: 0, az: 0, bx: 0, bz: 0, who: 0, back: false, vista: 0, flat: 0, ...e });
  };
  const walked = new Set<number>();
  const walk = (from: number, to: number, ax: number, az: number, bx: number, bz: number) => {
    const d = Math.hypot(bx - ax, bz - az);
    walked.add(from * 100003 + to);
    addEdge({ kind: 'walk', from, to, length: d, time: d / 2.2 + 4, ax, az, bx, bz });
  };
  /** A short way between things that stand close without touching: slower than a step off a lift, slower still uphill. */
  const trudge = (from: number, to: number, ax: number, az: number, bx: number, bz: number) => {
    if (from === to || walked.has(from * 100003 + to)) return;
    const up = w.heightAt(bx, bz) - w.heightAt(ax, az);
    if (up > 30) return;
    const d = Math.hypot(bx - ax, bz - az);
    walked.add(from * 100003 + to);
    addEdge({ kind: 'walk', from, to, length: d, time: d / 1.8 + 4 + Math.max(0, up) * 3, ax, az, bx, bz });
  };

  const village = addNode(w.village.x, w.village.z, 'village');
  // every other way in: an open car park of its own
  const ways = resort.waysIn();
  const gateNodes = [village];
  for (let q = 1; q < ways.length; q++) gateNodes.push(addNode(ways[q].x, ways[q].z, 'gate'));

  // stations
  const stationOf = new Map<number, number[]>();
  for (const l of resort.lifts) stationOf.set(l.id, l.stations.map((s, k) => addNode(s.x, s.z, 'station', l, k)));

  // stops along each run: sample index -> node
  const stops = new Map<number, { i: number; node: number }[]>();
  const stopAt = (r: Run, i: number): number => {
    let list = stops.get(r.id);
    if (!list) stops.set(r.id, (list = []));
    for (const s of list) if (Math.abs(s.i - i) <= 3) return s.node;
    const node = addNode(r.line[i * 3], r.line[i * 3 + 2], 'run');
    list.push({ i, node });
    return node;
  };
  for (const r of paths) {
    if (r.count < 2) continue;
    stopAt(r, 0);
    stopAt(r, r.count - 1);
  }
  // where runs start on, end on or cross one another, the two share a point
  for (const r of paths) {
    if (r.count < 2) continue;
    for (const l of resort.linksOf(r, r.id, paths)) union(stopAt(r, l.at), stopAt(l.run, l.on));
  }
  // stations beside a run: step from the lift onto the snow, and from the snow to the lift
  for (const l of resort.lifts) {
    if (!runs(l)) continue;
    const ids = stationOf.get(l.id)!;
    const last = l.stations.length - 1;
    l.stations.forEach((s, k) => {
      let linked = false;
      for (const r of paths) {
        if (r.count < 2) continue;
        const near = Resort.nearestOn(r, s.x, s.z);
        if (near.d > r.width / 2 + (LIFT_TYPES[l.type].family === 'cabin' ? 60 : 48)) continue;
        const n = stopAt(r, near.i);
        if (k < last || bothWays(l)) walk(n, ids[k], near.x, near.z, s.x, s.z);
        walk(ids[k], n, s.x, s.z, near.x, near.z);
        linked = true;
      }
      if (linked) return;
      // nothing alongside: a short push to the nearest run start (from a top) or from a run end (to a base)
      for (const r of paths) {
        if (r.count < 2) continue;
        const e = r.count - 1;
        if (r.trail) {
          // a trail is walked both ways: either end of it may be the one by the station
          for (const i of [0, e]) {
            if (Math.hypot(r.line[i * 3] - s.x, r.line[i * 3 + 2] - s.z) >= 150) continue;
            walk(ids[k], stopAt(r, i), s.x, s.z, r.line[i * 3], r.line[i * 3 + 2]);
            walk(stopAt(r, i), ids[k], r.line[i * 3], r.line[i * 3 + 2], s.x, s.z);
          }
          continue;
        }
        if (k > 0 && Math.hypot(r.line[0] - s.x, r.line[2] - s.z) < 150) walk(ids[k], stopAt(r, 0), s.x, s.z, r.line[0], r.line[2]);
        if (k < last && Math.hypot(r.line[e * 3] - s.x, r.line[e * 3 + 2] - s.z) < 150) walk(stopAt(r, e), ids[k], r.line[e * 3], r.line[e * 3 + 2], s.x, s.z);
      }
    });
  }
  // the village: on foot to the stations around it, and runs that come down into it
  const vr = w.village.r;
  for (const l of resort.lifts) {
    if (!runs(l)) continue;
    const ids = stationOf.get(l.id)!;
    const last = l.stations.length - 1;
    l.stations.forEach((s, k) => {
      if (Math.hypot(s.x - w.village.x, s.z - w.village.z) > vr + 440) return;
      if (k < last) walk(village, ids[k], w.village.x, w.village.z, s.x, s.z);
      walk(ids[k], village, s.x, s.z, w.village.x, w.village.z);
    });
  }
  // from one lift straight onto another whose station stands next to it
  for (const a of resort.lifts) {
    for (const b of resort.lifts) {
      if (a === b || !runs(a) || !runs(b)) continue;
      const lastB = b.stations.length - 1;
      a.stations.forEach((sa, ka) => {
        b.stations.forEach((sb, kb) => {
          if (kb === lastB && !bothWays(b)) return;
          if (Math.hypot(sa.x - sb.x, sa.z - sb.z) < 95) walk(stationOf.get(a.id)![ka], stationOf.get(b.id)![kb], sa.x, sa.z, sb.x, sb.z);
        });
      });
    }
  }
  /**
   * A run that comes down to a way in is walked off into it. A trail is walked both ways and
   * may as well begin there: it is joined at whichever end lies by the way in, out as well as in.
   */
  const toGate = (r: Run, gate: number, gx: number, gz: number, close: number, far: number): void => {
    const near = Resort.nearestOn(r, gx, gz);
    const e = r.count - 1;
    let i = -1;
    let px = 0;
    let pz = 0;
    if (near.d <= close) {
      i = near.i;
      px = near.x;
      pz = near.z;
    } else if (Math.hypot(r.line[e * 3] - gx, r.line[e * 3 + 2] - gz) <= far) i = e;
    else if (r.trail && Math.hypot(r.line[0] - gx, r.line[2] - gz) <= far) i = 0;
    if (i < 0) return;
    if (near.d > close) {
      px = r.line[i * 3];
      pz = r.line[i * 3 + 2];
    }
    walk(stopAt(r, i), gate, px, pz, gx, gz);
    if (r.trail) walk(gate, stopAt(r, i), gx, gz, px, pz);
  };
  for (const r of paths) if (r.count >= 2) toGate(r, village, w.village.x, w.village.z, vr + 90, vr + 220);
  // a car park that is a way in: on foot to the stations within a walk of it, and runs that come down to it
  for (let q = 1; q < ways.length; q++) {
    const p = ways[q];
    const me = gateNodes[q];
    for (const l of resort.lifts) {
      if (!runs(l)) continue;
      const ids = stationOf.get(l.id)!;
      const last = l.stations.length - 1;
      l.stations.forEach((s, k) => {
        if (Math.hypot(s.x - p.x, s.z - p.z) > GATE_WALK) return;
        if (k < last) walk(me, ids[k], p.x, p.z, s.x, s.z);
        walk(ids[k], me, s.x, s.z, p.x, p.z);
      });
    }
    for (const r of paths) if (r.count >= 2) toGate(r, me, p.x, p.z, r.width / 2 + 100, 240);
  }
  // ways in that stand close together are one place on foot
  for (let a = 0; a < ways.length; a++) {
    for (let b = a + 1; b < ways.length; b++) {
      const d = Math.hypot(ways[a].x - ways[b].x, ways[a].z - ways[b].z);
      if (d > GATE_STROLL + (a === 0 ? vr : 0)) continue;
      for (const [from, to] of [
        [a, b],
        [b, a],
      ])
        addEdge({ kind: 'walk', from: gateNodes[from], to: gateNodes[to], length: d, time: d / 1.7 + 10, ax: ways[from].x, az: ways[from].z, bx: ways[to].x, bz: ways[to].z });
    }
  }
  // and the ski bus joins those along the valley road: on foot to the stop, the wait, the ride, on foot from the stop
  const line = resort.busLine(ways);
  if (line) {
    const B = TRANSPORT.bus;
    line.stops.forEach((p, i) => {
      line.stops.forEach((q, j) => {
        if (i === j) return;
        const A = ways[p.way];
        const Z = ways[q.way];
        const onFoot = (Math.hypot(A.x - p.x, A.z - p.z) + Math.hypot(Z.x - q.x, Z.z - q.z)) / 1.7;
        const ride = Math.abs(q.s - p.s) / B.speed + B.dwell * Math.abs(j - i);
        addEdge({ kind: 'bus', from: gateNodes[p.way], to: gateNodes[q.way], length: Math.abs(q.s - p.s), time: onFoot + line.wait + ride, s0: i, s1: j, ax: p.x, az: p.z, bx: q.x, bz: q.z, who: FEET | BIKE | SKI });
      });
    });
  }
  if (mend) {
    const boards = (l: Lift, k: number) => k < l.stations.length - 1 || bothWays(l);
    const alights = (l: Lift, k: number) => k > 0 || bothWays(l);
    for (const r of paths) {
      if (r.count < 2) continue;
      for (const isEnd of [true, false]) {
        if (!(isEnd ? mend.ends : mend.starts).has(r.id)) continue;
        const i = isEnd ? r.count - 1 : 0;
        const x = r.line[i * 3];
        const z = r.line[i * 3 + 2];
        const me = stopAt(r, i);
        for (const l of resort.lifts) {
          if (!runs(l)) continue;
          const ids = stationOf.get(l.id)!;
          l.stations.forEach((s, k) => {
            if (Math.hypot(s.x - x, s.z - z) > 160) return;
            if (isEnd && boards(l, k)) trudge(me, ids[k], x, z, s.x, s.z);
            if (!isEnd && alights(l, k)) trudge(ids[k], me, s.x, s.z, x, z);
          });
        }
        for (const q of paths) {
          if (q === r || q.count < 2) continue;
          const near = Resort.nearestOn(q, x, z);
          if (near.d > q.width / 2 + 110) continue;
          // onto another run only where some of it is left below; off another run from anywhere along it
          if (!isEnd) trudge(stopAt(q, near.i), me, near.x, near.z, x, z);
          else if (near.i < q.count - 3) trudge(me, stopAt(q, near.i), x, z, near.x, near.z);
        }
      }
    }
    for (const l of resort.lifts) {
      if (!runs(l)) continue;
      const ids = stationOf.get(l.id)!;
      l.stations.forEach((s, k) => {
        const away = mend.tops.has(`${l.id}:${k}`) && alights(l, k);
        const to = mend.bases.has(`${l.id}:${k}`) && boards(l, k);
        if (!away && !to) return;
        for (const q of paths) {
          if (q.count < 2) continue;
          const near = Resort.nearestOn(q, s.x, s.z);
          if (near.d > q.width / 2 + 130) continue;
          if (away && near.i < q.count - 3) trudge(ids[k], stopAt(q, near.i), s.x, s.z, near.x, near.z);
          if (to) trudge(stopAt(q, near.i), ids[k], near.x, near.z, s.x, s.z);
        }
        for (const o of resort.lifts) {
          if (o === l || !runs(o)) continue;
          const oids = stationOf.get(o.id)!;
          o.stations.forEach((so, ko) => {
            if (Math.hypot(so.x - s.x, so.z - s.z) > 170) return;
            if (to && alights(o, ko)) trudge(oids[ko], ids[k], so.x, so.z, s.x, s.z);
            if (away && boards(o, ko)) trudge(ids[k], oids[ko], s.x, s.z, so.x, so.z);
          });
        }
      });
    }
  }
  // places to eat: a door people ski or walk to, and the way back out once they have eaten
  const inns: { door: number; fed: number; x: number; z: number }[] = [];
  const doors: { door: number; x: number; z: number }[] = [];
  for (const b of resort.buildings) {
    const t = BUILDING_TYPES[b.kind];
    if (!servesGuests(t) || !b.open) continue;
    const dx = b.x + Math.sin(b.rot) * (t.radius + 3);
    const dz = b.z + Math.cos(b.rot) * (t.radius + 3);
    const door = addNode(dx, dz, 'hut');
    const fed = addNode(dx, dz, 'hut');
    addEdge({ kind: 'eat', from: door, to: fed, length: 0, time: MEAL_TIME[b.kind] ?? 300, hut: b });
    doors.push({ door, x: dx, z: dz });
    // every run that passes the door (in summer, every path): people pull up there, and carry on down whichever they like
    for (const run of paths) {
      if (run.count < 2) continue;
      let at = -1;
      if (run.id === b.runId) at = b.runAt;
      else {
        const near = Resort.nearestOn(run, b.x, b.z);
        if (near.d - run.width / 2 <= 75) at = near.i;
      }
      if (at < 0) continue;
      const n = stopAt(run, at);
      const rx = run.line[at * 3];
      const rz = run.line[at * 3 + 2];
      walk(n, door, rx, rz, dx, dz);
      walk(door, n, dx, dz, rx, rz);
      walk(fed, n, dx, dz, rx, rz);
    }
    const lift = resort.lifts.find((l) => l.id === b.liftId);
    if (lift && b.station >= 0 && b.station < lift.stations.length) {
      const st = lift.stations[b.station];
      const n = stationOf.get(lift.id)![b.station];
      walk(n, door, st.x, st.z, dx, dz);
      walk(door, n, dx, dz, st.x, st.z);
      walk(fed, n, dx, dz, st.x, st.z);
    }
    // a villager's place in the village: people coming in or going home walk over to it from where they arrive
    if (b.owner && Math.hypot(dx - w.village.x, dz - w.village.z) < 480) {
      walk(village, door, w.village.x, w.village.z, dx, dz);
      walk(fed, village, dx, dz, w.village.x, w.village.z);
      // (and away again for whoever finds every table taken)
      walk(door, village, dx, dz, w.village.x, w.village.z);
    }
    if (b.owner && w.hamlet && Math.hypot(dx - w.hamlet.x, dz - w.hamlet.z) < w.hamlet.r + 260) inns.push({ door, fed, x: dx, z: dz });
  }
  // Places that stand close together are a few steps from door to door: whoever finds one full walks over to the next.
  for (let i = 0; i < doors.length; i++) {
    for (let j = i + 1; j < doors.length; j++) {
      const a = doors[i];
      const b = doors[j];
      if (Math.hypot(a.x - b.x, a.z - b.z) > NEXT_DOOR) continue;
      walk(a.door, b.door, a.x, a.z, b.x, b.z);
      walk(b.door, a.door, b.x, b.z, a.x, a.z);
    }
  }
  // Things to see and do (a rink, a platform, a bridge): a door people walk to from a run or a station
  // that passes, or from where they arrive, and the way back out. Nobody is counted there who did not walk up.
  for (const b of resort.buildings) {
    const st = SIGHTS[b.kind];
    if (!st || !isSight(b) || !b.open || b.site) continue;
    const t = BUILDING_TYPES[b.kind];
    const dx = b.x + Math.sin(b.rot) * (t.radius + 3);
    const dz = b.z + Math.cos(b.rot) * (t.radius + 3);
    const door = addNode(dx, dz, 'hut');
    const seen = addNode(dx, dz, 'hut');
    addEdge({ kind: 'see', from: door, to: seen, length: 0, time: st.stay, hut: b });
    const join = (n: number, x: number, z: number): void => {
      walk(n, door, x, z, dx, dz);
      walk(seen, n, dx, dz, x, z);
      // (and away again for whoever finds it full, or shut)
      walk(door, n, dx, dz, x, z);
    };
    for (const run of paths) {
      if (run.count < 2) continue;
      const near = Resort.nearestOn(run, b.x, b.z);
      if (near.d - run.width / 2 > SIGHT_WALK) continue;
      join(stopAt(run, near.i), run.line[near.i * 3], run.line[near.i * 3 + 2]);
    }
    for (const l of resort.lifts) {
      if (!runs(l)) continue;
      const ids = stationOf.get(l.id)!;
      l.stations.forEach((sn, k) => {
        if (!(l.id === b.liftId && k === b.station) && Math.hypot(sn.x - b.x, sn.z - b.z) > SIGHT_STATION) return;
        join(ids[k], sn.x, sn.z);
      });
    }
    gateNodes.forEach((n, q) => {
      if (Math.hypot(ways[q].x - b.x, ways[q].z - b.z) <= SIGHT_GATE) join(n, ways[q].x, ways[q].z);
    });
  }
  // The village on the mountain is somewhere to go in itself: from any station that ends by it and
  // any run that passes it, people walk over to the square for a look round, and to the villagers' tables.
  let square = -1;
  if (w.hamlet) {
    const h = w.hamlet;
    const ways: { node: number; x: number; z: number }[] = [];
    for (const l of resort.lifts) {
      if (onSnow(l.type)) continue;
      l.stations.forEach((st, k) => {
        if (Math.hypot(st.x - h.x, st.z - h.z) < h.r + 320) ways.push({ node: stationOf.get(l.id)![k], x: st.x, z: st.z });
      });
    }
    for (const r of paths) {
      if (r.count < 2) continue;
      const near = Resort.nearestOn(r, h.x, h.z);
      if (near.d - r.width / 2 < 260) ways.push({ node: stopAt(r, near.i), x: r.line[near.i * 3], z: r.line[near.i * 3 + 2] });
    }
    if (ways.length) {
      square = addNode(h.x, h.z, 'hut');
      const seen = addNode(h.x, h.z, 'hut');
      addEdge({ kind: 'see', from: square, to: seen, length: 0, time: 540 });
      for (const p of ways) {
        walk(p.node, square, p.x, p.z, h.x, h.z);
        walk(seen, p.node, h.x, h.z, p.x, p.z);
        for (const inn of inns) {
          walk(p.node, inn.door, p.x, p.z, inn.x, inn.z);
          walk(inn.fed, p.node, inn.x, inn.z, p.x, p.z);
          walk(inn.door, p.node, inn.x, inn.z, p.x, p.z);
        }
      }
      // and from the square to the tables, and back for those who have not yet looked round
      for (const inn of inns) {
        walk(seen, inn.door, h.x, h.z, inn.x, inn.z);
        walk(inn.fed, square, inn.x, inn.z, h.x, h.z);
      }
    }
  }
  // stretches of run between one stop and the next, downhill
  for (const r of paths) {
    const list = (stops.get(r.id) ?? []).slice().sort((a, b) => a.i - b.i);
    // skied; or a path, and then who it is for: a footpath is walked, a bike trail ridden, and some take both
    const skied = useOf(r) === 'ski';
    /** a cross-country track today: for those on cross-country skis alone, both ways */
    const tracked = useOf(r) === 'track';
    const feet = !skied && !tracked && (r.summerUse === 'walk' || r.summerUse === 'both');
    const bikes = !skied && !tracked && (r.summerUse === 'bike' || r.summerUse === 'both');
    // (a bike goes the way the line falls, whichever way it was drawn)
    const falls = r.line[1] >= r.line[(r.count - 1) * 3 + 1];
    /** the view where a trail ends, if it is one to walk out for */
    const endView = (i: number): number => {
      if (!r.trail || (i !== 0 && i !== r.count - 1)) return 0;
      const v = resort.scenery.open01(r.line[i * 3], r.line[i * 3 + 2]);
      return v >= VIEW_FINE ? v : 0;
    };
    for (let q = 0; q < list.length - 1; q++) {
      const i0 = list[q].i;
      const i1 = list[q + 1].i;
      if (i1 <= i0) continue;
      // graded as the whole run is: by the pitch it holds
      const cls = r.trail ? (tracked ? trackClass : trailClass)(gradingPitch(r.steep, i0, i1)) : gradeClass(gradingPitch(r.steep, i0, i1));
      const length = (i1 - i0) * RUN_STEP;
      let low = Infinity;
      for (let i = i0; i <= i1; i++) low = Math.min(low, r.line[i * 3 + 1]);
      if (skied) {
        const by = [0, 0, 0, 0];
        const foot = [0, 0, 0, 0];
        for (let i = i0; i < i1; i++) {
          for (let k = 0; k < 4; k++) {
            by[k] += RUN_STEP / skiSpeed(r.along[i], k, cls);
            foot[k] += (RUN_STEP / hikeSpeed(r.along[i])) * 1.25;
          }
        }
        addEdge({ kind: 'run', from: list[q].node, to: list[q + 1].node, length, time: by[1], by, foot, run: r, i0, i1, cls, low, who: SKI, flat: boardFlat(r, i0, i1) });
      }
      if (tracked) {
        const out = [0, 0, 0, 0];
        const home = [0, 0, 0, 0];
        for (let i = i0; i < i1; i++) {
          for (let k = 0; k < 4; k++) {
            out[k] += RUN_STEP / trackSpeed(r.along[i], k);
            home[k] += RUN_STEP / trackSpeed(-r.along[i], k);
          }
        }
        addEdge({ kind: 'run', from: list[q].node, to: list[q + 1].node, length, time: out[1], by: out, run: r, i0, i1, cls, low, who: XC });
        addEdge({ kind: 'run', from: list[q + 1].node, to: list[q].node, length, time: home[1], by: home, run: r, i0: i1, i1: i0, cls, low, who: XC, back: true });
      }
      if (feet) {
        // (walked by those on foot; and by someone on skis who has no other way on, carrying them)
        const by = [0, 0, 0, 0];
        for (let i = i0; i < i1; i++) for (let k = 0; k < 4; k++) by[k] += RUN_STEP / (r.trail ? trailPace(r.along[i]) : hikeSpeed(r.along[i]));
        addEdge({ kind: 'run', from: list[q].node, to: list[q + 1].node, length, time: by[1], by, run: r, i0, i1, cls, low, who: FEET | SKI, vista: endView(i1) });
        if (r.trail) {
          // and back the other way: a trail is a path, not a piste
          const up = [0, 0, 0, 0];
          for (let i = i0; i < i1; i++) for (let k = 0; k < 4; k++) up[k] += RUN_STEP / trailPace(-r.along[i]);
          addEdge({ kind: 'run', from: list[q + 1].node, to: list[q].node, length, time: up[1], by: up, run: r, i0: i1, i1: i0, cls, low, who: FEET | SKI, back: true, vista: endView(i0) });
        }
      }
      if (bikes) {
        const by = [0, 0, 0, 0];
        for (let i = i0; i < i1; i++) for (let k = 0; k < 4; k++) by[k] += RUN_STEP / bikeSpeed(falls ? r.along[i] : -r.along[i], k, cls);
        if (falls) addEdge({ kind: 'run', from: list[q].node, to: list[q + 1].node, length, time: by[1], by, run: r, i0, i1, cls, low, who: BIKE });
        else addEdge({ kind: 'run', from: list[q + 1].node, to: list[q].node, length, time: by[1], by, run: r, i0: i1, i1: i0, cls, low, who: BIKE, back: true });
      }
    }
  }
  // lift rides: up from every station to each one above; a gondola also carries people down
  for (const l of resort.lifts) {
    if (!runs(l)) continue;
    const t = LIFT_TYPES[l.type];
    const ids = stationOf.get(l.id)!;
    const at: number[] = [0];
    for (let k = 1; k < l.stations.length; k++) at.push(at[k - 1] + Math.hypot(l.stations[k].x - l.stations[k - 1].x, l.stations[k].z - l.stations[k - 1].z));
    // who rides: up, anyone where people without skis are carried, else those on skis; down, those on skis
    // where its kind takes them down, and those without wherever they are carried
    const all = FEET | BIKE | SKI;
    const up = foot(l) ? all : SKI;
    const down = (t.down > 0 ? SKI : 0) | (lay.strolling && foot(l) ? FEET | BIKE : 0);
    for (let a = 0; a < ids.length; a++) {
      for (let b = a + 1; b < ids.length; b++) {
        const len = at[b] - at[a];
        // (a lift that carries everyone names them all the same: nobody rides it on cross-country skis)
        addEdge({ kind: 'lift', from: ids[a], to: ids[b], length: len, time: rideTime(l, len), lift: l, s0: a, s1: b, who: up });
        if (down) addEdge({ kind: 'lift', from: ids[b], to: ids[a], length: len, time: rideTime(l, len), lift: l, s0: b, s1: a, who: down });
      }
    }
  }

  // fold merged points together
  const remap = new Map<number, number>();
  const out: NetNode[] = [];
  for (const n of nodes) {
    const r = find(n.id);
    if (!remap.has(r)) {
      remap.set(r, out.length);
      const src = nodes[r];
      out.push({ ...src, id: out.length, out: [] });
    }
  }
  const idOf = (n: number) => remap.get(find(n))!;
  const kept: NetEdge[] = [];
  for (const e of edges) {
    e.from = idOf(e.from);
    e.to = idOf(e.to);
    if (e.from === e.to) continue;
    e.id = kept.length;
    kept.push(e);
    out[e.from].out.push(e);
  }

  // People read the piste map: a gentle stretch that can only end in a steep one is a steep run to them.
  for (const e of kept) if (e.kind === 'run') e.ahead = e.cls;
  for (const r of paths) {
    if (useOf(r) !== 'ski') continue;
    const mine = kept.filter((e) => e.kind === 'run' && e.run === r).sort((a, b) => b.i0 - a.i0);
    let below: NetEdge | null = null;
    for (const e of mine) {
      e.ahead = e.cls;
      const next = below;
      if (next && next.from === e.to && next.ahead > e.cls) {
        const wayOff = out[e.to].out.some((o) => o !== next && (o.kind === 'run' || o.kind === 'lift' || (o.kind === 'walk' && out[o.to].kind !== 'hut')));
        if (!wayOff) e.ahead = next.ahead;
      }
      below = e;
    }
  }

  const net: Network = {
    nodes: out,
    edges: kept,
    village: idOf(village),
    gates: gateNodes.map((n, q) => ({ node: idOf(n), id: ways[q].id })),
    homes: [],
    summer: !lay.skiing,
    ski: null,
    foot: null,
    home: [],
    appeal: [],
    food: [],
    sight: [],
    lure: [],
    strollOnly: false,
    square,
    ease: new Uint8Array(0),
    entry: new Uint8Array(0),
    bike: null,
    xc: null,
    stationNode: (lift, station) => idOf(stationOf.get(lift.id)![station]),
    runNode: (run, end) => {
      const list = stops.get(run.id);
      if (!list?.length) return idOf(village);
      let pick = list[0];
      for (const s of list) if (end ? s.i > pick.i : s.i < pick.i) pick = s;
      return idOf(pick.node);
    },
  };
  solveNetwork(net);
  return net;
}

/** Two places to eat no further apart than this are joined by a walk from door to door, m. */
const NEXT_DOOR = 130;

/** Seconds from every place to the nearest of `doors`, for one level of skier. */
function lunchField(net: Network, skill: number, doors: number[], who = SKI): Float32Array {
  return nearest(net.nodes.length, net.edges, doors, (e) => {
    if (e.kind === 'eat' || (e.who && !(e.who & who)) || (e.kind === 'run' && (e.shut || e.soft || tooHard(e, skill, who)))) return -1;
    return timeOf(e, skill) * (e.kind === 'run' && e.cls > skill ? 2 : 1) + (e.kind === 'lift' ? 60 : 0);
  });
}

/**
 * Seconds from every place to the nearest of `to`, by the ways `cost` gives a time for (it answers
 * below zero for a way that is not one for whoever is asking). A place's time only ever comes down as
 * shorter ways to it are found, so where it ends does not depend on the order the ways are looked at:
 * a way is looked at again only when the place it leads to has come nearer, and the figures are those
 * of going over every way again and again until nothing changes, for a small part of the work.
 */
export function nearest(places: number, ways: NetEdge[], to: number[], cost: (e: NetEdge) => number): Float32Array {
  const dist = new Float32Array(places).fill(Infinity);
  if (!to.length) return dist;
  // the ways that count, with what each costs, listed by the place they lead to
  const from = new Int32Array(ways.length);
  const into = new Int32Array(ways.length);
  const secs = new Float64Array(ways.length);
  const first = new Int32Array(places + 1);
  let n = 0;
  for (const e of ways) {
    const c = cost(e);
    if (!(c >= 0)) continue;
    from[n] = e.from;
    into[n] = e.to;
    secs[n] = c;
    first[e.to + 1]++;
    n++;
  }
  for (let v = 0; v < places; v++) first[v + 1] += first[v];
  const next = first.slice(0, places);
  const list = new Int32Array(n);
  for (let i = 0; i < n; i++) list[next[into[i]]++] = i;
  // the places that have come nearer and whose ways are still to be looked at
  const queue = new Int32Array(places);
  const waiting = new Uint8Array(places);
  let head = 0;
  let size = 0;
  for (const v of to) {
    dist[v] = 0;
    if (waiting[v]) continue;
    waiting[v] = 1;
    queue[(head + size++) % places] = v;
  }
  while (size > 0) {
    const v = queue[head];
    head = (head + 1) % places;
    size--;
    waiting[v] = 0;
    const here = dist[v];
    for (let j = first[v]; j < first[v + 1]; j++) {
      const i = list[j];
      const u = from[i];
      const t = here + secs[i];
      if (!(t < dist[u])) continue;
      const was = dist[u];
      dist[u] = t;
      // (kept as a single-precision figure it may come out as it was: then nothing has changed)
      if (dist[u] === was || waiting[u]) continue;
      waiting[u] = 1;
      queue[(head + size++) % places] = u;
    }
  }
  return dist;
}

/**
 * The way to lunch counting only the places that still have a table: what a hungry skier goes by
 * once the nearest terrace is full. `full` says which places to leave out.
 */
export function lunchWithRoom(net: Network, full: (b: Building) => boolean, who = SKI): Float32Array[] {
  const doors = net.edges.filter((e) => e.kind === 'eat' && !BUILDING_TYPES[e.hut!.kind].drink && e.hut!.open && !full(e.hut!)).map((e) => e.from);
  return [0, 1, 2, 3].map((skill) => lunchField(net, skill, doors, who));
}

/** Too hard a stretch for someone of this level to set off down. A path walked with the skis on the shoulder is never that. */
function tooHard(e: NetEdge, skill: number, who: number): boolean {
  return e.cls > skill + 1 && !(who === SKI && (e.carry >= 0.5 || (e.who !== SKI && e.who !== 0)));
}

/**
 * The huts and bars somebody could get to today: those with a door that an open run, a path, a
 * walk, the ski bus or a running lift leads to from a way in. `known` holds every house with a
 * door, reached or not.
 */
export function doorsReached(net: Network): { reached: Set<number>; known: Set<number> } {
  const reached = new Set<number>();
  const known = new Set<number>();
  for (const e of net.edges) if ((e.kind === 'eat' || e.kind === 'see') && e.hut) known.add(e.hut.id);
  const seen = new Uint8Array(net.nodes.length);
  const stack: number[] = [];
  for (const g of net.gates) {
    if (seen[g.node]) continue;
    seen[g.node] = 1;
    stack.push(g.node);
  }
  while (stack.length) {
    const n = stack.pop()!;
    for (const e of net.nodes[n].out) {
      // (a run the owner has shut, a stretch roped off, a lift that stands: no way through)
      if (e.kind === 'run' && (e.shut || e.soft)) continue;
      if (e.kind === 'lift' && !(e.lift && sectionsRun(e.lift, e.s0, e.s1))) continue;
      if ((e.kind === 'eat' || e.kind === 'see') && e.hut) reached.add(e.hut.id);
      if (!seen[e.to]) {
        seen[e.to] = 1;
        stack.push(e.to);
      }
    }
  }
  return { reached, known };
}

/**
 * The lifts somebody could use today. A lift is needed by those on skis if it takes them, by
 * ways they do not mind, toward a piste that is skied, or from one toward a way home; by those
 * on foot if it takes them toward a path, a table or the village on the mountain, or back from
 * one; by those on bikes for a trail. "Ways they do not mind": someone on skis does not count a
 * path walked with the skis on the shoulder, and nobody counts a stretch that is roped off.
 * "Toward": the ride sets them down nearer, in time, to one of those things than where they got
 * on, so that a lift up to nowhere and a walk back is no reason for it to run.
 */
export function liftNeeds(net: Network): Set<number> {
  const needed = new Set<number>();
  const rides: NetEdge[] = [];
  for (const e of net.edges) if (e.kind === 'lift' && e.lift) rides.push(e);
  if (!rides.length) return needed;
  const n = net.nodes.length;
  const into: NetEdge[][] = net.nodes.map(() => []);
  for (const e of net.edges) into[e.to].push(e);
  const gates = net.gates.map((g) => g.node);
  /**
   * Seconds from the nearest of `starts` to every place (or, backward, from every place to the
   * nearest of them) by edges that pass `use`; nothing further than `within` is looked at.
   */
  const reach = (starts: number[], use: (e: NetEdge) => boolean, backward: boolean, within = Infinity): Float64Array => {
    const d = new Float64Array(n).fill(Infinity);
    // a binary heap of (time, node) pairs
    const heap: number[] = [];
    const push = (t: number, at: number): void => {
      let i = heap.length;
      heap.push(t, at);
      while (i > 0) {
        const up = ((i / 2 - 1) >> 1) * 2;
        if (heap[up] <= t) break;
        heap[i] = heap[up];
        heap[i + 1] = heap[up + 1];
        i = up;
      }
      heap[i] = t;
      heap[i + 1] = at;
    };
    const pop = (): [number, number] => {
      const t = heap[0];
      const at = heap[1];
      const lastAt = heap.pop()!;
      const lastT = heap.pop()!;
      const size = heap.length;
      if (size > 0) {
        let i = 0;
        for (;;) {
          let c = i * 2 + 2;
          if (c >= size) break;
          if (c + 2 < size && heap[c + 2] < heap[c]) c += 2;
          if (heap[c] >= lastT) break;
          heap[i] = heap[c];
          heap[i + 1] = heap[c + 1];
          i = c;
        }
        heap[i] = lastT;
        heap[i + 1] = lastAt;
      }
      return [t, at];
    };
    for (const st of starts) {
      if (d[st] > 0) {
        d[st] = 0;
        push(0, st);
      }
    }
    while (heap.length) {
      const [t, at] = pop();
      if (t > d[at]) continue;
      for (const e of backward ? into[at] : net.nodes[at].out) {
        if (!use(e)) continue;
        const next = backward ? e.from : e.to;
        const tn = t + timeOf(e, 1);
        if (tn < d[next] && tn <= within) {
          d[next] = tn;
          push(tn, next);
        }
      }
    }
    return d;
  };
  /** a ride is worth taking if it sets someone down this much nearer to something than they were, seconds */
  const GAIN = 20;
  /** how far from where a ride ends a look is taken first, seconds: most lifts end where a run begins */
  const NEAR = 150;
  for (const kind of [SKI, FEET, BIKE]) {
    if (!(kind === SKI ? net.ski : kind === FEET ? net.foot : net.bike)) continue;
    // (those who ride up to look and to eat take what turns for the skiers: no lift is kept running for them alone)
    if (kind === FEET && net.strollOnly) continue;
    const ok = (e: NetEdge) => !(e.who && !(e.who & kind));
    // what they come for (a stretch that is roped off, or shut by the owner, is not that)
    const open = (e: NetEdge) => e.kind !== 'run' || (!e.shut && !e.soft);
    const goal = (e: NetEdge) => open(e) && (kind === SKI ? e.kind === 'run' && e.who === SKI && e.carry < 0.5 : kind === BIKE ? e.kind === 'run' && e.who === BIKE : (e.kind === 'run' && !!(e.who & FEET)) || e.kind === 'eat' || e.kind === 'see');
    // (someone on skis does not count a path walked with the skis on the shoulder as a way to the snow; nobody counts a rope)
    const way = (e: NetEdge) => ok(e) && !(e.kind === 'run' && (e.shut || (kind === SKI && e.who !== SKI)));
    const goals = net.edges.filter(goal);
    if (!goals.length) continue;
    const isStart = new Uint8Array(n);
    const starts: number[] = [];
    for (const e of goals) {
      if (!isStart[e.from]) {
        isStart[e.from] = 1;
        starts.push(e.from);
      }
    }
    const ends = goals.map((e) => e.to);
    const fromGate = reach(gates, way, false);
    // the way home: from where something they came for ends, and how far each place is from a way out
    const after = reach(ends, way, false);
    const home = reach(gates, way, true);
    // (where a lift starts has to be got to without the lift itself: riding it up to ride it down is no reason for it to run)
    const without = new Map<Lift, { gate: Float64Array; after: Float64Array }>();
    const sansLift = (L: Lift): { gate: Float64Array; after: Float64Array } => {
      let v = without.get(L);
      if (!v) {
        const use = (x: NetEdge) => way(x) && x.lift !== L;
        v = { gate: reach(gates, use, false), after: reach(ends, use, false) };
        without.set(L, v);
      }
      return v;
    };
    for (const e of rides) {
      const L = e.lift!;
      if (needed.has(L.id) || !ok(e)) continue;
      // home again: the ride sets down nearer a way out than it took them up
      if (isFinite(after[e.from]) && home[e.to] + GAIN < home[e.from] && isFinite(sansLift(L).after[e.from])) {
        needed.add(L.id);
        continue;
      }
      if (!isFinite(fromGate[e.from]) || !isFinite(sansLift(L).gate[e.from])) continue;
      // toward something they came for: the ride ends nearer to it than it began. Looked for close
      // to where the ride ends first, and only then across the whole mountain.
      for (const within of [NEAR, Infinity]) {
        const fromTop = reach([e.to], way, false, within);
        const fromBase = reach([e.from], way, false, within === Infinity ? Infinity : within + GAIN);
        let nearer = false;
        for (const g of starts) {
          if (fromTop[g] + GAIN < fromBase[g]) {
            nearer = true;
            break;
          }
        }
        if (nearer) {
          needed.add(L.id);
          break;
        }
      }
    }
  }
  return needed;
}

/**
 * Work out, for each level of skier, the way home from every point and what lies ahead of it.
 * Called again whenever stretches open or shut with the snow.
 */
export function solveNetwork(net: Network): void {
  net.flat = undefined;
  const runs = net.edges.filter((e) => e.kind === 'run');
  net.ski = runs.some((e) => e.who === SKI) ? tablesFor(net, SKI) : null;
  const walked = runs.some((e) => e.who & FEET);
  // on a skiing day people who do not ski ride up all the same, where there is something to ride up for
  net.strollOnly = !walked && !net.summer && net.edges.some((e) => e.kind === 'see' || (e.kind === 'eat' && lookout(e.hut!)));
  net.foot = walked || net.strollOnly ? tablesFor(net, FEET) : null;
  net.bike = runs.some((e) => e.who === BIKE) ? tablesFor(net, BIKE) : null;
  net.xc = runs.some((e) => e.who === XC) ? tablesFor(net, XC) : null;
  // the network's own tables: the skiers' where anything is skied, else the walkers'
  const main = net.ski ?? net.foot ?? tablesFor(net, SKI);
  net.home = main.home;
  net.homes = main.homes;
  net.appeal = main.appeal;
  net.food = main.food;
  net.sight = main.sight;
  net.lure = main.lure;
  net.ease = main.ease;
  net.entry = main.entry;
}

interface FlatNet {
  /** per place, where its ways on begin in the lists below (one past the last place: their end) */
  start: Int32Array;
  to: Int32Array;
  edge: NetEdge[];
  /** per level of skier: what each way on is worth in itself (NaN where it is not for them), and what is left of what lies beyond it by the time it is done */
  gain: Float32Array[];
  time: Float32Array[];
  keep: Float32Array[];
  /** which of them are lift rides */
  lifts: Int32Array;
  g: Float32Array;
  k: Float32Array;
}

/**
 * What lies ahead of every place with the queues as they stand: the reckoning of `appeal`, but a
 * lift ride costs what its queue costs and takes the time its queue takes. With no queue anywhere
 * it is `appeal` itself. `wait`: seconds in the queue for a lift ride (Infinity: it is not running).
 */
export function aheadWith(net: Network, who: number, wait: (e: NetEdge) => number, pain: (seconds: number) => number, out: Float32Array[], via?: (NetEdge | null)[][]): Float32Array[] {
  const T: Tables = tablesOf(net, who);
  const n = net.nodes.length;
  const flats = (net.flat ??= {});
  let f = flats[who];
  if (!f) {
    const start = new Int32Array(n + 1);
    const edge: NetEdge[] = [];
    net.nodes.forEach((node, i) => {
      start[i] = edge.length;
      for (const e of node.out) if (!(e.who && !(e.who & who))) edge.push(e);
    });
    start[n] = edge.length;
    const gain: Float32Array[] = [];
    const time: Float32Array[] = [];
    const keep: Float32Array[] = [];
    for (let skill = 0; skill < 4; skill++) {
      const dist = T.home[skill];
      const g = new Float32Array(edge.length);
      const t = new Float32Array(edge.length);
      const k = new Float32Array(edge.length);
      edge.forEach((e, i) => {
        const ok = isFinite(dist[e.to]) && !(e.kind === 'run' && (e.shut || e.soft || tooHard(e, skill, who)));
        g[i] = ok ? edgeGain(e, skill, who) : NaN;
        t[i] = timeOf(e, skill);
        k[i] = later(t[i]);
      });
      gain.push(g);
      time.push(t);
      keep.push(k);
    }
    const lifts: number[] = [];
    edge.forEach((e, i) => {
      if (e.kind === 'lift') lifts.push(i);
    });
    f = flats[who] = { start, to: Int32Array.from(edge, (e) => e.to), edge, gain, time, keep, lifts: Int32Array.from(lifts), g: new Float32Array(edge.length), k: new Float32Array(edge.length) };
  }
  const waits = new Float32Array(f.lifts.length);
  for (let j = 0; j < f.lifts.length; j++) waits[j] = wait(f.edge[f.lifts[j]]);
  const { start, to, g, k } = f;
  for (let skill = 0; skill < 4; skill++) {
    g.set(f.gain[skill]);
    k.set(f.keep[skill]);
    for (let j = 0; j < f.lifts.length; j++) {
      const w = waits[j];
      if (!(w > 0)) continue;
      const i = f.lifts[j];
      if (!isFinite(w)) g[i] = NaN;
      else {
        g[i] -= pain(w);
        k[i] = later(f.time[skill][i] + w);
      }
    }
    let val = out[skill];
    if (!val || val.length !== n) val = out[skill] = new Float32Array(n);
    else val.fill(0);
    for (let pass = 0; pass < 24; pass++) {
      for (let node = 0; node < n; node++) {
        let best = 0;
        for (let i = start[node]; i < start[node + 1]; i++) {
          const v = g[i] + k[i] * val[to[i]];
          if (v > best) best = v;
        }
        val[node] = best;
      }
    }
    if (via) {
      // and which way on is the best from each place: where someone who carries on is headed
      const best: (NetEdge | null)[] = (via[skill] = new Array(n).fill(null));
      for (let node = 0; node < n; node++) {
        let top = 0;
        for (let i = start[node]; i < start[node + 1]; i++) {
          const v = g[i] + k[i] * val[to[i]];
          if (v > top) {
            top = v;
            best[node] = f.edge[i];
          }
        }
      }
    }
  }
  return out;
}

/** The tables for one kind of visitor: `who` is `FEET`, `BIKE` or `SKI`. A stretch or a ride that is not for them is not there. */
/**
 * Seconds from every place to the nearest of `to`, for one level, by the ways `kept` that are for
 * them. `rides`, where given, says which lift rides can be counted on: the others are no way at all.
 */
function wayHome(places: number, kept: NetEdge[], who: number, skill: number, to: number[], rides?: (e: NetEdge) => boolean, wait?: (e: NetEdge) => number): Float32Array {
  return nearest(places, kept, to, (e) => {
    if (e.kind === 'run' && (e.shut || tooHard(e, skill, who))) return -1;
    if (rides && e.kind === 'lift' && !rides(e)) return -1;
    return timeOf(e, skill) * (e.kind === 'run' && e.cls > skill ? 2 : 1) + (e.kind === 'lift' ? 60 + (wait ? wait(e) : 0) : 0) + (e.kind === 'eat' ? 600 : 0);
  });
}

/** Is this ride carrying this minute? (Its lift runs, and so does every stretch of it between the two stations.) */
export function carrying(e: NetEdge): boolean {
  return !!e.lift && sectionsRun(e.lift, e.s0, e.s1);
}

/**
 * The way home with the lifts as they stand this minute: seconds from every place to the way in
 * `gate`, for one level, reckoned as the tables reckon it but without the rides that are not
 * carrying. The tables count on every lift of the day; someone at the top of one that has just
 * stopped has to know whether there is a way down without it. With `wait`, the seconds a ride's queue
 * takes are part of the way too.
 */
export function homeAsItStands(net: Network, who: number, skill: number, gate: number, wait?: (e: NetEdge) => number): Float32Array {
  const kept = net.edges.filter((e) => !e.who || e.who & who);
  return wayHome(net.nodes.length, kept, who, skill, [gate], carrying, wait);
}

/** What a table or a thing to see is worth riding up for, to someone on foot, on the kind of day it is. */
export function sightGain(e: NetEdge, summer: boolean): number {
  const b = e.hut;
  if (!b) return 0;
  if (e.kind === 'eat') return lookout(b) ? 0.7 * viewBonus(b.view) * [1.15, 1, 0.8][b.price] : 0;
  const st = SIGHTS[b.kind];
  if (!st) return 0;
  const season = BUILDING_TYPES[b.kind].season;
  // (a beach under snow, a snow garden on grass, a rink in July: nothing to come for)
  if ((season === 'summer' || b.kind === 'reservoir') && !summer) return 0;
  if ((season === 'winter' || b.kind === 'rink') && summer) return 0;
  return st.lure * (b.kind === 'view' ? 0.5 + b.view : 1);
}

function tablesFor(net: Network, who: number): Tables {
  const out = net.nodes;
  const kept = net.edges.filter((e) => !e.who || e.who & who);
  const gateNodes = net.gates.map((g) => g.node);
  const wayTo = (skill: number, to: number[]): Float32Array => wayHome(out.length, kept, who, skill, to);
  const homes: Float32Array[][] = net.gates.map(() => []);
  const home: Float32Array[] = [];
  const appeal: Float32Array[] = [];
  const food: Float32Array[] = [];
  const sight: Float32Array[] = [];
  const lure: Float32Array[] = [];
  // (a bar is for a drink on the way home: it does not count as somewhere to have lunch)
  const doors = kept.filter((e) => e.kind === 'eat' && !BUILDING_TYPES[e.hut!.kind].drink).map((e) => e.from);
  for (let skill = 0; skill < 4; skill++) {
    // home is the way in where the car stands; what lies ahead is judged by the nearest way out
    const dist = wayTo(skill, gateNodes);
    home.push(dist);
    net.gates.forEach((g, gi) => homes[gi].push(gateNodes.length === 1 ? dist : wayTo(skill, [g.node])));
    // the way to lunch, the same way: from every place to the nearest door
    food.push(lunchField(net, skill, doors, who));
    // and the way to the village on the mountain, for those who came to see it
    const see = nearest(out.length, kept, net.square >= 0 ? [net.square] : [], (e) => {
      if (e.kind === 'eat' || e.kind === 'see' || (e.kind === 'run' && (e.shut || e.soft || tooHard(e, skill, who)))) return -1;
      return timeOf(e, skill) * (e.kind === 'run' && e.cls > skill ? 2 : 1) + (e.kind === 'lift' ? 60 : 0);
    });
    sight.push(see);
    // what lies ahead is worth less the longer it takes to get to
    const val = new Float32Array(out.length);
    for (let pass = 0; pass < 24; pass++) {
      for (const n of out) {
        let best = 0;
        for (const e of n.out) {
          if ((e.who && !(e.who & who)) || !isFinite(dist[e.to])) continue;
          if (e.kind === 'run' && (e.shut || e.soft || tooHard(e, skill, who))) continue;
          best = Math.max(best, edgeGain(e, skill, who) + later(timeOf(e, skill)) * val[e.to]);
        }
        val[n.id] = best;
      }
    }
    appeal.push(val);
    // and, for someone on foot, what there is to see and do ahead: reckoned apart, for whoever has not had their fill of it
    const pull = new Float32Array(out.length);
    if (who === FEET) {
      for (let pass = 0; pass < 24; pass++) {
        for (const n of out) {
          let best = 0;
          for (const e of n.out) {
            if ((e.who && !(e.who & who)) || !isFinite(dist[e.to])) continue;
            if (e.kind === 'run' && (e.shut || e.soft || tooHard(e, skill, who))) continue;
            const t = timeOf(e, skill);
            const gain = e.kind === 'see' || e.kind === 'eat' ? sightGain(e, net.summer) : e.kind === 'lift' ? -0.08 - t / 3000 : -t / 900;
            best = Math.max(best, gain + later(t) * pull[e.to]);
          }
          pull[n.id] = best;
        }
      }
    }
    lure.push(pull);
  }
  // the hardest grade that has to be skied to get home from a place, and to get to it
  const hardest = (toHere: boolean): Uint8Array => {
    const v = new Uint8Array(out.length).fill(4);
    for (const n of gateNodes) v[n] = 0;
    for (let pass = 0; pass < out.length + 2; pass++) {
      let changed = false;
      for (const e of kept) {
        if (e.kind === 'run' && e.shut) continue;
        const a = toHere ? e.to : e.from;
        const c = Math.max(v[toHere ? e.from : e.to], e.kind === 'run' ? e.cls : 0);
        if (c < v[a]) {
          v[a] = c;
          changed = true;
        }
      }
      if (!changed) break;
    }
    return v;
  };
  return { home, homes, appeal, food, sight, lure, ease: hardest(false), entry: hardest(true) };
}
